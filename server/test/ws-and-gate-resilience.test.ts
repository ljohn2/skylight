import { afterEach, describe, expect, it, vi } from "vitest";
import { createServer } from "node:http";
import WebSocket from "ws";
import { AggregatorGate } from "../src/datasource.js";
import { ConfigStore } from "../src/config-store.js";
import { Hub } from "../src/hub.js";

describe("AggregatorGate and Hub resilience", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("clamps runaway future reservation drift in AggregatorGate", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const gate = new AggregatorGate();
    // Simulate nextSlotAt drifted 5 minutes into the future after a pileup.
    (gate as unknown as { nextSlotAt: number }).nextSlotAt = 1_000_000 + 300_000;

    let resolved = false;
    const p = gate.wait().then(() => {
      resolved = true;
    });
    await vi.advanceTimersByTimeAsync(30_001);
    await p;
    expect(resolved).toBe(true);
  });

  it("ignores non-object JSON payloads on /ws without throwing", async () => {
    const server = createServer();
    const store = new ConfigStore("/nonexistent/config.json");
    const hub = new Hub(server, {
      store,
      getSnapshot: () => ({ now: Date.now(), aircraft: [] }),
      getStatus: () => ({ source: "api", ok: true, count: 0, lastUpdate: Date.now() }),
    });

    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await new Promise<void>((r) => ws.once("open", () => r()));

    ws.send("null");
    ws.send("[]");
    ws.send(JSON.stringify({ type: "patchConfig", patch: null }));
    ws.send(JSON.stringify({ type: "patchConfig", patch: { radiusMiles: 33 } }));
    await new Promise((r) => setTimeout(r, 30));

    expect(store.get().radiusMiles).toBe(33);
    ws.close();
    hub.close();
    await new Promise<void>((r) => server.close(() => r()));
  });

  it("tracks TV subscribers lazily and only sends sfoGround updates to TV clients", async () => {
    const server = createServer();
    const store = new ConfigStore("/nonexistent/config.json");
    const counts: number[] = [];
    const hub = new Hub(server, {
      store,
      getSnapshot: () => ({ now: Date.now(), aircraft: [] }),
      getStatus: () => ({ source: "api", ok: true, count: 0, lastOk: Date.now() }),
      getSfoGround: () => ({ at: 123, aircraft: [{ hex: "abc123", lat: 37.62, lon: -122.38 }] }),
      onSfoGroundSubscribersChange: (n) => counts.push(n),
    });

    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;

    const displayMsgs: string[] = [];
    const tvMsgs: string[] = [];
    const displayWs = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const tvWs = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    displayWs.on("message", (d) => displayMsgs.push(d.toString()));
    tvWs.on("message", (d) => tvMsgs.push(d.toString()));
    await Promise.all([
      new Promise<void>((r) => displayWs.once("open", () => r())),
      new Promise<void>((r) => tvWs.once("open", () => r())),
    ]);

    displayWs.send(JSON.stringify({ type: "hello", role: "display" }));
    await new Promise((r) => setTimeout(r, 20));
    expect(counts).toEqual([]);

    tvWs.send(JSON.stringify({ type: "hello", role: "tv" }));
    await new Promise((r) => setTimeout(r, 20));
    expect(counts).toEqual([1]);

    hub.broadcastSfoGround(456, [{ hex: "def456", lat: 37.62, lon: -122.38 }]);
    await new Promise((r) => setTimeout(r, 20));

    expect(displayMsgs.some((m) => m.includes('"sfoGround"'))).toBe(false);
    expect(tvMsgs.filter((m) => m.includes('"sfoGround"')).length).toBe(2);

    tvWs.close();
    await new Promise((r) => setTimeout(r, 30));
    expect(counts).toEqual([1, 0]);

    displayWs.close();
    hub.close();
    await new Promise<void>((r) => server.close(() => r()));
  });
});
