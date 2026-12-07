import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CONFIG } from "@shared/index.js";
import { ConfigStore, ConfigValidationError } from "../src/config-store.js";
import { Poller, type PollerOptions } from "../src/datasource.js";
import type { RouteEnricher } from "../src/enrich/routes.js";

// Regression test for #15: when the API is the *primary* source, the supplement
// timer must not also poll it — the double request rate trips the aggregator's
// rate limit and makes aircraft flicker out and back.

const stubEnricher = { enrichSync: () => ({}) } as unknown as RouteEnricher;

function makeOpts(over: Partial<PollerOptions>): PollerOptions {
  return {
    source: "api",
    pollMs: 1000,
    supplementApi: true,
    apiPollMs: 4000,
    getConfig: () => DEFAULT_CONFIG,
    enricher: stubEnricher,
    onSnapshot: () => {},
    onStatus: () => {},
    ...over,
  };
}

describe("Poller supplement-timer lifecycle (#15)", () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    fetchSpy = vi.fn(async () => ({
      ok: true,
      json: async () => ({ aircraft: [] }),
    }));
    vi.stubGlobal("fetch", fetchSpy);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("does not double-poll when the API is the primary source", async () => {
    const poller = new Poller(makeOpts({ source: "api" }));
    poller.start();
    await vi.advanceTimersByTimeAsync(4100); // 4 primary ticks, 0 supplement ticks
    poller.stop();
    // The api source is polled every other tick (0s, 2s, 4s) = 3; a stray
    // supplement timer would add more.
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it("runs the supplement timer only while radio is primary", async () => {
    const poller = new Poller(makeOpts({ source: "radio" }));
    poller.start();
    await vi.advanceTimersByTimeAsync(0); // flush immediate radio + supplement polls
    const afterStart = fetchSpy.mock.calls.length;
    expect(afterStart).toBeGreaterThanOrEqual(2); // radio tick + supplement refresh

    // Switching to API should tear the supplement timer down.
    poller.setSource("api");
    fetchSpy.mockClear();
    await vi.advanceTimersByTimeAsync(4100);
    poller.stop();
    // Primary api polls at 1s and 3s over 4100ms; a live supplement timer
    // would add 1 more at 4s.
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("falls back gracefully to the public API when radio fails and supplementApi is enabled", async () => {
    const snapshots: { count: number; hexes: string[] }[] = [];
    const statuses: { ok: boolean; count: number; message?: string }[] = [];
    const radioAndApiFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("localhost:8080")) {
        return { ok: false, status: 404, json: async () => ({}) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ac: [
            {
              hex: "a12345",
              flight: "UAL100 ",
              lat: DEFAULT_CONFIG.centerLat,
              lon: DEFAULT_CONFIG.centerLon,
              alt_baro: 5000,
              gs: 220,
              track: 90,
            },
          ],
        }),
      };
    });
    vi.stubGlobal("fetch", radioAndApiFetch);

    const poller = new Poller(
      makeOpts({
        source: "radio",
        supplementApi: true,
        onSnapshot: (_now, ac) => snapshots.push({ count: ac.length, hexes: ac.map((a) => a.hex) }),
        onStatus: (s) => statuses.push({ ok: s.ok, count: s.count, message: s.message }),
      }),
    );
    poller.start();
    // First tick fires before refreshApi completes, second tick has fresh API fallback.
    await vi.advanceTimersByTimeAsync(1100);
    poller.stop();

    expect(snapshots.length).toBeGreaterThanOrEqual(1);
    expect(snapshots.at(-1)).toEqual({ count: 1, hexes: ["a12345"] });
    expect(statuses.at(-1)?.ok).toBe(true);
    expect(statuses.at(-1)?.message).toContain("API fallback");
  });

  it("surfaces both radio and API errors when both feeds fail in radio mode", async () => {
    const statuses: { ok: boolean; message?: string }[] = [];
    const bothFailFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("localhost:8080")) {
        return { ok: false, status: 404, json: async () => ({}) };
      }
      return { ok: false, status: 403, json: async () => ({}) };
    });
    vi.stubGlobal("fetch", bothFailFetch);

    const poller = new Poller(
      makeOpts({
        source: "radio",
        supplementApi: true,
        onStatus: (s) => statuses.push({ ok: s.ok, message: s.message }),
      }),
    );
    poller.start();
    await vi.advanceTimersByTimeAsync(1100);
    poller.stop();

    const last = statuses.at(-1);
    expect(last?.ok).toBe(false);
    expect(last?.message).toContain("HTTP 404");
    expect(last?.message).toContain("HTTP 403");
  });
});

