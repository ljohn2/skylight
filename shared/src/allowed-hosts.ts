// Host / Origin allowlist used by both the REST middleware (DNS-rebinding +
// CSRF gates) and WebSocket upgrade / verifyClient checks (cross-site WS
// hijack gate) in both `server/` and `tracker/`.
//
// Defaults are tuned for Skylight's documented topology:
//   - localhost / 127.0.0.1 / [::1]  (developer machine)
//   - RFC1918 LAN IPs                (phone control panel on home Wi-Fi)
//   - IPv6 unique-local + link-local (LAN over IPv6)
//   - *.local                        (mDNS, e.g. skylight.local)
//
// Operators that expose Skylight on a public hostname can add it via the
// ALLOWED_HOSTS env var (comma-separated). Hostnames are matched
// case-insensitively; a leading "*." marks a single-level wildcard.

export interface HostMatcher {
  test(host: string | undefined): boolean;
  describe(): string;
}

const IPV4_SHAPE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const IPV6_CHARS = /^[0-9a-f:]+$/i;
const LOOPBACK_V6 = /^::1$/;
const ULA_V6 = /^f[cd][0-9a-f]{2}:/i;          // fc00::/7
const LINK_LOCAL_V6 = /^fe[89ab][0-9a-f]:/i;   // fe80::/10
const MDNS = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.local$/i;

function parseIPv4(host: string): [number, number, number, number] | null {
  const m = IPV4_SHAPE.exec(host);
  if (!m) return null;
  const parts: number[] = [];
  for (let i = 1; i <= 4; i++) {
    const n = Number(m[i]);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    parts.push(n);
  }
  return parts as [number, number, number, number];
}

function isPrivateOrLoopbackV4(host: string): boolean {
  const ip = parseIPv4(host);
  if (!ip) return false;
  const [a, b] = ip;
  if (a === 127) return true;                       // loopback /8
  if (a === 10) return true;                        // RFC1918 /8
  if (a === 192 && b === 168) return true;          // RFC1918 /16
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918 /12
  if (a === 169 && b === 254) return true;          // link-local /16
  return false;
}

function isLoopbackV4(host: string): boolean {
  const ip = parseIPv4(host);
  return ip !== null && ip[0] === 127;
}

function isValidV6(host: string): boolean {
  return host.includes(":") && IPV6_CHARS.test(host);
}

/**
 * Strip a trailing `:port` from an HTTP Host header or bare hostname.
 * Bracketed IPv6 (`[::1]:3000`) returns the inner address (`::1`).
 * Unbracketed IPv6 (e.g. `::1` from `URL.hostname`) contains multiple colons
 * and has no port to strip — return it verbatim instead of truncating.
 */
export function stripPort(rawHost: string): string {
  if (rawHost.startsWith("[")) {
    const end = rawHost.indexOf("]");
    if (end > 1) {
      const tail = rawHost.slice(end + 1);
      if (tail === "" || /^:\d+$/.test(tail)) {
        return rawHost.slice(1, end);
      }
    }
    return rawHost;
  }
  const first = rawHost.indexOf(":");
  const last = rawHost.lastIndexOf(":");
  if (first > -1 && first === last) {
    const port = rawHost.slice(last + 1);
    if (/^\d+$/.test(port)) return rawHost.slice(0, last);
  }
  return rawHost;
}

function hostnameFromOrigin(origin: string): string | null {
  try {
    const u = new URL(origin);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (u.hostname.startsWith("[") && u.hostname.endsWith("]")) {
      return u.hostname.slice(1, -1).toLowerCase();
    }
    return u.hostname.toLowerCase();
  } catch {
    return null;
  }
}

function matchExtra(host: string, extras: string[]): boolean {
  for (const e of extras) {
    if (e === host) return true;
    if (e.startsWith("*.")) {
      const suffix = e.slice(1); // includes leading "."
      if (host.endsWith(suffix) && host.length > suffix.length) {
        const sub = host.slice(0, -suffix.length);
        if (sub.length > 0 && !sub.includes(".")) return true;
      }
    }
  }
  return false;
}

export function buildHostMatcher(
  env: Record<string, string | undefined> = {},
): HostMatcher {
  const extras = (env.ALLOWED_HOSTS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  const allowPrivateLan = (env.ALLOW_PRIVATE_LAN ?? "1") !== "0";

  function testHostname(host: string): boolean {
    const h = host.toLowerCase();
    if (h === "localhost") return true;
    if (isLoopbackV4(h)) return true;
    if (LOOPBACK_V6.test(h)) return true;
    if (MDNS.test(h)) return true;
    if (allowPrivateLan) {
      if (isPrivateOrLoopbackV4(h)) return true;
      if (isValidV6(h) && (ULA_V6.test(h) || LINK_LOCAL_V6.test(h))) return true;
    }
    return matchExtra(h, extras);
  }

  return {
    test(rawHost: string | undefined): boolean {
      if (!rawHost) return false;
      const host = stripPort(rawHost).toLowerCase();
      if (!host) return false;
      return testHostname(host);
    },
    describe(): string {
      const parts = [
        "localhost / 127.0.0.0/8 / [::1]",
        "*.local (mDNS)",
      ];
      if (allowPrivateLan) {
        parts.push("RFC1918 (10/8, 172.16/12, 192.168/16, 169.254/16)");
        parts.push("IPv6 ULA (fc00::/7) + link-local (fe80::/10)");
      }
      if (extras.length) parts.push(`extras: ${extras.join(", ")}`);
      return parts.join(" | ");
    },
  };
}

export function originHostname(origin: string | undefined): string | null {
  if (!origin) return null;
  return hostnameFromOrigin(origin);
}

/**
 * Browser Origin check for WebSockets and state-mutating HTTP requests.
 * Requests without an Origin header (non-browser clients such as curl or
 * local scripts) are allowed unless Sec-Fetch-Site explicitly marks them
 * cross-site.
 */
export function isOriginAllowed(
  origin: string | undefined,
  matcher: HostMatcher,
  secFetchSite?: string | undefined,
): boolean {
  if (secFetchSite && secFetchSite.toLowerCase() === "cross-site") {
    return false;
  }
  if (!origin) return true;
  const host = originHostname(origin);
  return host !== null && matcher.test(host);
}
