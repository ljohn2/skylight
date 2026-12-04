// Entry point. Wires the config store, data poller, WebSocket hub, REST API,
// and (in production) serves the built web app. Binds 0.0.0.0 so the control
// panel is reachable from your phone on the LAN.

import { createServer } from "node:http";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, resolve } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import express from "express";
import { DEFAULT_CONFIG, type Config, type DataSource } from "@shared/index.js";
import { ConfigStore, ConfigValidationError } from "./config-store.js";
import { RouteEnricher } from "./enrich/routes.js";
import { AggregatorGate, Poller } from "./datasource.js";
import { Hub } from "./hub.js";
import { TleStore } from "./tle.js";
import { SatCatStore } from "./satcat.js";
import { resolveLocation } from "./geocode.js";
import { buildHostMatcher, isOriginAllowed } from "./allowed-hosts.js";
import { SfoGroundPoller } from "./sfo-ground.js";
import { lookupAirport, lookupCity } from "./airports.js";
import { lookupAirlineByCallsign } from "./airlines.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = resolve(__dirname, "../data");
const WEB_DIST = resolve(__dirname, "../../web/dist");

function parsePositiveNum(raw: string | undefined, fallback: number, min = 1): number {
  if (raw === undefined) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= min ? n : fallback;
}

function normalizeRadioUrl(raw: string | undefined): string {
  const trimmed = raw?.trim();
  if (!trimmed) return "http://localhost:8080/data/aircraft.json";
  if (trimmed.startsWith("/")) return pathToFileURL(trimmed).href;
  return trimmed;
}

const PORT = parsePositiveNum(process.env.PORT, 3000, 1);
const HOST = process.env.HOST ?? "0.0.0.0";
const SOURCE: DataSource = process.env.DATA_SOURCE === "api" ? "api" : "radio";
const RADIO_URL = normalizeRadioUrl(process.env.AIRCRAFT_JSON_URL);
const API_URL = process.env.API_URL ?? DEFAULT_CONFIG.apiUrl;
const POLL_MS = parsePositiveNum(process.env.POLL_MS, 1000, 100);
const ROUTE_CACHE_HOURS = parsePositiveNum(process.env.ROUTE_CACHE_HOURS, 12, 0.1);
// When on radio, also poll the API and merge (keeps landing aircraft alive).
const SUPPLEMENT_API = (process.env.SUPPLEMENT_API ?? "1") !== "0";
const API_POLL_MS = parsePositiveNum(process.env.API_POLL_MS, 4000, 1000);
// Nominatim asks for a descriptive User-Agent identifying the application.
const GEOCODE_UA =
  process.env.GEOCODE_USER_AGENT ??
  "skylight/0.1 (https://github.com/cpaczek/skylight)";
const CONFIG_PATH = resolve(DATA_DIR, "config.json");
const SERVER_DEFAULT_CONFIG: Config = {
  ...DEFAULT_CONFIG,
  radioUrl: RADIO_URL,
  apiUrl: API_URL,
};

/** Did the operator already set this URL from the control panel? If so it wins
 *  over the environment, which is only ever a first-run default. */