describe("direct file:// radioUrl support", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("validates local file://*.json for radioUrl while keeping apiUrl HTTP-only", () => {
    const store = new ConfigStore("/nonexistent/config.json");
    expect(
      store.patch({ radioUrl: "file:///run/dump1090-fa/aircraft.json" }).radioUrl,
    ).toBe("file:///run/dump1090-fa/aircraft.json");
    expect(() => store.patch({ radioUrl: "file:///etc/passwd" })).toThrow(ConfigValidationError);
    expect(() => store.patch({ radioUrl: "file:///run/../etc/secret.json" })).toThrow(
      ConfigValidationError,
    );
    expect(() => store.patch({ apiUrl: "file:///tmp/api.json" })).toThrow(ConfigValidationError);
  });

  it("reads aircraft.json directly from disk without HTTP fetch and reports ENOENT cleanly", async () => {
    const dir = mkdtempSync(join(tmpdir(), "skylight-radio-"));
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    try {
      const jsonPath = join(dir, "aircraft.json");
      writeFileSync(
        jsonPath,
        JSON.stringify({
          now: Date.now() / 1000,
          aircraft: [{ hex: "abc123", flight: "UAL1 ", lat: 42.2, lon: -89.1, alt_baro: 12000 }],
        }),
      );
      const fileUrl = pathToFileURL(jsonPath).href;
      let snapCount = 0;
      let lastStatus: { ok: boolean; count: number; message?: string } | null = null;
      const poller = new Poller(
        makeOpts({
          source: "radio",
          supplementApi: false,
          getConfig: () => ({ ...DEFAULT_CONFIG, radioUrl: fileUrl }),
          onSnapshot: (_now, list) => {
            snapCount = list.length;
          },
          onStatus: (s) => {
            lastStatus = s;
          },
        }),
      );
      await (poller as unknown as { tick: () => Promise<void> }).tick();
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(snapCount).toBe(1);
      expect(lastStatus?.ok).toBe(true);
      expect(lastStatus?.count).toBe(1);

      // Missing file produces a clear "file not found" status without HTTP fallback.
      const missingUrl = pathToFileURL(join(dir, "missing.json")).href;
      const missingPoller = new Poller(
        makeOpts({
          source: "radio",
          supplementApi: false,
          getConfig: () => ({ ...DEFAULT_CONFIG, radioUrl: missingUrl }),
          onStatus: (s) => {
            lastStatus = s;
          },
        }),
      );
      await (missingPoller as unknown as { tick: () => Promise<void> }).tick();
      expect(lastStatus?.ok).toBe(false);
      expect(lastStatus?.message).toContain("file not found");
      expect(lastStatus?.message).toContain("missing.json");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("deduplicates repeated identical poller errors for an hour and logs recovery", async () => {
    vi.useFakeTimers();
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    let shouldFail = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        shouldFail
          ? { ok: false, status: 503, json: async () => ({}) }
          : { ok: true, status: 200, json: async () => ({ aircraft: [] }) },
      ),
    );
    try {
      const poller = new Poller(
        makeOpts({
          source: "radio",
          pollMs: 1000,
          supplementApi: false,
        }),
      );
      poller.start();
      // 10 minutes of identical 503 errors -> only 1 console.error line.
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(errSpy).toHaveBeenCalledTimes(1);

      // Advance another 50 minutes (total 60 min) -> 1 hourly reminder with suppressed count.
      await vi.advanceTimersByTimeAsync(50 * 60_000 + 1000);
      expect(errSpy).toHaveBeenCalledTimes(2);
      expect(String(errSpy.mock.calls[1]?.[0])).toContain("suppressed");

      // Feed recovers -> logs recovery once.
      shouldFail = false;
      await vi.advanceTimersByTimeAsync(1500);
      poller.stop();
      expect(logSpy).toHaveBeenCalledWith("[poller] radio feed recovered");
    } finally {
      errSpy.mockRestore();
      logSpy.mockRestore();
      vi.useRealTimers();
    }
  });
});
