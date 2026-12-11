// Single auto-reconnecting WebSocket connection shared within a page.
// Receives config / aircraft / status; sends config patches.

import { ReconnectingSocket } from "./reconnectingSocket.js";
import {
  DEFAULT_CONFIG,
  mergeConfig,
  type Aircraft,
  type ClientMessage,
  type Config,
  type GroundAircraft,
  type ServerMessage,
  type SourceStatus,
} from "@shared/index.js";

export interface StreamState {
  connected: boolean;
  config: Config | null;
  now: number;
  aircraft: Aircraft[];
  status: SourceStatus | null;
  /** SFO surface traffic snapshot (TV / stream "who's next" panel). */
  sfoGround: { at: number; aircraft: GroundAircraft[] } | null;
}

type Listener = (state: StreamState) => void;

export class Connection extends ReconnectingSocket<ClientMessage> {
  private listeners = new Set<Listener>();
  private buildCheckTimer: ReturnType<typeof setInterval> | null = null;
  private lastBuildCheckAt = 0;
  private buildCheckInFlight = false;
  private everConnected = false;
  // Only track Vite's hashed production asset bundle so dev servers and
  // injected browser-extension scripts cannot trigger false reload loops.
  private initialScriptSrc: string | null =
    typeof document !== "undefined"
      ? document
          .querySelector<HTMLScriptElement>('script[type="module"][src^="/assets/"]')
          ?.getAttribute("src") ?? null
      : null;

  state: StreamState = {
    connected: false,
    config: null,
    now: 0,
    aircraft: [],
    status: null,
    sfoGround: null,
  };

  constructor(private role: "display" | "control" | "tv") {
    super();
  }

  override connect(): void {
    super.connect();
    if (!this.buildCheckTimer && this.initialScriptSrc && typeof window !== "undefined") {
      this.buildCheckTimer = setInterval(() => {
        if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
        void this.reloadIfBuildChanged();
      }, 60_000);
    }
  }

  protected url(): string {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    return `${proto}://${location.host}/ws`;
  }

  protected onOpen(): void {
    if (this.everConnected) {
      void this.reloadIfBuildChanged();
    }
    this.everConnected = true;
    this.send({ type: "hello", role: this.role });
    this.update({ connected: true });
  }

  protected onDisconnect(): void {
    this.update({ connected: false });
  }

  protected onMessage(raw: string): void {
    let msg: ServerMessage;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
      msg = parsed as ServerMessage;
    } catch {
      return;
    }
    switch (msg.type) {
      case "config":
        this.update({ config: mergeConfig(DEFAULT_CONFIG, msg.config ?? {}) });
        break;
      case "aircraft":
        this.update({ now: msg.now, aircraft: msg.aircraft });
        break;
      case "status":
        this.update({ status: msg.status });
        break;
      case "sfoGround":
        this.update({ sfoGround: { at: msg.at, aircraft: msg.aircraft } });
        break;
    }
  }

  patchConfig(patch: Partial<Config>): void {
    this.send({ type: "patchConfig", patch });
  }
  resetConfig(): void {
    this.send({ type: "resetConfig" });
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    fn(this.state);
    return () => this.listeners.delete(fn);
  }

  private update(partial: Partial<StreamState>): void {
    this.state = { ...this.state, ...partial };
    for (const fn of this.listeners) fn(this.state);
  }

  private async reloadIfBuildChanged(): Promise<void> {
    if (this.closed || this.buildCheckInFlight || !this.initialScriptSrc || typeof window === "undefined") {
      return;
    }
    const now = Date.now();
    if (now - this.lastBuildCheckAt < 4000) return;
    this.lastBuildCheckAt = now;
    this.buildCheckInFlight = true;
    try {
      const res = await fetch(`${window.location.pathname}?_t=${now}`, {
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok || this.closed) return;
      const html = await res.text();
      if (
        !this.closed &&
        /\/assets\/[^"']+\.js/.test(html) &&
        !html.includes(this.initialScriptSrc)
      ) {
        window.location.reload();
      }
    } catch {
      /* ignore */
    } finally {
      this.buildCheckInFlight = false;
    }
  }

  override close(): void {
    super.close();
    if (this.buildCheckTimer) {
      clearInterval(this.buildCheckTimer);
      this.buildCheckTimer = null;
    }
  }
}
