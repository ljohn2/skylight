<h1 align="center">Skylight: Raspberry Pi ADS-B ceiling projector (unofficial fork)</h1>

<p align="center">
  <em>Project the aircraft passing overhead onto your ceiling in real time, like an X-ray through the roof.</em>
</p>

> This repository (`ljohn2/skylight`) is my personal fork of [cpaczek/skylight](https://github.com/cpaczek/skylight), originally created by Cameron Paczek. I am not affiliated with, endorsed by, or connected to the original author or `skylightceiling.com`. The upstream build guide and one-line `curl` installer belong to the original project. Use the `git clone` command in this README if you want this fork.

<p align="center">
  <a href="https://skylightceiling.com/build">Original author's hardware and build guide (skylightceiling.com/build)</a>
  <br><sub>Written for the upstream project. Its <code>curl</code> installer pulls <code>cpaczek/skylight</code>, not this fork.</sub>
</p>

<p align="center">
  <img src="docs/skylight.png" alt="Skylight projected on a ceiling: aircraft, trails, SFO runways and the night sky" width="100%">
</p>

<p align="center">


https://github.com/user-attachments/assets/9256b0eb-cc27-4388-9a4f-0a6c05468304


</p>

Skylight decodes ADS-B radio broadcasts from an RTL-SDR dongle and draws the planes flying overhead onto a ceiling-pointed projector. When a jet passes above your house, it glides across your ceiling at the same moment with its airline, aircraft type, and destination. The background is pure black so the projector frame disappears and only the aircraft and sky objects show up.

Behind the planes, Skylight renders the real sky for your location and time: the sun, moon, bright stars, constellations, naked-eye planets, and satellites including the ISS. Every setting can be adjusted from a phone on your local network.

The default location is San Francisco International (SFO), but it works anywhere. Set your location in the control panel and import your local airport's runways by ICAO or IATA code via OurAirports.

## What I added and fixed in this fork

### Added features

- Granular text and label sizing sliders in `/control`: independent font sizes for aircraft titles, aircraft details (with a live preview in the plane detail card), the Focus theme readout, sky labels (stars, planets, and satellites), range ring labels, compass cardinals, airport codes, and the on-screen HUD.
- Map-mode range ring distance labels (`mi` or `km`) in addition to sky-mode elevation labels, plus a line weight slider where `0` hides the ring lines.
- Independent scaling sliders for star glyphs, planet glyphs, constellation line weight, and airport runway glyphs.
- One-tap aggregator preset chips (`adsb.fi`, `adsb.lol`, `airplanes.live`) in the Source section of `/control` so you can switch public ADS-B feeds without retyping URL templates.
- Direct `file://` support for `radioUrl` (such as `file:///run/dump1090-fa/aircraft.json`), letting the server read `dump1090-fa` output straight from disk instead of routing through a local HTTP server.
- Automatic reload after builds: HTML pages are served with `Cache-Control: no-store`, open display and control pages reload when a new production bundle lands, and the Pi updater follows `main` and refreshes the kiosk.
- No usage telemetry: upstream's daily ping to `telemetry.skylightceiling.com` has been removed completely.
- Native Android companion app: if you prefer a phone app over the `/control` web page, see my unofficial [Skylight Android remote control app](https://github.com/ljohn2/Skylight-Ceiling-Android-App) (works with both this fork and upstream `cpaczek/skylight`).

### Fixes and Raspberry Pi improvements

- Smooth radio-to-API fallback and handoffs: when local radio reception drops or fails while `SUPPLEMENT_API=1`, the server falls back to the public API instead of going dark. Cached API records are aged by elapsed time, merges compare position age (`seenPos`) instead of generic message age (`seen`), per-hex source hysteresis stops rapid radio/API ping-pong, missing callsign and type metadata backfills across sources so labels stop flickering, and an along-track guard prevents backward jumps caused by upstream aggregator latency.
- Smoother display motion: the canvas renderer timestamps fixes by actual observation time (`now - seenPos`), drops backward along-track feed glitches, and applies velocity-feedforward smoothing from the `smoothing` slider so cross-source offsets glide out without adding lag during steady flight.
- Lower RAM and CPU use on smaller Pis: the server builds into a single `esbuild` bundle (`server/dist/index.js`), the renderer caches static sky and backdrop layers on an offscreen canvas (rebuilding only on config changes or every 10 seconds), Chromium kiosk launches with memory-saving flags, SATCAT lookups filter down to active TLEs, idle airport CSV caches evict from memory, SFO ground polling only runs when a TV client is connected, and the Pi updater caps Node's heap and pauses Chromium during builds on 1.5 GB or smaller boards.
- Less SD card wear and quieter logs: the route cache prunes expired entries on disk, repeated identical poller errors log once an hour (plus recovery), `dump1090-fa` uses restart backoff when no dongle is plugged in, and Chromium's kiosk cache lives in tmpfs.
- 24/7 stability and hardening: atomic JSON and CSV writes with graceful shutdown flushes, WebSocket heartbeats and reconnect backoff, track retention across WebSocket reconnects, client config merging with defaults, label alignment and collision fixes, Pi Wayfire/LXDE kiosk and `rtl-sdr-blog` installer fixes, and CSRF plus IPv6 host-allowlist hardening.

## Core Skylight features (from upstream)

- Real-time overhead aircraft from a local RTL-SDR receiver (sub-second updates) or from a free public web API if you want to run without radio hardware.
- Type-aware luminous aircraft silhouettes: widebodies are larger than regional jets, helicopters spin their rotors, and props spin on turboprops and light aircraft.
- Smooth 60 fps motion interpolated from ~1 Hz fixes by rendering slightly behind real time and tweening between positions.
- Comet trails, altitude-graded colors, range rings, a compass overlay, and true-position airport runways so arrivals and departures line up with the real airfield.
- Route info on each tracked flight: destination city, local time at the destination, distance remaining, and a faint great-circle arc toward where it is headed.
- Live sky layer showing the sun, moon with current phase, bright stars, constellation lines, naked-eye planets, and satellites including the ISS computed from TLEs. You can scrub the sky clock forward or back from your phone, or jump to the next ISS pass.
- Phone control panel at `/control` where rotation, theme, palette, filters, and sky toggles update live over your LAN and persist across reboots.
- Optional sky camera tracker: point a VISCA-over-IP + RTSP PTZ camera at the sky and Skylight aims it using ADS-B lead prediction, locks onto the plane with motion-compensated vision that separates moving aircraft from static clouds, steps zoom in as the lock holds, and refits its mount calibration over time. Includes a TV view (`/tv.html`) and a tracker debug UI (`/tracker.html`) with a jog pad, target table, and star-capture calibration wizard.
- Boots straight into a full-screen kiosk on a Raspberry Pi (supporting dual output for a ceiling projector and a TV dashboard).

## Hardware

| Part | Suggested | Notes |
|---|---|---|
| Receiver | Nooelec RTL-SDR v5 bundle (NESDR SMArt v5) | Tested with Skylight; includes a magnetic antenna base and three rods. Any RTL2832U stick works (the installer builds the `rtl-sdr-blog` driver, covering RTL-SDR Blog V3, V4, V4L, FlightAware Pro Stick, and generics). The small included antenna is enough since planes are nearly overhead. The older V4 stick is end-of-life. |
| Compute | Raspberry Pi 5 (8 GB) | Decode and render. Use active cooling for 24/7 operation. See [minimum specs](#minimum-specs) for lighter setups. |
| Projector | A 1080p projector pointed up | A laser unit (such as the Optoma GT2100HDR) gives the deepest blacks, though a budget LED projector works well in a dark room. |
| Display link | micro-HDMI to HDMI | The Pi 5 uses micro-HDMI (not mini-HDMI). |
| Mount | Rotating 1/4-20 stand, pointed up | Lower the stand for a bigger image; tape it down and add a safety tether. |
| Sky camera *(optional)* | Any VISCA-over-IP PTZ with RTSP (such as a 4K NDI conference PTZ) | Only for the auto-filming tracker. Clamp the base rigidly because fast slews will walk an unclamped mount and throw off aim calibration. |

> Budget tip: you do not need an expensive projector. A pricey short-throw laser projector only pays off if you want the image visible in a lit room. In a dim or dark room, an inexpensive native-1080p LED projector like the [Yaber Buffalo Pro U9](https://www.projectorcentral.com/Yaber-Pro_U9.htm) (~$150) works well:
> - From the floor under an ~8 ft ceiling, even a 1.35:1 throw gives a ~5.5 ft image, so short-throw is optional.
> - Low brightness (200 to 400 lumens) looks deeper in a dark room because the screen is mostly black.
> - Check that it is native 1920x1080 (not "1080p supported"), has a quiet fan, and switches straight to HDMI on power-on.

<p align="center">
  <img src="docs/setup.jpg" alt="The build: short-throw projector pointing up at the ceiling, RTL-SDR dipole antenna on the cabinet" width="320">
  <br><em>Short-throw projector pointed at the ceiling with the RTL-SDR dipole on the cabinet.</em>
</p>

You do not need any of this hardware to try Skylight; see Quick start below.

### Minimum specs

The two workloads have very different hardware demands:

- Display and ADS-B decode (the ceiling projector): light. The server is a small Node process and the display is a 2D canvas. A Pi 4 (2 GB) runs it comfortably. A Pi 3B or Pi Zero 2 W can run the display if you cap `maxFps` (for example 30), trim `trailSeconds`, and use `DATA_SOURCE=api` so the board does not also run `dump1090`. 1 GB of RAM is workable but tight; 2 GB or more is comfortable.
- Optional sky-camera tracker (vision): heavy, and the reason for the Pi 5 (8 GB) recommendation. Real-time RTSP decode, 10 Hz vision, and a 15 Hz control loop are too much for a Pi 4 or smaller.

As a rough guide: Pi Zero 2 W or 3B for display only, Pi 4 for display plus local radio, and Pi 5 for everything including the camera tracker.

## Quick start (local, no radio)

Runs on your computer against a free public ADS-B API.

```bash
pnpm install
DATA_SOURCE=api pnpm dev
```

- Display: http://localhost:5173/
- Control panel: http://localhost:5173/control.html (or from your phone at `http://<your-ip>:5173/control.html`)
- Camera tracker debug UI: http://localhost:5173/tracker.html (includes a built-in camera simulator so target selection, prediction, zoom, and calibration work with no camera hardware)
- TV dashboard: http://localhost:5173/tv.html

Next, set your location in the Location section of the control panel by searching a city or airport, tapping Current to use your browser's location, or typing `lat,lon` directly. Because the default is SFO, you will see San Francisco traffic (or an empty sky if your radius is small) until you change it. To draw your local runways, enter the airport's ICAO or IATA code in the Runways field under Location.

### With a radio (locally)

```bash
scripts/install-rtlsdr-fedora.sh    # rtl-sdr-blog driver + blacklist DVB-T (Fedora; see script for Debian)
scripts/run-dump1090-local.sh       # decode + serve aircraft.json on :8080
DATA_SOURCE=radio pnpm dev
```

## Raspberry Pi appliance

Full setup notes are in [`pi-setup/README.md`](pi-setup/README.md), and the original upstream hardware guide is at [skylightceiling.com/build](https://skylightceiling.com/build). Flash the SD card (or use a pre-loaded one), open a terminal on the Pi, and run the command below. It clones this fork, installs the RTL-SDR driver and `dump1090-fa` when a radio is plugged in, builds the app, sets up the systemd service and boot-to-kiosk display, renames the Pi to `skylight`, and reboots:

```bash
git clone https://github.com/ljohn2/skylight.git ~/skylight && cd ~/skylight && ./pi-setup/install-on-pi.sh && ./pi-setup/setup-kiosk.sh && sudo reboot
```

> Do not use `curl -sL skylightceiling.com/install | bash` if you want this fork. That script is hosted by the original author and installs upstream `cpaczek/skylight`.

Once it is running, you can push updates from your dev machine with:

```bash
PI_HOST=skylight.local ./scripts/deploy-to-pi.sh
```

## Docker (server-driven projector)

If you want to drive a projector from a home server instead of a Pi, run the server and display in Docker:

```bash
docker compose up -d --build
# display:  http://<host>:3000/  |  phone panel: http://<host>:3000/control
```

By default it pulls from the free `adsb.fi` API with no radio hardware. To use your own ADS-B receiver, set `DATA_SOURCE=radio` and point `AIRCRAFT_JSON_URL` at an existing `dump1090`, `readsb`, or PiAware feed on your network (or change the URL live in the Source section of `/control`):

```yaml
# compose.yaml
environment:
  DATA_SOURCE: radio
  AIRCRAFT_JSON_URL: http://192.168.1.50:8080/data/aircraft.json
```

Config and route/TLE caches persist in the `skylight-data` volume. The container includes the server and display only; the optional sky-camera tracker needs direct camera and GPU access and is not containerized. If you access the server through a custom hostname or tunnel rather than a LAN IP or `*.local`, add that host to `ALLOWED_HOSTS` (see below).

> Reaching a decoder in another container: Skylight fetches `aircraft.json` from inside its own container, so `localhost` will not work and a sibling container name only resolves when both containers share a Docker network. Use the decoder host's LAN IP (such as `http://192.168.1.50:8080/data/aircraft.json`) or attach Skylight to the decoder's network (see the commented `networks:` block in `compose.yaml`). The status line in `/control` reports why a fetch failed (DNS, refused, or timeout).

## Troubleshooting

No planes when using the public API: the map starts centered on SFO. Open `/control`, set your location (search, Current, or `lat,lon`), and widen the Radius slider if you are far from an airport. Check the status line at the top of `/control` for the active source, aircraft count, and any polling error.

`source fetch failed: ...` in the status line: the reason in parentheses is measured from the server.
- `DNS lookup failed (host)`: the server cannot resolve that hostname. In Docker this usually means the decoder container is not on the same Docker network.
- `connection refused`, `host unreachable`, or `timeout`: the host resolved, but nothing answered on that port. Check the port and verify the feed from the Skylight machine with `curl http://<host>:8080/data/aircraft.json`.
- `HTTP 429`: the public API is rate-limiting requests. Skylight backs off automatically, recovers on its own, and holds planes in place through brief gaps.
- `HTTP 403` or `HTTP 401` on the `api` source: that aggregator stopped serving unauthenticated public traffic (which `airplanes.live` did). Pick another aggregator under Source in `/control`; see [Aggregators](#aggregators).

Aircraft are counted in `/control`, but none appear on screen: the radio hears them without positions. Check `curl -s <radio url> | grep -c '"lat"'`. If it prints `0` while aircraft are listed, `dump1090` was probably started with the wrong `--lat`/`--lon` (it discards positions more than 300 NM from its configured coordinates). Older versions of `pi-setup/install-on-pi.sh` defaulted to SFO unless told otherwise; pull and re-run the installer to clear it (changing your location in `/control` only moves the display, while `dump1090` keeps its own startup flags). If positions are present, check your Location and Radius settings in `/control`.

Pointing at an existing `dump1090`, `readsb`, or PiAware feed: set Radio URL in the Source section of `/control` to your feed's `aircraft.json` (for example `http://<host>:8080/data/aircraft.json`, or `file:///run/dump1090-fa/aircraft.json` on the same Pi) and switch the source to `radio`. It applies on the next poll with no rebuild.

Installer fails with `Unsupported architecture: armhf`: you are running 32-bit Raspberry Pi OS, and Node.js no longer publishes 32-bit ARM builds. Re-flash with 64-bit Raspberry Pi OS; every supported Pi (3, 4, 5, and Zero 2 W) runs 64-bit.

Runways for your airport: open Location in `/control`, find Runways, and enter the ICAO or IATA code (for example `EGLL`, `EDDF`, or `SNA`). Runway geometry comes from the public-domain OurAirports dataset; very small airfields sometimes lack surveyed runway endpoints and return an error.

Clock on the TV dashboard is wrong: it uses the Pi's system clock. Set your timezone with `sudo timedatectl set-timezone <Region/City>`.

## Configuration

`Config` ([`shared/src/config.ts`](shared/src/config.ts)) is the single source of truth, saved to `server/data/config.json` and editable live in `/control`. Main fields:

| Field | Purpose |
|---|---|
| `centerLat` / `centerLon` | Your location (where you are looking up). Editable from Location in `/control` by city, airport code, or `lat,lon`. |
| `locationName` | Display name for the active location in the control panel. |
| `locationProfiles` | Saved places (favorite airports). Tap Save current under Location to store the active spot, then tap a chip to switch back. |
| `radiusMiles` | How far out to draw traffic (default 3 miles, roughly what you can see overhead). |
| `radioUrl` / `apiUrl` | Your local decoder's `aircraft.json` (HTTP or `file://`) and the public aggregator URL. Both are editable live under Source in `/control` (see [Aggregators](#aggregators)). |
| `rotationDeg` / `mirrorX` | Calibration for the ceiling mirror flip (tune against a real passing plane). |
| `theme` | `ambient`, `telemetry`, or `focus`. |
| `aircraftLabelTitlePx` / `aircraftLabelSubPx` / `focusTextSizePx` | Independent font sizes (px) for aircraft titles, detail lines, and the Focus theme bottom-left readout. |
| `skyLabelSizePx` / `rangeRingLabelSizePx` / `compassLabelSizePx` / `airportLabelSizePx` / `hudTextSizePx` | Independent font sizes (px) for sky labels, range ring labels, compass cardinals, airport code labels, and the on-screen HUD. |
| `rangeRingLineWidth` / `runwaySizeScale` / `starSizeScale` / `planetSizeScale` / `constellationLineWidth` | Line weights (px) for range rings and constellations, plus size multipliers for runways, stars, and planets. |
| `showStars` / `showSun` / `showMoon` / `showSatellites` / `showPlanets` | Sky layer toggles. Venus, Jupiter, Mars, Saturn, and Mercury are drawn at their true positions, sized by brightness and labeled so the display stays active even when the sky has no planes. |
| `skyTimeOffsetMin` | Scrub the sky clock for testing (`0` is live). |
| `showDestArc` / `showRouteDetail` | Destination great-circle arc and destination city, local time, and miles-to-go. |
| `tracker.*` | Camera subsystem settings: driver (`sim` or `visca`), camera IP, mount calibration, target selection, prediction and pursuit tuning, zoom, and vision behavior. All live-tunable in `/tracker.html`. |

When you change your location in `/control`, stars, sun, moon, and satellites recalculate automatically for your new coordinates. To swap the runway overlay to your nearest airport, enter its ICAO or IATA code in the Runways field under Location (or turn Airport runways off if you do not want one drawn).

> Location search uses OpenStreetMap's free [Nominatim](https://nominatim.openstreetmap.org/) service. Set `GEOCODE_USER_AGENT` to identify your instance if you query it heavily.

### Aggregators

The `api` source (and `SUPPLEMENT_API=1`) uses a public ADS-B aggregator. They all return readsb-compatible JSON, so switching takes one tap on the preset chips (or editing API URL) under Source in `/control` and applies on the next poll. `{lat}`, `{lon}`, and `{r}` (radius in nautical miles) are filled from your location and range.

| Provider | URL | Notes |
|---|---|---|
| [adsb.fi](https://adsb.fi/) | `https://opendata.adsb.fi/api/v3/lat/{lat}/lon/{lon}/dist/{r}` | Default. Free, no key, personal non-commercial use. Allows 1 request/second. |
| [adsb.lol](https://adsb.lol/) | `https://api.adsb.lol/v2/point/{lat}/{lon}/{r}` | Free, no key (a feeder-earned key is planned). Rate limits tighten under load and caused `429` pauses when tested in October 2026. |
| [airplanes.live](https://airplanes.live/) | `https://api.airplanes.live/v2/point/{lat}/{lon}/{r}` | Feeders only since August 2026; returns `403` to everyone else. |

These networks are volunteer-run, so Skylight polls politely: the aggregator is queried at most once every 2 seconds regardless of the radio poll rate, and a `429` backs off for 15 seconds. Feeding your own receiver back to whichever network you use helps support them and keeps access open if they move to keyed APIs.

### Server environment

| Env | Default | Meaning |
|---|---|---|
| `DATA_SOURCE` | `radio` | `radio` (`dump1090`) or `api` (aggregator, no radio hardware). |
| `AIRCRAFT_JSON_URL` | `http://localhost:8080/data/aircraft.json` | Local `dump1090` feed (supports HTTP or local `file://*.json`). |
| `API_URL` | `https://opendata.adsb.fi/api/v3/lat/{lat}/lon/{lon}/dist/{r}` | Aggregator for the `api` source and supplement. First-run default only; API URL in `/control` takes precedence once saved. |
| `SUPPLEMENT_API` | `1` | When on radio, merge the public API too (keeps low or fading aircraft alive and falls back cleanly if radio drops). |
| `PORT` / `HOST` | `3000` / `0.0.0.0` | HTTP and WebSocket bind address. |
| `ALLOWED_HOSTS` | *(empty)* | Extra Host/Origin allowlist entries, comma-separated. Supports wildcards like `*.example.com`. Loopback, RFC1918 LAN, IPv6 ULA/link-local, and `*.local` are allowed by default. |
| `ALLOW_PRIVATE_LAN` | `1` | Set to `0` to restrict the server to loopback and mDNS only (disables LAN phone control). |
| `GEOCODE_USER_AGENT` | *(skylight default)* | User-Agent sent to Nominatim for location search. |

### Exposing Skylight on a custom hostname

Skylight binds to `0.0.0.0` so the phone control panel works over your home Wi-Fi. To block other websites from talking to your Pi via DNS rebinding, every HTTP request must pass a `Host` header check (and every WebSocket must pass an `Origin` check) against the allowlist.

The defaults cover `localhost`, `127.0.0.1`, `[::1]`, `*.local`, and private LAN ranges (`10/8`, `192.168/16`, `172.16/12`, IPv6 ULA, and link-local). If you expose Skylight on a custom domain or tunnel, add it with `ALLOWED_HOSTS`:

```bash
ALLOWED_HOSTS=skylight.mydomain.com,*.trycloudflare.com pnpm dev
```

## Architecture

```
RTL-SDR ──USB──> dump1090-fa ──> aircraft.json (file:// or :8080)
                                      │ poll ~1 Hz  (+ API supplement)
                                      ▼
                         server/  (Node · Express · ws)  :3000
                         • normalize + enrich (airline/type tables + adsbdb routes)
                         • proxy satellite TLEs (Celestrak)
                         • persist config, broadcast over WebSocket
                         ├──────────────┬──────────────┬───────────────┐
                         ▼              ▼              ▼               ▼
                   Display (/)    Control (/control)  REST /api/*   tracker/  :3001
                   canvas renderer +  phone settings UI             • target selection + az/el
                   sky engine → projector (live, two-way)             lead prediction (ECEF)
                                                                    • velocity pursuit + zoom
                                                                    • vision: motion-compensated
                                                                      detector, lag-compensated
                                                                    • VISCA-over-IP → PTZ camera
                                                                    • RTSP → H.264 passthrough
                                                                      (/video-ws) + MJPEG
                                                                    • TV dashboard + debug UI
```

- `shared/`: TypeScript types, config schema, and pure geo, projection, and pointing math (ECEF az/el, mount model and calibration solver, alpha-beta trackers, FOV/zoom).
- `server/`: polls the radio (primary) and API (supplement), enriches aircraft, proxies TLEs, persists config, and broadcasts snapshots over WebSocket.
- `web/`: Vite and React frontend with four pages: the display (`<canvas>` renderer and celestial engine), the mobile control panel, the TV dashboard, and the tracker debug UI.
- `tracker/`: the optional camera controller. Runs against a built-in simulator with zero hardware and replays recorded sessions deterministically for debugging.
  - Pointing picks a target and leads each axis by its command latency (pan ~0.6 s, tilt ~0.4 s) on top of fix age and decode latency. Near-zenith passes park on the exit azimuth and let the plane fly through; passes crossing the pan dead zone pre-position on the far side.
  - Velocity pursuit runs a PI loop on the dead-reckoned pose referenced to the command issued one latency ago, with dither ripple removed. The driver sigma-delta dithers between the camera's discrete speed steps using a zoom-dependent speed table. Absolute moves are used only for acquisition, zenith parks, and dead-zone wraps.
  - The zoom ladder starts wide and steps tighter only while the vision lock holds, capped by ADS-B framing and a gear-aware floor (at full tele the pan axis only has ~1.5, 3, and 7 deg/s gears, so fast pan holds wider).
  - Vision correction uses motion-compensated frame differencing and a world-frame track table; the locked track's offset from the ADS-B prediction is glided onto the aim as a bias correction.
  - Auto-calibration collects mount-model samples from steady locked frames, refits the model between passes, and applies it only when it beats the current fit.
  - A per-azimuth clear-sky horizon (`tracker.limits.horizon`) restricts both target selection and aiming.
  - Pass archive records each tracked pass (clip and telemetry), summarizes it, and uploads it; see [`docs/pass-archive.md`](docs/pass-archive.md).
  - `tracker/scripts/` contains bench tools for speed-vs-zoom, FOV, video latency, motion smoothness, and calibration analysis.

Stack: TypeScript, React, Vite, Express, ws, pnpm workspaces, [astronomy-engine](https://github.com/cosinekitty/astronomy), and [satellite.js](https://github.com/shashwatak/satellite-js).

## Credits and data

- ADS-B decode: [dump1090-fa](https://github.com/flightaware/dump1090) and RTL-SDR Blog [drivers](https://github.com/rtlsdrblog/rtl-sdr-blog)
- Routes and aircraft enrichment: [adsbdb](https://www.adsbdb.com/)
- Public ADS-B fallback feeds: [adsb.fi](https://adsb.fi/) and [adsb.lol](https://adsb.lol/)
- Satellite elements: [Celestrak](https://celestrak.org/)
- Airport and runway data: [OurAirports](https://ourairports.com/)

## Updates

A Pi installed from this fork follows `main` and updates itself nightly via `skylight-update.timer` (between 04:00 and 07:00 local time, fast-forward only, rolling back automatically if a build fails).

Turn off automatic updates on a Pi with `sudo systemctl disable --now skylight-update.timer` (or install with `AUTO_UPDATE=0`). To update manually, run `./pi-setup/skylight-update.sh` (or pull and re-run `./pi-setup/install-on-pi.sh`).

## Privacy

Skylight only listens for aircraft broadcasts; it never transmits. It contacts the internet only for the optional public ADS-B feed (which receives your configured location), map search, flight routes, satellite elements, and airport data. Upstream's daily usage ping (`telemetry.skylightceiling.com`) has been removed from this fork, so no usage telemetry is sent.

## Support and attribution

Skylight was created by Cameron Paczek at [cpaczek/skylight](https://github.com/cpaczek/skylight) under the MIT license. This fork (`ljohn2/skylight`) is maintained independently by `ljohn2` and is not affiliated with, endorsed by, or supported by the original author.

- Report bugs or questions for this fork on this repo's [Issues tab](https://github.com/ljohn2/skylight/issues), not on upstream.
- If you want to thank the original creator of Skylight, Cameron Paczek's tip links are on [cpaczek/skylight](https://github.com/cpaczek/skylight#support).

## License

[MIT](LICENSE)
