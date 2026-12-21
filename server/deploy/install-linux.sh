#!/usr/bin/env bash
# Runs on the VPS as root with a private staging directory supplied by Mocu.
set -euo pipefail
umask 077
stage=${1:?Missing staging directory}
exec 3>&1
exec 1>&2
trap 'echo "Mocu installation failed at line $LINENO" >&2' ERR

[ "$(id -u)" = 0 ] || { echo 'Use root or a user with sudo access.'; exit 1; }
[ -d /run/systemd/system ] || { echo 'A Linux VPS using systemd is required.'; exit 1; }
command -v flock >/dev/null
exec 9>/run/lock/mocu-install.lock
flock -w 30 9
install -d -m 0755 /opt/mocu
install -d -m 0700 /etc/mocu

# Prefer a working system Node; otherwise install an official Node binary in Mocu's directory.
node_bin=/usr/bin/node
valid_node() {
  [ -n "$1" ] && "$1" -e 'const [major,minor]=process.versions.node.split(".").map(Number); if(major<22||(major===22&&minor<12))process.exit(1); require("node:sqlite")' >/dev/null 2>&1
}
if ! valid_node "$node_bin"; then node_bin=/usr/local/bin/node; fi
if ! valid_node "$node_bin"; then node_bin=/opt/mocu/node/bin/node; fi
if ! valid_node "$node_bin"; then
  if ! command -v curl >/dev/null || ! command -v xz >/dev/null; then
    command -v apt-get >/dev/null || { echo 'curl and xz are required on this distribution.'; exit 1; }
    apt-get update
    DEBIAN_FRONTEND=noninteractive apt-get install -y ca-certificates curl xz-utils
  fi
  case $(uname -m) in
    x86_64) arch=x64 ;;
    aarch64|arm64) arch=arm64 ;;
    *) echo 'Unsupported Linux CPU architecture.'; exit 1 ;;
  esac
  # Versioned distribution manifest; HTTPS is required for all downloads.
  base=https://nodejs.org/dist/latest-v22.x
  curl -fsSL --proto '=https' --retry 2 --connect-timeout 15 "$base/SHASUMS256.txt" -o "$stage/SHASUMS256.txt"
  archive=$(awk -v arch="$arch" '$2 ~ ("^node-v22\\.[0-9]+\\.[0-9]+-linux-" arch "\\.tar\\.xz$") {print $2; exit}' "$stage/SHASUMS256.txt")
  [ -n "$archive" ]
  curl -fsSL --proto '=https' --retry 2 --connect-timeout 15 "$base/$archive" -o "$stage/$archive"
  (cd "$stage"; awk -v file="$archive" '$2==file' SHASUMS256.txt | sha256sum -c -)
  install -d -m 0755 /opt/mocu/node
  tar -xJf "$stage/$archive" --strip-components=1 -C /opt/mocu/node
  node_bin=/opt/mocu/node/bin/node
  valid_node "$node_bin"
fi

# Headless extension dependency managers are installed once with the worker.
if command -v apt-get >/dev/null; then
  if ! command -v python3 >/dev/null || ! python3 -c 'import ensurepip' >/dev/null 2>&1; then
    apt-get update
    DEBIAN_FRONTEND=noninteractive apt-get install -y python3 python3-venv
  fi
  if [ ! -x "$(dirname "$node_bin")/npm" ] && ! command -v npm >/dev/null; then
    apt-get update
    DEBIAN_FRONTEND=noninteractive apt-get install -y npm
  fi
  if ! command -v make >/dev/null || ! command -v g++ >/dev/null || ! command -v python3-config >/dev/null; then
    apt-get update
    DEBIAN_FRONTEND=noninteractive apt-get install -y build-essential python3-dev
  fi
fi
for account in mocu-coordinator mocu-worker; do
  if ! id "$account" >/dev/null 2>&1; then useradd --system --user-group --no-create-home --shell /usr/sbin/nologin "$account"; fi
