#!/usr/bin/env bash
# Sourced by the managed Linux install and update scripts.
install_browser_extension() {
  # Package the companion with a per-VPS signing key. Chrome's Linux external-extension JSON installs it on launch.
  "$node_bin" /opt/mocu/mocu.mjs gui pack-extension /opt/mocu/gui-extension /etc/mocu/browser-extension.pem /etc/mocu/browser-extension.json "$stage" > "$stage/browser-pack-result.json" || return 1
  local extension_id
  extension_id=$("$node_bin" -p 'JSON.parse(require("fs").readFileSync(process.argv[1])).id' "$stage/browser-pack-result.json") || return 1
  [[ "$extension_id" =~ ^[a-p]{32}$ ]] || return 1
  install -m 0644 "$stage/browser-extension.crx" /opt/mocu/browser-extension.crx.new
  mv -f /opt/mocu/browser-extension.crx.new /opt/mocu/browser-extension.crx
  install -m 0600 "$stage/browser-extension.json" /etc/mocu/browser-extension.json
  install -d -m 0755 /opt/google/chrome/extensions
  install -m 0644 "$stage/browser-external.json" "/opt/google/chrome/extensions/$extension_id.json"
  printf '%s\n' "$extension_id" > /opt/mocu/gui-extension-id
  chmod 0644 /opt/mocu/gui-extension-id
  printf '#!/bin/sh\nexec %s /opt/mocu/mocu.mjs gui native-token "$@"\n' "$node_bin" >/opt/mocu/gui-native-host
  chmod 0755 /opt/mocu/gui-native-host
  for directory in /var/lib/mocu-gui/profile/NativeMessagingHosts /var/lib/mocu-gui/.config/google-chrome/NativeMessagingHosts; do
    install -d -m 0700 -o mocu-gui -g mocu-gui-access "$directory"
    install -m 0644 -o mocu-gui -g mocu-gui-access "$stage/browser-native.json" "$directory/com.mocu.server_bridge.json"
  done
  chown mocu-gui:mocu-gui-access /var/lib/mocu-gui/profile /var/lib/mocu-gui/.config /var/lib/mocu-gui/.config/google-chrome

}

gui_architecture() {
  case $(uname -m) in
    x86_64) printf 'amd64\n' ;;
    aarch64|arm64) printf 'arm64\n' ;;
    *) return 1 ;;
  esac
}

# Finish package operations before replacing the live Mocu bundle and units.
prepare_gui_packages() {
  command -v apt-get >/dev/null || return 0
  local arch
  arch=$(gui_architecture) || return 0
  mocu_apt update
  mocu_apt install -y --no-install-recommends xvfb openbox xdotool wmctrl xauth x11-utils xclip dbus-x11 libgtk-3-bin xdg-utils imagemagick fonts-liberation fonts-dejavu-core fonts-noto-color-emoji curl ca-certificates
  if dpkg-query -W -f='${Status}' google-chrome-stable 2>/dev/null | grep -q '^install ok installed$'; then
    mocu_apt install -y --only-upgrade google-chrome-stable
  else
    curl -fsSL --proto '=https' --retry 2 --connect-timeout 15 "https://dl.google.com/linux/direct/google-chrome-stable_current_${arch}.deb" -o "$stage/google-chrome-stable.deb"
    [ "$(dpkg-deb -f "$stage/google-chrome-stable.deb" Package)" = google-chrome-stable ]
    [ "$(dpkg-deb -f "$stage/google-chrome-stable.deb" Architecture)" = "$arch" ]
    mocu_apt install -y "$stage/google-chrome-stable.deb"
  fi
  /usr/bin/google-chrome-stable --version
}

install_gui() {
  gui_grants='{"required":[],"optional":[]}'
  if ! command -v apt-get >/dev/null; then
    echo 'Graphical support requires Ubuntu or Debian with an apt browser package.' >&2; return 0
  fi
  if ! gui_architecture >/dev/null; then
    echo 'Google Chrome requires a supported 64-bit VPS CPU.' >&2; return 0
  fi
  gui_grants=$("$node_bin" /opt/mocu/mocu.mjs gui capabilities)
  local browser=/usr/bin/google-chrome-stable
  "$browser" --version
  install -d -m 0755 /usr/share/applications
  cat > /usr/share/applications/mocu-chrome.desktop <<DESKTOP
[Desktop Entry]
Type=Application
Name=Chrome (Mocu)
Exec=$browser --user-data-dir=/var/lib/mocu-gui/profile %U
Terminal=false
Categories=Network;WebBrowser;
DESKTOP
  if ! getent group mocu-gui-access >/dev/null; then groupadd --system mocu-gui-access; fi
  if ! id mocu-gui >/dev/null 2>&1; then useradd --system --gid mocu-gui-access --home-dir /var/lib/mocu-gui --no-create-home --shell /usr/sbin/nologin mocu-gui; fi
  install -d -m 0700 -o mocu-gui -g mocu-gui-access /var/lib/mocu-gui
  install -d -m 0755 /opt/mocu/gui-extension
  for file in manifest.json service-worker.js browser-actions.js popup.html popup.js; do install -m 0644 "$stage/gui-$file" "/opt/mocu/gui-extension/$file"; done
  install -m 0755 "$stage/gui-session.sh" /opt/mocu/gui-session.sh
  install_browser_extension
  cat > /etc/systemd/system/mocu-gui.service <<UNIT
[Unit]
Description=Mocu graphical browser session
After=network.target
[Service]
User=mocu-gui
Group=mocu-gui-access
Environment=MOCU_GUI_WORKER=$worker_id
RuntimeDirectory=mocu-gui
RuntimeDirectoryMode=0750
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/mocu-gui /run/mocu-gui
InaccessiblePaths=-/etc/mocu -/opt/mocu/config -/var/lib/mocu-server -/var/lib/mocu-worker -/var/lib/mocu-terminal
ExecStart=/usr/bin/dbus-run-session -- /opt/mocu/gui-session.sh $node_bin $browser
Restart=always
RestartSec=3
TimeoutStopSec=10
UMask=0077
TasksMax=1024
[Install]
WantedBy=multi-user.target
UNIT
  for service in mocu-worker mocu-coordinator; do
    install -d -m 0755 "/etc/systemd/system/$service.service.d"
    printf '[Service]\nSupplementaryGroups=mocu-gui-access\n' > "/etc/systemd/system/$service.service.d/gui.conf"
  done
  if [ -s "$stage/gui-vision.json" ]; then
    "$node_bin" -e 'const v=JSON.parse(require("fs").readFileSync(process.argv[1]));if(!v.name||!v.key||new URL(v.base).protocol!=="https:")throw Error("Invalid GUI vision configuration")' "$stage/gui-vision.json"
    install -d -m 0750 -o root -g mocu-worker /opt/mocu/config
    install -m 0640 -o root -g mocu-worker "$stage/gui-vision.json" /opt/mocu/config/gui-vision.json
  fi
  systemctl daemon-reload
  systemctl enable mocu-gui
  systemctl restart mocu-gui
  # Probe the actual display and browser extension before granting either capability.
  for _ in $(seq 1 60); do
    if runuser -u mocu-gui -- "$node_bin" /opt/mocu/mocu.mjs gui probe >/dev/null 2>&1; then return 0; fi
    sleep 1
  done
  echo 'The graphical display or browser extension did not become ready. See journalctl -u mocu-gui.' >&2
  return 1
}
