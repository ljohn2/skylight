// Minimal VISCA-over-IP client for the stand-alone probe/survey scripts
// (one process at a time; the tracker must be stopped). Address and encoder
// units come from the tracker config (camera-config.ts).
import { execFileSync } from "node:child_process";
import { cameraTarget } from "./camera-config.js";
import { createProbe } from "./probe-client.js";
export { sleep } from "./probe-client.js";

export const CAM = cameraTarget();
export const IP = CAM.ip;
export const {
  openVisca, closeVisca, rebindSocket, inquire, gotoAbs, drive, stopMotion,
  setZoom, readStillPose, settleAt, readZoom, measureDrive,
} = createProbe(CAM);

/** One frame from the camera's main RTSP stream to a JPEG file. */
export function grabFrame(file: string): void {
  execFileSync("ffmpeg", ["-loglevel", "error", "-rtsp_transport", "tcp", "-y", "-i", CAM.rtspMain,
    "-frames:v", "1", "-q:v", "3", file], { timeout: 20000 });
}
