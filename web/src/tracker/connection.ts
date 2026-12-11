// Auto-reconnecting WebSocket to the tracker process (parallels
// lib/connection.ts, which talks to the display server instead).

import { ReconnectingSocket } from "../lib/reconnectingSocket.js";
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

export class TrackerConnection extends ReconnectingSocket<TrackerClientMessage> {
  private listeners = new Set<Listener>();

  stream: TrackerStreamState = { connected: false, state: null, config: null };

  protected url(): string {
    return trackerWsUrl();
  }

  protected onOpen(): void {
    this.send({ type: "hello", role: "tracker-ui" });
    this.update({ connected: true });
  }

  protected onDisconnect(): void {
    this.update({ connected: false });
  }

  protected onMessage(raw: string): void {
    let msg: TrackerServerMessage;
    try {
      msg = JSON.parse(raw) as TrackerServerMessage;
    } catch {
      return;
    }
    if (msg.type === "trackerState") this.update({ state: msg.state });
    else if (msg.type === "trackerConfig") this.update({ config: msg.config });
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
}