done
# Never replace existing credentials or database when repairing/reinstalling.
if [ ! -s /etc/mocu/coordinator.env ]; then
  owner=$("$node_bin" "$stage/mocu.mjs" server token)
  printf 'MOCU_OWNER_TOKEN=%s\n' "$owner" >/etc/mocu/coordinator.env
fi
chmod 0600 /etc/mocu/coordinator.env
owner=$(sed -n 's/^MOCU_OWNER_TOKEN=//p' /etc/mocu/coordinator.env)
[ "${#owner}" -ge 32 ] || { echo 'Existing coordinator credentials are invalid.'; exit 1; }
export MOCU_OWNER_TOKEN="$owner" MOCU_URL=http://127.0.0.1:8787

# Replace the bundle atomically. Restart only after installing complete service definitions.
install -m 0644 "$stage/mocu.mjs" /opt/mocu/mocu.mjs.new
mv -f /opt/mocu/mocu.mjs.new /opt/mocu/mocu.mjs
for service in mocu-coordinator mocu-worker; do
  sed "s|ExecStart=/usr/bin/node |ExecStart=$node_bin |" "$stage/$service.service" >"$stage/$service.unit"
  install -m 0644 "$stage/$service.unit" "/etc/systemd/system/$service.service"
done
systemctl daemon-reload
systemctl enable mocu-coordinator
systemctl restart mocu-coordinator
ready=0
for _ in $(seq 1 30); do
  if "$node_bin" /opt/mocu/mocu.mjs device list >"$stage/devices.json" 2>/dev/null; then ready=1; break; fi
  sleep 1
done
[ "$ready" = 1 ] || { echo 'Coordinator did not become ready.'; exit 1; }

if [ ! -s /etc/mocu/worker.env ]; then
  # Account for an interrupted first install where registration succeeded before saving its token.
  worker_id="vps-$("$node_bin" -e 'console.log(require("node:crypto").randomUUID())')"
  "$node_bin" /opt/mocu/mocu.mjs device pair "$worker_id" server >"$stage/worker-registration.json"
  token=$("$node_bin" -p 'JSON.parse(require("fs").readFileSync(process.argv[1])).token' "$stage/worker-registration.json")
  printf 'MOCU_WORKER_TOKEN=%s\n' "$token" >/etc/mocu/worker.env.new
  mv -f /etc/mocu/worker.env.new /etc/mocu/worker.env
