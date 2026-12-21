#!/usr/bin/env bash
# Runs in the dedicated GUI service's private X11 session.
set -euo pipefail
export HOME=/var/lib/mocu-gui DISPLAY=:97 XAUTHORITY=/var/lib/mocu-gui/Xauthority
export XDG_RUNTIME_DIR=/run/mocu-gui/runtime
mkdir -p "$XDG_RUNTIME_DIR" "$HOME/profile" "$HOME/extension"
chmod 700 "$XDG_RUNTIME_DIR" "$HOME/profile" "$HOME/extension"
rm -f /run/mocu-gui/control.sock "$XAUTHORITY"
umask 077
od -An -N32 -tx1 /dev/urandom | tr -d ' \n' > "$HOME/extension/token"
touch "$XAUTHORITY"
xauth -f "$XAUTHORITY" add "$DISPLAY" MIT-MAGIC-COOKIE-1 "$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"
Xvfb "$DISPLAY" -screen 0 1280x800x24 -nolisten tcp -auth "$XAUTHORITY" &
for _ in $(seq 1 50); do if xdpyinfo >/dev/null 2>&1; then break; fi; sleep .2; done
xdpyinfo >/dev/null
openbox --sm-disable &
# The broker owns Chrome's lifecycle. Xvfb and Openbox remain available during browser sleep.
MOCU_GUI_BROWSER="$2" "$1" /opt/mocu/mocu.mjs gui serve &
wait -n
exit 1
