import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CONFIG, type Aircraft } from "@shared/index.js";
import { Renderer, labelLines } from "../src/display/renderer.js";

function makeStubCanvas() {
  const textDraws: { text: string; x: number; y: number }[] = [];
  const ctx = new Proxy(
    {
      measureText: (t: string) => ({ width: t.length * 7 }),
      fillText: (text: string, x: number, y: number) => textDraws.push({ text, x, y }),
      strokeText: () => {},
      createLinearGradient: () => ({ addColorStop: () => {} }),
      createRadialGradient: () => ({ addColorStop: () => {} }),
    },
    {
      get(target, prop) {
        if (prop in target) return (target as Record<string | symbol, unknown>)[prop];
        return () => {};
      },
      set(target, prop, value) {
        (target as Record<string | symbol, unknown>)[prop] = value;
        return true;
      },
    },
  );
  const canvas = {
    clientWidth: 1000,
    clientHeight: 1000,
    width: 1000,
    height: 1000,
    getContext: () => ctx,
  } as unknown as HTMLCanvasElement;
  return { canvas, textDraws };
}

describe("Renderer reconnect hold, background pruning, and label alignment", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("holds tracks across WS reconnect until the first fresh snapshot arrives", () => {
    vi.stubGlobal("window", { devicePixelRatio: 1 });
    let clockMs = 10_000;
    vi.spyOn(performance, "now").mockImplementation(() => clockMs);

    const { canvas } = makeStubCanvas();
    const cfg = { ...DEFAULT_CONFIG, staleSec: 20, showStars: false, showPlanets: false, showSatellites: false };
    const r = new Renderer(canvas, () => cfg);
    const ac: Aircraft = {
      hex: "a622bc",
      flight: "UAL123",
      lat: cfg.centerLat + 0.02,
      lon: cfg.centerLon,
      altBaro: 8000,
      gs: 250,
      track: 90,
    };

    r.update([ac]);
    clockMs += 5_000;
    (r as unknown as { draw: () => void }).draw();
    expect(r.getPickable("a622bc")).not.toBeNull();

    // Simulate a 30s WS drop (> staleSec = 20s), then WS onopen before snapshot.
    r.setSourceOk(false);
    clockMs += 30_000;
    r.setSourceOk(true);
    (r as unknown as { draw: () => void }).draw();
    expect(r.getPickable("a622bc")).not.toBeNull();
  });

  it("prunes expired tracks inside update() even when rAF draw() is paused", () => {
    vi.stubGlobal("window", { devicePixelRatio: 1 });
    let clockMs = 10_000;
    vi.spyOn(performance, "now").mockImplementation(() => clockMs);

    const { canvas } = makeStubCanvas();
    const r = new Renderer(canvas, () => DEFAULT_CONFIG);
    r.update([{ hex: "dead01", lat: DEFAULT_CONFIG.centerLat, lon: DEFAULT_CONFIG.centerLon, altBaro: 5000 }]);
    expect((r as unknown as { tracks: Map<string, unknown> }).tracks.has("dead01")).toBe(true);

    clockMs += 95_000; // > max(staleSec, 90)s
    r.update([]);
    expect((r as unknown as { tracks: Map<string, unknown> }).tracks.has("dead01")).toBe(false);
  });

  it("draws line 0 at the top of its placed collision box and formats cached local time", () => {
    vi.stubGlobal("window", { devicePixelRatio: 1 });
    let clockMs = 10_000;
    vi.spyOn(performance, "now").mockImplementation(() => clockMs);

    const { canvas, textDraws } = makeStubCanvas();
    const cfg = {
      ...DEFAULT_CONFIG,
      showStars: false,
      showPlanets: false,
      showSatellites: false,
      showAirport: false,
      compass: false,
      rangeRings: false,
    };
    const r = new Renderer(canvas, () => cfg);
    const ac: Aircraft = {
      hex: "a622bc",
      flight: "UAL123",
      lat: cfg.centerLat,
      lon: cfg.centerLon,
      altBaro: 10000,
      gs: 300,
      track: 90,
      origin: "SFO",
      destination: "JFK",
      destLat: 40.6413,
      destLon: -73.7781,
    };

    const lines = labelLines(cfg, ac);
    expect(lines.some((l) => /^\d{2}:\d{2} local/.test(l.text))).toBe(true);

    r.update([ac]);
    clockMs += 2_000;
    (r as unknown as { draw: () => void }).draw();

    const boxes = (r as unknown as { placedBoxes: { x: number; y: number; w: number; h: number }[] }).placedBoxes;
    const titleDraw = textDraws.find((d) => d.text === "UAL123");
    expect(boxes.length).toBe(1);
    expect(titleDraw).toBeDefined();
    expect(titleDraw!.y).toBe(boxes[0].y);
  });

  it("sizes single-line title label collision boxes using title line height", () => {
    vi.stubGlobal("window", { devicePixelRatio: 1 });
    let clockMs = 10_000;
    vi.spyOn(performance, "now").mockImplementation(() => clockMs);

    const { canvas } = makeStubCanvas();
    const cfg = {
      ...DEFAULT_CONFIG,
      aircraftLabelTitlePx: 32,
      aircraftLabelSubPx: 10,
      showFields: {
        name: true,
        type: false,
        route: false,
        altitude: false,
        speed: false,
        distance: false,
        destinationTime: false,
      },
      showStars: false,
      showPlanets: false,
      showSatellites: false,
      showAirport: false,
      compass: false,
      rangeRings: false,
    };
    const r = new Renderer(canvas, () => cfg);
    r.update([
      {
        hex: "a622bc",
        flight: "UAL123",
        lat: cfg.centerLat,
        lon: cfg.centerLon,
        altBaro: 10000,
        gs: 300,
        track: 90,
      },
    ]);
    clockMs += 2_000;
    (r as unknown as { draw: () => void }).draw();

    const boxes = (r as unknown as { placedBoxes: { x: number; y: number; w: number; h: number }[] }).placedBoxes;
    expect(boxes.length).toBe(1);
    expect(boxes[0].h).toBe(Math.round(32 * 1.28));
  });

  it("caches static backdrop layers on an offscreen canvas and only rebuilds on invalidation", () => {
    vi.stubGlobal("window", { devicePixelRatio: 1 });
    let clockMs = 10_000;
    vi.spyOn(performance, "now").mockImplementation(() => clockMs);

    let bgFillRects = 0;
    let mainDrawImages = 0;
    const makeTrackingCtx = (onFillRect?: () => void, onDrawImage?: () => void) =>
      new Proxy(
        {
          measureText: (t: string) => ({ width: t.length * 7 }),
          fillRect: () => onFillRect?.(),
          drawImage: () => onDrawImage?.(),
          createLinearGradient: () => ({ addColorStop: () => {} }),
          createRadialGradient: () => ({ addColorStop: () => {} }),
        },
        {
          get(target, prop) {
            if (prop in target) return (target as Record<string | symbol, unknown>)[prop];
            return () => {};
          },
          set(target, prop, value) {
            (target as Record<string | symbol, unknown>)[prop] = value;
            return true;
          },
        },
      );

    const bgCtx = makeTrackingCtx(() => {
      bgFillRects++;
    });
    vi.stubGlobal("document", {
      createElement: () => ({ width: 0, height: 0, getContext: () => bgCtx }),
    });

    const mainCtx = makeTrackingCtx(undefined, () => {
      mainDrawImages++;
    });
    const canvas = {
      clientWidth: 1000,
      clientHeight: 1000,
      width: 1000,
      height: 1000,
      getContext: () => mainCtx,
    } as unknown as HTMLCanvasElement;

    let cfg = {
      ...DEFAULT_CONFIG,
      showStars: true,
      showPlanets: true,
      showSatellites: false,
      rangeRings: true,
      compass: true,
    };
    const r = new Renderer(canvas, () => cfg);

    // 5 consecutive frames within the 10 s static-sky window should only render
    // the offscreen backdrop once and blit it 5 times.
    for (let i = 0; i < 5; i++) {
      clockMs += 100;
      (r as unknown as { draw: () => void }).draw();
    }
    expect(bgFillRects).toBe(1);
    expect(mainDrawImages).toBe(5);

    // Changing a backdrop config knob invalidates and redraws the offscreen cache.
    cfg = { ...cfg, radiusMiles: cfg.radiusMiles + 5 };
    clockMs += 100;
    (r as unknown as { draw: () => void }).draw();
    expect(bgFillRects).toBe(2);
    expect(mainDrawImages).toBe(6);

    // Advancing past the 10 s static sky refresh window also triggers a rebuild.
    clockMs += 10_500;
    (r as unknown as { draw: () => void }).draw();
    expect(bgFillRects).toBe(3);
    expect(mainDrawImages).toBe(7);

    r.stop();
  });

  it("orders history by observation time (now - seenPos) and ignores stale backward fixes", () => {
    vi.stubGlobal("window", { devicePixelRatio: 1 });
    let clockMs = 20_000;
    vi.spyOn(performance, "now").mockImplementation(() => clockMs);

    const { canvas } = makeStubCanvas();
    const cfg = {
      ...DEFAULT_CONFIG,
      projectionMode: "flat" as const,
      smoothing: 0,
      showStars: false,
      showPlanets: false,
      showSatellites: false,
    };
    const r = new Renderer(canvas, () => cfg);

    // Fresh radio fix observed at t = 19_900 (eastward flight).
    r.update([
      {
        hex: "f12345",
        lat: cfg.centerLat,
        lon: cfg.centerLon + 0.01,
        altBaro: 10000,
        gs: 250,
        track: 90,
        seenPos: 0.1,
      },
    ]);
    clockMs += 1_000; // clockMs = 21_000

    // Stale API fallback fix arrives with seenPos = 3.0s -> observed at 18_000 (< 19_900).
    // Must not be pushed into track history or pull the plane backwards.
    r.update([
      {
        hex: "f12345",
        lat: cfg.centerLat,
        lon: cfg.centerLon + 0.004,
        altBaro: 10000,
        gs: 250,
        track: 90,
        seenPos: 3.0,
      },
    ]);

    const tracks = (r as unknown as { tracks: Map<string, { history: { t: number }[] }> }).tracks;
    expect(tracks.get("f12345")?.history.length).toBe(1);
    expect(tracks.get("f12345")?.history[0].t).toBe(19_900);

    // Next fresh API fix (seenPos = 0.5s -> t = 22_500) appends cleanly.
    clockMs += 2_000; // clockMs = 23_000
    r.update([
      {
        hex: "f12345",
        lat: cfg.centerLat,
        lon: cfg.centerLon + 0.015,
        altBaro: 10000,
        gs: 250,
        track: 90,
        seenPos: 0.5,
      },
    ]);
    expect(tracks.get("f12345")?.history.length).toBe(2);
    expect(tracks.get("f12345")?.history[1].t).toBe(22_500);

    // A pipeline-lagged backward jump (numerically newer obsT = 23_800, but 40m
    // west of last fix while flying east at 250 kt) is also rejected.
    clockMs += 1_500; // clockMs = 24_500
    r.update([
      {
        hex: "f12345",
        lat: cfg.centerLat,
        lon: cfg.centerLon + 0.014,
        altBaro: 10000,
        gs: 250,
        track: 90,
        seenPos: 0.7,
      },
    ]);
    expect(tracks.get("f12345")?.history.length).toBe(2);
  });

  it("eases cross-source position jumps across frames when smoothing > 0 and snaps when smoothing = 0", () => {
    vi.stubGlobal("window", { devicePixelRatio: 1 });
    let clockMs = 30_000;
    vi.spyOn(performance, "now").mockImplementation(() => clockMs);

    const runJump = (smoothing: number) => {
      clockMs = 30_000;
      const { canvas } = makeStubCanvas();
      const cfg = {
        ...DEFAULT_CONFIG,
        projectionMode: "flat" as const,
        radiusMiles: 10,
        interpolate: false,
        smoothing,
        showStars: false,
        showPlanets: false,
        showSatellites: false,
      };
      const r = new Renderer(canvas, () => cfg);
      const draw = () => (r as unknown as { draw: () => void }).draw();

      r.update([
        {
          hex: "e99999",
          lat: cfg.centerLat,
          lon: cfg.centerLon,
          altBaro: 10000,
          gs: 0,
          track: 90,
          seenPos: 0,
        },
      ]);
      clockMs += 1_500;
      draw();
      const xBefore = r.getPickable("e99999")!.x;

      // Introduce a sudden ~400m eastward cross-source offset.
      r.update([
        {
          hex: "e99999",
          lat: cfg.centerLat,
          lon: cfg.centerLon + 0.005,
          altBaro: 10000,
          gs: 0,
          track: 90,
          seenPos: 0,
        },
      ]);
      // Advance past RENDER_DELAY_MS in 50ms frames; sample the first frame after the target shifts.
      clockMs += 1_200;
      draw();
      const xAfterOneFrame = r.getPickable("e99999")!.x;
      for (let i = 0; i < 60; i++) {
        clockMs += 50;
        draw();
      }
      const xSettled = r.getPickable("e99999")!.x;
      return { xBefore, xAfterOneFrame, xSettled };
    };

    const snapped = runJump(0);
    const smoothed = runJump(0.3);

    const totalDelta = snapped.xSettled - snapped.xBefore;
    expect(Math.abs(totalDelta)).toBeGreaterThan(5);
    // With smoothing=0, the jump completes in 1 frame.
    expect(snapped.xAfterOneFrame).toBeCloseTo(snapped.xSettled, 2);
    // With smoothing=0.3, the first frame moves only part of the way in the same
    // direction and settles smoothly over subsequent frames.
    const firstStep = smoothed.xAfterOneFrame - smoothed.xBefore;
    expect(Math.sign(firstStep)).toBe(Math.sign(totalDelta));
    expect(Math.abs(firstStep)).toBeLessThan(Math.abs(totalDelta) * 0.7);
    expect(Math.abs(firstStep)).toBeGreaterThan(0);
    expect(smoothed.xSettled).toBeCloseTo(snapped.xSettled, 0);
  });
});
