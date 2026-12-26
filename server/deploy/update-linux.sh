#!/usr/bin/env bash
# Update an existing Mocu Linux VPS from the desktop bundle, preserving its registrations and database.
set -Eeuo pipefail
umask 077
stage=${1:?Missing staging directory}
[ "$(id -u)" = 0 ] || { echo 'Server update requires sudo access.' >&2; exit 1; }
[ -s /opt/mocu/mocu.mjs ] && [ -r /etc/mocu/coordinator.env ] && [ -r /etc/mocu/worker.env ] || { echo 'Existing managed Mocu installation not found.' >&2; exit 1; }
exec 9>/run/lock/mocu-install.lock
flock -w 30 9
source "$stage/apt-linux.sh"
source "$stage/gui-linux.sh"
node_bin=''
for candidate in /usr/bin/node /usr/local/bin/node /opt/mocu/node/bin/node; do
  if [ -x "$candidate" ] && "$candidate" -e 'require("node:sqlite")' >/dev/null 2>&1; then node_bin=$candidate; break; fi
done
[ -n "$node_bin" ] || { echo 'Compatible installed Node runtime not found.' >&2; exit 1; }
export MOCU_URL=http://127.0.0.1:8787
export MOCU_OWNER_TOKEN="$(sed -n 's/^MOCU_OWNER_TOKEN=//p' /etc/mocu/coordinator.env)"
[ "${#MOCU_OWNER_TOKEN}" -ge 32 ] || { echo 'Invalid installed coordinator credentials.' >&2; exit 1; }
ensure_idle() {
  local running
  "$node_bin" /opt/mocu/mocu.mjs server stats >"$stage/stats.json"
  running=$("$node_bin" -e 'const stats=JSON.parse(require("fs").readFileSync(process.argv[1]));if(!Array.isArray(stats.runs))throw Error("Invalid coordinator statistics"); console.log(stats.runs.filter(run=>run.status==="running").reduce((sum,run)=>sum+Number(run.count),0))' "$stage/stats.json")
  if [ "$running" != 0 ]; then
    echo 'A job is running. Wait for it to finish before updating the server.' >&2; exit 1
  fi
}
ensure_idle
# Provide the dependency managers to existing managed workers as well.
if command -v apt-get >/dev/null; then
  if ! command -v python3 >/dev/null || ! python3 -c 'import ensurepip' >/dev/null 2>&1; then
    mocu_apt update
    mocu_apt install -y python3 python3-venv
  fi
  if [ ! -x "$(dirname "$node_bin")/npm" ] && ! command -v npm >/dev/null; then
    mocu_apt update
    mocu_apt install -y npm
  fi
  if ! command -v make >/dev/null || ! command -v g++ >/dev/null || ! command -v python3-config >/dev/null; then
    mocu_apt update
    mocu_apt install -y build-essential python3-dev
  fi
fi
prepare_gui_packages
ensure_idle
worker_token=$(sed -n 's/^MOCU_WORKER_TOKEN=//p' /etc/mocu/worker.env)
worker_id=$(MOCU_WORKER_TOKEN="$worker_token" "$node_bin" -e 'fetch("http://127.0.0.1:8787/v1/workers/me",{headers:{Authorization:"Bearer "+process.env.MOCU_WORKER_TOKEN},signal:AbortSignal.timeout(10000)}).then(async response=>{if(!response.ok)throw Error("Installed worker could not be identified");const worker=await response.json();if(worker.kind!=="server")throw Error("Installed worker is not a server worker");console.log(worker.id);}).catch(error=>{console.error(error.message);process.exitCode=1;})')
"$node_bin" "$stage/mocu.mjs" server coverage >/dev/null
install -m 0644 /opt/mocu/mocu.mjs "$stage/previous.mjs"
install -d -m 0755 /etc/systemd/system/mocu-worker.service.d
if [ -f /etc/systemd/system/mocu-worker.service.d/extension-data.conf ]; then
  install -m 0600 /etc/systemd/system/mocu-worker.service.d/extension-data.conf "$stage/previous-extension-data.conf"
fi
for service in mocu-coordinator mocu-worker; do
  if [ -f "/etc/systemd/system/$service.service.d/live-shares.conf" ]; then
    install -m 0600 "/etc/systemd/system/$service.service.d/live-shares.conf" "$stage/previous-$service-live-shares.conf"
  fi
