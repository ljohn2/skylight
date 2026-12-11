import { afterEach, expect, it, vi } from "vitest";
import { Connection } from "../src/lib/connection.js";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each(["display", "tracker"] as const)("reconnects %s and ignores stale socket events", async (role) => {
  vi.useFakeTimers();
  vi.stubGlobal("location", new URL("http://localhost:3000"));
  const sockets: Socket[] = [];
  class Socket {
    static OPEN = 1;
    readyState = Socket.OPEN;
    send = vi.fn();
    close = vi.fn();
    onopen?: () => void;
    onclose?: () => void;
    constructor(readonly url: string) { sockets.push(this); }
  }
  vi.stubGlobal("WebSocket", Socket);
  const { TrackerConnection } = await import("../src/tracker/connection.js");
  const client = role === "display" ? new Connection(role) : new TrackerConnection();
  const listener = vi.fn();
  client.subscribe(listener);
  client.connect();
  const first = sockets[0];
  expect(first.url).toBe(role === "display" ? "ws://localhost:3000/ws" : "ws://localhost:3001/tracker-ws");
  first.onopen!();
  expect(JSON.parse(first.send.mock.calls[0][0])).toEqual({
    type: "hello", role: role === "display" ? role : "tracker-ui",
  });
  expect(listener.mock.lastCall?.[0].connected).toBe(true);
  const staleClose = first.onclose!;
  staleClose();
  expect(listener.mock.lastCall?.[0].connected).toBe(false);
  vi.advanceTimersByTime(1499);
  expect(sockets).toHaveLength(1);
  vi.advanceTimersByTime(1);
  sockets[1].onopen!();
  staleClose();
  expect(listener.mock.lastCall?.[0].connected).toBe(true);
  sockets[1].onclose!();
  client.close();
  vi.advanceTimersByTime(30_000);
  expect(sockets).toHaveLength(2);
});
