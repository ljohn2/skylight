// Mechanical probes the tracker's motion model depends on, measured with the
// pose encoder (two-timed sweep: positions read only while stationary):
//   1. DRIVE speed vs ZOOM — a quick spot check of a few bytes at a few zooms
//      (probe-speed-zoom.ts measures the full surface).
//   2. TILT RANGE — whether the head tilts past vertical (measured: it caps
//      at 90°, hence the zenith park in pointing/planner.ts).
//
// When: a fast sanity check that the mechanism still matches the model —
// after a camera swap, a fall, or if tracking suddenly looks wrong.
//
// RUN ON THE PI with skylight-tracker STOPPED (one VISCA client only):
//   sudo systemctl stop skylight-tracker
//   cd ~/skylight/tracker && CAMERA_IP=192.168.5.206 pnpm exec tsx scripts/probe-mech.ts
//   sudo systemctl start skylight-tracker

import { createProbe, sleep } from "./lib/probe-client.js";

const {
  openVisca, closeVisca, readStillPose, rebindSocket, setZoom, readZoom,
  measureDrive, gotoAbs, drive, settleAt, stopMotion,
} = createProbe({
  ip: process.env.CAMERA_IP ?? "192.168.5.206",
  panUpd: 71.714, panZero: 12550, tiltUpd: 69.333, tiltZero: 6240,
});

const T1_MS = 900, T2_MS = 2100;

async function main(): Promise<void> {
  await openVisca();
  for (let i = 0; i < 3; i++) {
    try { console.log(`warmup pose: ${JSON.stringify(await readStillPose())}`); break; }
    catch { await rebindSocket(); }
  }

  console.log("=== 1. DRIVE speed vs ZOOM (pan bytes 0/1, tilt byte 1) ===");
  for (const z of [0, 900, 1437]) {
    setZoom(z);
    await sleep(3500);
    const zr = await readZoom();
    const p0 = await measureDrive("pan", 0, T1_MS, T2_MS);
    const p1 = await measureDrive("pan", 1, T1_MS, T2_MS);
    const t1 = await measureDrive("tilt", 1, T1_MS, T2_MS);
    console.log(`  zoom ${z} (read ${zr}): pan@0 = ${p0.toFixed(2)}  pan@1 = ${p1.toFixed(2)}  tilt@1 = ${t1.toFixed(2)} deg/s`);
  }
  setZoom(0);
  await sleep(2000);

  console.log("=== 2. TILT RANGE: absolute moves past vertical ===");
  for (const t of [90, 100, 120]) {
    gotoAbs(0, t);
    await sleep(3500);
    const p = await readStillPose().catch(() => null);
    console.log(`  commanded tilt ${t} -> reported ${p ? p.tiltDeg.toFixed(2) : "?"}`);
  }
  console.log("  (drive UP from the top at byte 1 for 2 s)");
  drive(1, 0x03, 1, 0x01);
  await sleep(2000);
  stopMotion();
  await sleep(700);
  const top = await readStillPose().catch(() => null);
  console.log(`  after driving up: tilt ${top ? top.tiltDeg.toFixed(2) : "?"}`);

  await settleAt(0, 20);
  stopMotion();
  closeVisca();
  console.log("done — restart the tracker: sudo systemctl start skylight-tracker");
}
void main();