done
if [ -s "$stage/extensions.json" ] && [ -f /opt/mocu/config/extensions.json ]; then
  install -m 0600 /opt/mocu/config/extensions.json "$stage/previous-extensions.json"
fi
terminal_preexisting=0
if [ -f /etc/systemd/system/mocu-terminal.socket ]; then
  terminal_preexisting=1
  install -m 0600 /etc/systemd/system/mocu-terminal.socket "$stage/previous-terminal.socket"
  install -m 0600 /etc/systemd/system/mocu-terminal@.service "$stage/previous-terminal.service"
fi
browser_preexisting=0
if [ -f /etc/mocu/browser-extension.json ] && [ -f /opt/mocu/browser-extension.crx ] && [ -f /opt/mocu/gui-extension-id ]; then
  previous_id=$(cat /opt/mocu/gui-extension-id)
  if [[ "$previous_id" =~ ^[a-p]{32}$ ]] && [ -f "/opt/google/chrome/extensions/$previous_id.json" ]; then browser_preexisting=1; fi
fi
gui_preexisting=0
if [ -f /etc/systemd/system/mocu-gui.service ]; then
  gui_preexisting=1
  install -m 0600 /etc/systemd/system/mocu-gui.service "$stage/previous-gui.service"
  install -m 0700 /opt/mocu/gui-session.sh "$stage/previous-gui-session.sh"
  cp -a /opt/mocu/gui-extension "$stage/previous-gui-extension"
fi
if [ -f /opt/mocu/config/gui-vision.json ]; then install -m 0600 /opt/mocu/config/gui-vision.json "$stage/previous-gui-vision.json"; fi
rollback() {
  trap - ERR
  systemctl stop mocu-gui || true
  if [ "$gui_preexisting" = 1 ]; then
    install -m 0644 "$stage/previous-gui.service" /etc/systemd/system/mocu-gui.service
    install -m 0755 "$stage/previous-gui-session.sh" /opt/mocu/gui-session.sh
    cp -a "$stage/previous-gui-extension/." /opt/mocu/gui-extension/
    if [ "$browser_preexisting" = 1 ]; then
      # Re-sign the restored source at the next revision so Chrome can accept the rollback.
      install_browser_extension || true
    fi
  else
    systemctl disable mocu-gui || true
    rm -f /etc/systemd/system/mocu-gui.service /etc/systemd/system/mocu-worker.service.d/gui.conf /etc/systemd/system/mocu-coordinator.service.d/gui.conf
  fi
  if [ "$browser_preexisting" = 0 ] && [ -f /opt/mocu/gui-extension-id ]; then
    previous_id=$(cat /opt/mocu/gui-extension-id)
    if [[ "$previous_id" =~ ^[a-p]{32}$ ]]; then rm -f "/opt/google/chrome/extensions/$previous_id.json"; fi
  fi
  if [ -f "$stage/previous-gui-vision.json" ]; then
    install -m 0640 -o root -g mocu-worker "$stage/previous-gui-vision.json" /opt/mocu/config/gui-vision.json
  elif [ -s "$stage/gui-vision.json" ]; then rm -f /opt/mocu/config/gui-vision.json; fi
  if [ "$terminal_preexisting" = 1 ]; then
    install -m 0644 "$stage/previous-terminal.socket" /etc/systemd/system/mocu-terminal.socket
    install -m 0644 "$stage/previous-terminal.service" /etc/systemd/system/mocu-terminal@.service
  else
    systemctl disable --now mocu-terminal.socket || true
    rm -f /etc/systemd/system/mocu-terminal.socket /etc/systemd/system/mocu-terminal@.service
  fi
  if [ -f "$stage/previous-extension-data.conf" ]; then
    install -m 0644 "$stage/previous-extension-data.conf" /etc/systemd/system/mocu-worker.service.d/extension-data.conf
  else
    rm -f /etc/systemd/system/mocu-worker.service.d/extension-data.conf
  fi
  for service in mocu-coordinator mocu-worker; do
    if [ -f "$stage/previous-$service-live-shares.conf" ]; then
      install -m 0644 "$stage/previous-$service-live-shares.conf" "/etc/systemd/system/$service.service.d/live-shares.conf"
    else
      rm -f "/etc/systemd/system/$service.service.d/live-shares.conf"
    fi
  done
  systemctl daemon-reload || true
  if [ -s "$stage/previous-extensions.json" ]; then
    install -m 0640 -o root -g mocu-worker "$stage/previous-extensions.json" /opt/mocu/config/extensions.json
  elif [ -s "$stage/extensions.json" ]; then
    rm -f /opt/mocu/config/extensions.json /etc/systemd/system/mocu-worker.service.d/managed-extensions.conf
    systemctl daemon-reload
  fi
  install -m 0644 "$stage/previous.mjs" /opt/mocu/mocu.mjs.new
  mv -f /opt/mocu/mocu.mjs.new /opt/mocu/mocu.mjs
  systemctl restart mocu-coordinator mocu-worker || true
  if [ "$gui_preexisting" = 1 ]; then systemctl restart mocu-gui || true; fi
  echo 'Update did not pass health checks. The previous bundle was restored.' >&2
}
trap 'rollback' ERR
install -m 0644 "$stage/mocu.mjs" /opt/mocu/mocu.mjs.new
mv -f /opt/mocu/mocu.mjs.new /opt/mocu/mocu.mjs
printf '[Service]\nStateDirectory=mocu-worker\nEnvironment=MOCU_EXTENSION_DATA=/var/lib/mocu-worker/extensions\n' >/etc/systemd/system/mocu-worker.service.d/extension-data.conf
systemctl daemon-reload
if [ -s "$stage/extensions.json" ]; then
  install -d -m 0750 -o root -g mocu-worker /opt/mocu/config
  install -m 0640 -o root -g mocu-worker "$stage/extensions.json" /opt/mocu/config/extensions.json
  install -d -m 0755 /etc/systemd/system/mocu-worker.service.d
  printf '[Service]\nEnvironment=MOCU_EXTENSION_PROFILE=/opt/mocu/config/extensions.json\n' >/etc/systemd/system/mocu-worker.service.d/managed-extensions.conf
  systemctl daemon-reload