function hasPersistedUrl(path: string, field: "radioUrl" | "apiUrl"): boolean {
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Partial<Config>;
    return typeof raw[field] === "string";
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  const configHasRadioUrl = hasPersistedUrl(CONFIG_PATH, "radioUrl");
  const configHasApiUrl = hasPersistedUrl(CONFIG_PATH, "apiUrl");
  const store = new ConfigStore(CONFIG_PATH, SERVER_DEFAULT_CONFIG);
  await store.load();
  if (!configHasRadioUrl && store.get().radioUrl !== RADIO_URL) {
    store.patch({ radioUrl: RADIO_URL });
  }
  if (!configHasApiUrl && store.get().apiUrl !== API_URL) {
    store.patch({ apiUrl: API_URL });
  }

  const enricher = new RouteEnricher(
    resolve(DATA_DIR, "route-cache.json"),
    ROUTE_CACHE_HOURS,
  );
  await enricher.load();

  const tleStore = new TleStore(resolve(DATA_DIR, "tle-cache.json"));
  await tleStore.load();

  const satCatStore = new SatCatStore(resolve(DATA_DIR, "satcat-cache.json"), {
    getAllowedIds: () => tleStore.getNoradIds(),
    waitForIds: () => tleStore.ready(),
  });
  await satCatStore.load();

  const app = express();

  // DNS-rebinding gate. Untrusted browsers can resolve attacker.com to the
  // user's loopback / LAN IP and reach this server with the attacker's Host
  // header still attached; the CORS check is bypassed because the browser
  // treats the response as same-origin with attacker.com. We reject any
  // request whose Host header is not in the operator's allowlist before any
  // body parsing or routing runs.
  const hostMatcher = buildHostMatcher(process.env);
  app.use((req, res, next) => {
    const host = req.headers.host;
    if (!hostMatcher.test(host)) {
      res
        .status(403)
        .type("text/plain")
        .send(
          "Forbidden: Host header not in allowlist. " +
            "Set ALLOWED_HOSTS to include your hostname.\n",
        );
      return;
    }
    next();
  });

  // CSRF gate for state-mutating HTTP requests: block cross-origin browser
  // POST/PUT/PATCH/DELETE (e.g. a public webpage posting to localhost:3000/api/config/reset).
  app.use((req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS") {
      const origin = req.headers.origin;
      const sfs = req.headers["sec-fetch-site"];
      const secFetchSite = typeof sfs === "string" ? sfs : undefined;
      if (!isOriginAllowed(origin, hostMatcher, secFetchSite)) {
        res
          .status(403)
          .type("text/plain")
          .send("Forbidden: cross-origin state mutation blocked.\n");
        return;
      }
    }
    next();
  });

  app.use(express.json({ limit: "256kb" }));

  const server = createServer(app);
  const hub = new Hub(server, {
    store,
    getSnapshot: () => poller.getSnapshot(),
    getStatus: () => poller.getStatus(),
    getSfoGround: () => sfoGround.getSnapshot(),
    onSfoGroundSubscribersChange: (count) => {
      if (count > 0) sfoGround.start();
      else sfoGround.stop();
    },
    isHostAllowed: (host) => hostMatcher.test(host),
    isOriginAllowed: (origin) => isOriginAllowed(origin, hostMatcher),
  });

  // Everything that calls the aggregator shares its rate limit, so it shares
  // one gate too.
  const aggregatorGate = new AggregatorGate();
  const poller = new Poller({
    source: SOURCE,
    pollMs: POLL_MS,
    supplementApi: SUPPLEMENT_API,
    apiPollMs: API_POLL_MS,
    gate: aggregatorGate,
    getConfig: () => store.get(),
    enricher,
    onSnapshot: (now, aircraft) => hub.broadcastAircraft(now, aircraft),
    onStatus: (status) => hub.broadcastStatus(status),
  });

  // SFO surface traffic (via the configured aggregator) — the "who's next"
  // panel on the TV and Twitch stream. Local receiver can't hear ground
  // targets at 13 mi.
  const sfoGround = new SfoGroundPoller(
    (at, aircraft) => hub.broadcastSfoGround(at, aircraft),
    () => store.get().apiUrl,
    aggregatorGate,
  );

  // --- REST API (handy for debugging + non-WS clients) ---
  app.get("/api/health", (_req, res) => res.json({ ok: true }));
  app.get("/api/config", (_req, res) => res.json(store.get()));
  app.post("/api/config", (req, res) => {
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
      return res.status(400).json({ error: "config patch must be a JSON object" });
    }
    try {
      res.json(store.patch(req.body));
    } catch (err) {
      if (err instanceof ConfigValidationError) {
        return res.status(400).json({ error: err.message });
      }
      throw err;
    }
  });
  app.post("/api/config/reset", (_req, res) => res.json(store.reset()));
  app.get("/api/aircraft", (_req, res) => res.json(poller.getSnapshot()));
  app.get("/api/status", (_req, res) => res.json(poller.getStatus()));
  app.get("/api/tle", async (_req, res) => {
    try {
      res.json(await tleStore.get());
    } catch {
      res.status(502).json({ error: "TLE fetch failed" });
    }
  });
  app.get("/api/satcat", async (_req, res) => {
    try {
      res.json(await satCatStore.get());
    } catch {
      res.status(502).json({ error: "SATCAT fetch failed" });
    }
  });
  // Resolve a 3-letter airport code to its city name (for the click-card's
  // route display), a lighter-weight lookup than the full runway geometry.
  app.get("/api/city", async (req, res) => {
    const code = String(req.query.code ?? "").trim();
    if (!code) return res.status(400).json({ error: "missing query parameter code" });
    try {
      res.json({ city: await lookupCity(code, DATA_DIR) });
    } catch {
      res.json({ city: code });
    }
  });
  // Resolve a flight callsign (e.g. "SWA808") to the operating airline's
  // full name, for the click-card. A miss just returns null, not an error.
  app.get("/api/airline", async (req, res) => {
    const callsign = String(req.query.callsign ?? "").trim();
    if (!callsign) return res.status(400).json({ error: "missing query parameter callsign" });
    try {
      res.json({ name: await lookupAirlineByCallsign(callsign, DATA_DIR) });
    } catch {
      res.json({ name: null });
    }
  });
  app.post("/api/source", (req, res) => {
    const s = req.body?.source;
    if (s !== "radio" && s !== "api") {
      return res.status(400).json({ error: "source must be 'radio' or 'api'" });
    }
    poller.setSource(s);
    res.json(poller.getStatus());
  });
  // Resolve a place name / "lat,lon" / airport code to coordinates for the
  // control panel's location editor. Never invents a fallback: a miss is a 404,
  // so the caller never silently relocates to 0,0.
  app.get("/api/geocode", async (req, res) => {
    const q = String(req.query.q ?? "").trim();
    if (!q) return res.status(400).json({ error: "missing query parameter q" });
    try {
      const hit = await resolveLocation(q, { userAgent: GEOCODE_UA });
      if (!hit) return res.status(404).json({ error: `no match for "${q}"` });
      res.json(hit);
    } catch {
      res.status(502).json({ error: "geocoding service unavailable" });
    }
  });

  // Resolve an ICAO/IATA airport code to runway geometry (OurAirports data)
  // for the ceiling's runway overlay. The control panel patches the result
  // into config.airport.
  app.get("/api/airport", async (req, res) => {
    const code = String(req.query.code ?? "").trim();
    if (!code) return res.status(400).json({ error: "missing query parameter code" });
    try {
      res.json(await lookupAirport(code, DATA_DIR));
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : "lookup failed" });
    }
  });

  // --- static web (production build) ---
  if (existsSync(WEB_DIST)) {
    const sendHtml = (file: string) => (_req: express.Request, res: express.Response) => {
      res.setHeader("Cache-Control", "no-store");
      res.sendFile(resolve(WEB_DIST, file));
    };
    app.get("/", sendHtml("index.html"));
    app.get("/control", sendHtml("control.html"));
    app.use(
      express.static(WEB_DIST, {
        index: false,
        setHeaders: (res, filePath) => {
          if (filePath.endsWith(".html")) {
            res.setHeader("Cache-Control", "no-store");
          }
        },
      }),
    );
  } else {
    app.get("/", (_req, res) =>
      res
        .type("text/plain")
        .send("Web build not found. Run `npm run build`, or use the Vite dev server."),
    );
  }

  poller.start();

  server.listen(PORT, HOST, () => {
    console.log(`[server] listening on http://${HOST}:${PORT}`);
    // Report the URL actually in force — a persisted control-panel value beats
    // the environment default, and the log is where people go to check.
    const cfg = store.get();
    console.log(
      `[server] data source: ${SOURCE} (${SOURCE === "radio" ? cfg.radioUrl : cfg.apiUrl})`,
    );
    console.log(`[server] control panel: http://<this-host>:${PORT}/control`);
    console.log(`[server] host allowlist: ${hostMatcher.describe()}`);
  });

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[server] ${signal} — flushing state and shutting down`);
    poller.stop();
    sfoGround.stop();
    tleStore.stop();
    satCatStore.stop();
    enricher.stop();
    hub.close();
    server.close();
    const flushed = Promise.allSettled([store.flush(), enricher.flush()]);
    const bound = new Promise<void>((r) => setTimeout(r, 3000));
    void Promise.race([flushed, bound]).then(() => process.exit(0));
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

main().catch((err) => {
  console.error("[server] fatal:", err);
  process.exit(1);
});
