// Auto-reconnecting WebSocket to the tracker process (parallels
// lib/connection.ts, which talks to the display server instead).

import type {
  TrackerClientMessage,
  TrackerConfig,
  TrackerServerMessage,
  TrackerState,
} from "@shared/index.js";

/**
 * Where the tracker process lives, relative to this page. In dev (vite :5173)
 * and when served by the tracker itself, same-origin paths are proxied; in
 * production the pages come from the server (:3000) while the tracker
 * listens on :3001 of the same host.
 */
const SAME_ORIGIN = location.port === "5173" || location.port === "3001";

export function trackerHttp(path: string): string {
  return SAME_ORIGIN ? path : `${location.protocol}//${location.hostname}:3001${path}`;
}

export function trackerWsUrl(): string {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  return SAME_ORIGIN
    ? `${proto}://${location.host}/tracker-ws`
    : `${proto}://${location.hostname}:3001/tracker-ws`;
}

export interface TrackerStreamState {
  connected: boolean;
  state: TrackerState | null;
  config: TrackerConfig | null;
}

type Listener = (s: TrackerStreamState) => void;

export class TrackerConnection {
  private ws: WebSocket | null = null;
  private listeners = new Set<Listener>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private backoffMs = 1500;
  private closed = false;

  stream: TrackerStreamState = { connected: false, state: null, config: null };

  connect(): void {
    this.closed = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.open();
  }

  private url(): string {
    return trackerWsUrl();
  }

  private detachWs(): void {
    const old = this.ws;
    this.ws = null;
    if (!old) return;
    old.onopen = null;
    old.onclose = null;
    old.onerror = null;
    old.onmessage = null;
    try { old.close(); } catch { /* ignore */ }
  }

  private open(): void {
    this.detachWs();
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url());
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.backoffMs = 1500;
      this.send({ type: "hello", role: "tracker-ui" });
      this.update({ connected: true });
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.update({ connected: false });
      this.scheduleReconnect();
    };
    ws.onerror = () => {
      if (this.ws === ws) ws.close();
    };
    ws.onmessage = (ev) => {
      if (this.ws === ws) this.onMessage(ev.data as string);
    };
  }

  private scheduleReconnect(): void {
    if (this.closed || this.reconnectTimer) return;
    const delay = this.backoffMs;
    this.backoffMs = Math.min(15_000, Math.round(this.backoffMs * 1.5));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.closed) this.open();
    }, delay);
  }

  private onMessage(raw: string): void {
    let msg: TrackerServerMessage;
    try {
      msg = JSON.parse(raw) as TrackerServerMessage;
    } catch {
      return;
    }
    if (msg.type === "trackerState") this.update({ state: msg.state });
    else if (msg.type === "trackerConfig") this.update({ config: msg.config });
  }

  send(msg: TrackerClientMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    fn(this.stream);
    return () => this.listeners.delete(fn);
  }

  private update(partial: Partial<TrackerStreamState>): void {
    this.stream = { ...this.stream, ...partial };
    for (const fn of this.listeners) fn(this.stream);
  }

  close(): void {
    this.closed = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.detachWs();
  }
}