fi
source "$stage/terminal-linux.sh"
install_terminal
install_gui
started=$("$node_bin" -e 'console.log(Date.now())')
if ! systemctl restart mocu-coordinator mocu-worker; then rollback; exit 1; fi
ready=0
for _ in $(seq 1 30); do
  if "$node_bin" /opt/mocu/mocu.mjs device list > "$stage/devices.json" 2>/dev/null && systemctl is-active --quiet mocu-worker && managed_capabilities_ready "$stage/devices.json" "$worker_id" && "$node_bin" -e 'const devices=JSON.parse(require("fs").readFileSync(process.argv[1]));process.exit(devices.some(worker=>worker.id===process.argv[2]&&!worker.revoked&&Number(worker.seen)>=Number(process.argv[3]))?0:1)' "$stage/devices.json" "$worker_id" "$started"; then ready=1; break; fi
  sleep 1
done
if [ "$ready" != 1 ]; then rollback; exit 1; fi
if [ -s "$stage/extension-client.json" ]; then
  if ! "$node_bin" - "$stage/extension-client.json" "$worker_id" "$stage/extensions.json" "$gui_grants" <<'NODE'
const fs=require('node:fs'),crypto=require('node:crypto');
const id=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
const profile=fs.existsSync(process.argv[4])?JSON.parse(fs.readFileSync(process.argv[4],'utf8')):{extensions:[]};
const hostTools=[['tool','server_info','inspect'],['tool','terminal_executor','terminal_executor']].map(tool=>'tool.'+crypto.createHash('sha256').update(JSON.stringify(tool)).digest('hex'));
const gui=JSON.parse(process.argv[5]);
const capabilities=['extensions.install.v1',...hostTools,...gui.required,...gui.optional,...profile.extensions.flatMap(e=>e.commands.map(c=>'tool.'+crypto.createHash('sha256').update(JSON.stringify(['extension',e.id,c])).digest('hex')))];
fetch('http://127.0.0.1:8787/v1/clients/extensions',{method:'POST',headers:{Authorization:'Bearer '+process.env.MOCU_OWNER_TOKEN,'Content-Type':'application/json'},body:JSON.stringify({id,worker:process.argv[3],capabilities}),signal:AbortSignal.timeout(10000)})
  .then(r=>{if(!r.ok)throw Error();}).catch(()=>{console.error('Failed to authorize server host capabilities');process.exitCode=1;});
NODE
  then rollback; exit 1; fi
fi
trap - ERR
printf 'MOCU_UPDATE_OK\n'