fi
chmod 0600 /etc/mocu/worker.env
# Resolve the actual device bound to the saved token, including manual installs.
worker_token=$(sed -n 's/^MOCU_WORKER_TOKEN=//p' /etc/mocu/worker.env)
worker_id=$(MOCU_WORKER_TOKEN="$worker_token" "$node_bin" -e '
  fetch("http://127.0.0.1:8787/v1/workers/me",{headers:{Authorization:"Bearer "+process.env.MOCU_WORKER_TOKEN}}).then(async response=>{
    if(!response.ok)throw Error("Existing worker token is invalid");
    const worker=await response.json();
    if(worker.kind!=="server")throw Error("Existing worker is not a server worker");
    console.log(worker.id);
  }).catch(error=>{console.error(error.message);process.exitCode=1;})')

# Optional explicitly approved models. Passing no models preserves existing configuration.
if [ -s "$stage/models.json" ]; then
  install -d -m 0750 -o root -g mocu-worker /opt/mocu/config
  "$node_bin" - "$stage/models.json" "$stage" <<'NODE'
const fs = require('node:fs');
const models = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const dir = process.argv[3];
if (!Array.isArray(models) || !models.length || models.length > 16) throw Error('Invalid models');
const environment = {MOCU_MODELS:'/opt/mocu/config/models.json'};
const profiles = models.map(({name,base,key}, index) => {
  const keyEnv = 'MOCU_MANAGED_KEY_' + index;
  if (!name || !key || new URL(base).protocol !== 'https:') throw Error('Use named models with an HTTPS provider and API key');
  environment[keyEnv] = key;
  return {name,base,keyEnv};
});
fs.writeFileSync(dir+'/model-profiles.json', JSON.stringify(profiles));
fs.writeFileSync(dir+'/model-environment.json', JSON.stringify(environment));
NODE
  install -m 0640 -o root -g mocu-worker "$stage/model-profiles.json" /opt/mocu/config/models.json
  install -m 0640 -o root -g mocu-worker "$stage/model-environment.json" /opt/mocu/config/environment.json
  install -d -m 0755 /etc/systemd/system/mocu-worker.service.d
  printf '[Service]\nEnvironment=MOCU_SERVICE_CONFIG=/opt/mocu/config/environment.json\n' >/etc/systemd/system/mocu-worker.service.d/managed-models.conf
fi
if [ -s "$stage/extensions.json" ]; then
  install -d -m 0750 -o root -g mocu-worker /opt/mocu/config
  install -m 0640 -o root -g mocu-worker "$stage/extensions.json" /opt/mocu/config/extensions.json
  install -d -m 0755 /etc/systemd/system/mocu-worker.service.d
  printf '[Service]\nEnvironment=MOCU_EXTENSION_PROFILE=/opt/mocu/config/extensions.json\n' >/etc/systemd/system/mocu-worker.service.d/managed-extensions.conf
  systemctl daemon-reload
fi
source "$stage/terminal-linux.sh"
install_terminal
source "$stage/gui-linux.sh"
install_gui
systemctl daemon-reload
systemctl restart mocu-coordinator
systemctl enable mocu-worker
started=$("$node_bin" -e 'console.log(Date.now())')
systemctl restart mocu-worker
ready=0
for _ in $(seq 1 45); do
  "$node_bin" /opt/mocu/mocu.mjs device list >"$stage/devices.json"
  if managed_capabilities_ready "$stage/devices.json" "$worker_id" && "$node_bin" - "$stage/devices.json" "$worker_id" "$stage/client.json" "$started" <<'NODE'
const fs = require('node:fs');
const worker = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')).find(w=>w.id===process.argv[3] && !w.revoked && Number(w.seen)>=Number(process.argv[5]) && w.capabilities.includes('build.data.v1'));
if (!worker) process.exit(1);
const crypto = require('node:crypto');
const path = require('node:path').dirname(process.argv[4]);
const devices = [worker.id];
const capabilities = new Set([...worker.capabilities,'extensions.install.v1']);
if (fs.existsSync(path+'/desktop-worker.json')) {
  const {model} = JSON.parse(fs.readFileSync(path+'/desktop-worker.json','utf8'));
  const id = 'desktop-worker-'+crypto.randomUUID();
  const allowed = ['build.data.v1'];
  if (model) allowed.push('model.'+crypto.createHash('sha256').update(model).digest('hex'));
  devices.push(id);
  allowed.forEach(capability=>capabilities.add(capability));
  fs.writeFileSync(path+'/desktop-grant.json',JSON.stringify({id,role:'worker',kind:'desktop',scope:'personal',capabilities:allowed,devices:[]}));
}
fs.writeFileSync(process.argv[4], JSON.stringify({id:'desktop-'+crypto.randomUUID(),role:'client',kind:'desktop',scope:'personal',capabilities:[...capabilities],devices}));
NODE
  then ready=1; break; fi
  sleep 1
done
[ "$ready" = 1 ] || { echo 'Worker did not become ready. Check its provider configuration and systemd service.'; exit 1; }
if [ -f "$stage/desktop-grant.json" ]; then
  "$node_bin" /opt/mocu/mocu.mjs pairing create "$stage/desktop-grant.json" >"$stage/desktop-pairing.json"
  desktop_code=$("$node_bin" -p 'JSON.parse(require("fs").readFileSync(process.argv[1])).code' "$stage/desktop-pairing.json")
  printf 'MOCU_DESKTOP_PAIRING_CODE=%s\n' "$desktop_code" >&3
fi
"$node_bin" /opt/mocu/mocu.mjs pairing create "$stage/client.json" >"$stage/pairing.json"
code=$("$node_bin" -p 'JSON.parse(require("fs").readFileSync(process.argv[1])).code' "$stage/pairing.json")
printf 'MOCU_PAIRING_CODE=%s\n' "$code" >&3
