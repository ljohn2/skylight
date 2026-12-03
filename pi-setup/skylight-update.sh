#!/usr/bin/env bash
# Nightly self-update, run by skylight-update.timer. Fast-forwards the checkout
# to origin/<branch> (default: main), reinstalls deps, rebuilds, restarts the
# server. Config and data are never touched. A failed build is rolled back to
# the previous commit so the ceiling keeps working.
#
#   SKYLIGHT_BRANCH   branch to follow (default main)
#   APPDIR            checkout (default ~/skylight)
# Turn it off:  sudo systemctl disable --now skylight-update.timer
set -euo pipefail

APPDIR="${APPDIR:-$HOME/skylight}"
BRANCH="${SKYLIGHT_BRANCH:-main}"
cd "$APPDIR"
[ -d .git ] || { echo "not a git checkout; nothing to update"; exit 0; }
export CI=true COREPACK_ENABLE_DOWNLOAD_PROMPT=0

git fetch -q origin "$BRANCH" || { echo "fetch failed; try again tomorrow"; exit 0; }
LOCAL="$(git rev-parse HEAD)"
REMOTE="$(git rev-parse "origin/$BRANCH")"
if [ "$LOCAL" = "$REMOTE" ]; then
  echo "up to date ($(git rev-parse --short HEAD))"
  exit 0
fi
if ! git merge -q --ff-only "origin/$BRANCH"; then
  echo "local changes block a fast-forward; leaving as is"
  exit 0
fi
echo "updating $(git rev-parse --short "$LOCAL") -> $(git rev-parse --short "$REMOTE")"
if pnpm install && pnpm build; then
  sudo systemctl restart skylight-server
  systemctl is-active --quiet skylight-tracker && sudo systemctl restart skylight-tracker || true
  if [ -x "$HOME/.local/bin/skylight-kiosk.sh" ] && pgrep -f "[.]kiosk-profile" >/dev/null 2>&1; then
    UID_NUM="$(id -u)"
    export DISPLAY=:0 XDG_RUNTIME_DIR="/run/user/$UID_NUM"
    export DBUS_SESSION_BUS_ADDRESS="${DBUS_SESSION_BUS_ADDRESS:-unix:path=$XDG_RUNTIME_DIR/bus}"
    if [ -n "${INVOCATION_ID:-}" ]; then
      # Under a Type=oneshot systemd service, background children in the unit's
      # cgroup are killed when this script exits. Only restart Chromium if we
      # can detach it into the user's systemd slice; otherwise let the display
      # page's built-in reload-on-build-change handle the refresh.
      if command -v systemd-run >/dev/null 2>&1 && systemd-run --user --quiet --wait /bin/true 2>/dev/null; then
        pkill -f "[.]kiosk-profile" 2>/dev/null || true
        for _ in 1 2 3 4 5; do
          pgrep -f "[.]kiosk-profile" >/dev/null 2>&1 || break
          sleep 1
        done
        systemd-run --user --quiet --collect --no-block \
          --setenv="DISPLAY=$DISPLAY" \
          --setenv="XDG_RUNTIME_DIR=$XDG_RUNTIME_DIR" \
          "$HOME/.local/bin/skylight-kiosk.sh" || true
      fi
    else
      pkill -f "[.]kiosk-profile" 2>/dev/null || true
      for _ in 1 2 3 4 5; do
        pgrep -f "[.]kiosk-profile" >/dev/null 2>&1 || break
        sleep 1
      done
      setsid "$HOME/.local/bin/skylight-kiosk.sh" </dev/null >"$HOME/kiosk.log" 2>&1 &
    fi
  fi
  echo "updated to $(git rev-parse --short HEAD)"
else
  echo "install/build failed; rolling back to $(git rev-parse --short "$LOCAL")"
  git reset -q --hard "$LOCAL"
  pnpm install >/dev/null 2>&1 || true
  pnpm build >/dev/null 2>&1 || true
  exit 1
fi
