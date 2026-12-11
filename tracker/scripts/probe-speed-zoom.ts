// Speed-vs-zoom SURFACE: sustained drive rate for each pan/tilt speed byte at
// several zoom positions, by pose-encoder two-timed sweep (positions read
// only while stationary). This firmware scales drive speed with zoom, and the
// result is the camera profile's speedSurface (tracker.camera, see
// shared/src/camera-profile.ts; paste the RESULTS_JSON rows).
//
// When: after a firmware update or a camera swap, or when tele tracking
// shows the integrator winding up (the dither's model no longer matches).
//
// RUN ON THE PI with skylight-tracker STOPPED (one VISCA client only):
//   sudo systemctl stop skylight-tracker
//   cd ~/skylight/tracker && CAMERA_IP=192.168.5.206 pnpm exec tsx scripts/probe-speed-zoom.ts
//   sudo systemctl start skylight-tracker

import {
  openVisca, closeVisca, readStillPose, rebindSocket, setZoom, sleep,
  readZoom, measureDrive, settleAt, stopMotion,
} from "./lib/visca-probe.js";

const T1_MS = 700, T2_MS = 1600;

async function main(): Promise<void> {
  await openVisca();
  for (let i = 0; i < 3; i++) {
    try { console.log(`warmup pose: ${JSON.stringify(await readStillPose())}`); break; }
    catch { await rebindSocket(); }
  }
  const ZOOMS = (process.env.ZOOMS ?? "0,300,600,900,1200").split(",").map(Number);
  const PAN_BYTES = (process.env.PAN_BYTES ?? "1,2,3,4,6,8,12,18").split(",").map(Number);
  const TILT_BYTES = (process.env.TILT_BYTES ?? "1,2,3,5,8").split(",").map(Number);
  const results: { axis: string; zoom: number; zoomRead: number; byte: number; dps: number }[] = [];
  for (const z of ZOOMS) {
    setZoom(z);
    await sleep(3500);
    const zr = await readZoom();
    for (const b of PAN_BYTES) {
      const r = await measureDrive("pan", b, T1_MS, T2_MS);
      results.push({ axis: "pan", zoom: z, zoomRead: zr, byte: b, dps: r });
      console.log(`  zoom ${z} (read ${zr}) pan@${b} = ${r.toFixed(2)} deg/s`);
    }
    for (const b of TILT_BYTES) {
      const r = await measureDrive("tilt", b, T1_MS, T2_MS);
      results.push({ axis: "tilt", zoom: z, zoomRead: zr, byte: b, dps: r });
      console.log(`  zoom ${z} (read ${zr}) tilt@${b} = ${r.toFixed(2)} deg/s`);
    }
  }
  setZoom(0);
  await sleep(2000);
  await settleAt(0, 20);
  stopMotion();
  closeVisca();
  console.log("RESULTS_JSON " + JSON.stringify(results));
  console.log("done — restart the tracker: sudo systemctl start skylight-tracker");
}
void main();
