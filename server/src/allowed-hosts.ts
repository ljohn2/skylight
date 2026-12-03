// Re-export the shared host/origin allowlist with Node's `process.env` as the
// default argument to `buildHostMatcher`.

import {
  buildHostMatcher as buildSharedHostMatcher,
  isOriginAllowed,
  originHostname,
  stripPort,
  type HostMatcher,
} from "@shared/allowed-hosts.js";

export type { HostMatcher };
export { isOriginAllowed, originHostname, stripPort };

export function buildHostMatcher(env: NodeJS.ProcessEnv = process.env): HostMatcher {
  return buildSharedHostMatcher(env);
}
