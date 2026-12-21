#!/usr/bin/env bash
# Issue fresh scoped pairing tickets for an existing managed installation.
set -euo pipefail
umask 077
stage=${1:?Missing staging directory}
[ "$(id -u)" = 0 ] || { echo 'Server pairing repair requires sudo access.' >&2; exit 1; }
[ -r /etc/mocu/coordinator.env ] && [ -r /etc/mocu/worker.env ] || {
  echo 'The installed Mocu service credentials could not be found.' >&2; exit 1;
}
node_bin=''
for candidate in /usr/bin/node /usr/local/bin/node /opt/mocu/node/bin/node; do
  if [ -x "$candidate" ] && "$candidate" -e 'if(typeof fetch!=="function")process.exit(1)' >/dev/null 2>&1; then node_bin=$candidate; break; fi
done
[ -n "$node_bin" ] || { echo 'The installed Node runtime could not be found.' >&2; exit 1; }
"$node_bin" - "$stage/recovery.json" <<'NODE'
const fs = require('node:fs');
const crypto = require('node:crypto');
function setting(file, name) {
  const line = fs.readFileSync(file, 'utf8').split(/\r?\n/).find(line => line.startsWith(name+'='));
  if (!line) throw Error('Missing installed '+name+' setting');
  return line.slice(name.length+1);
}
async function main() {
  const options = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  const owner = setting('/etc/mocu/coordinator.env','MOCU_OWNER_TOKEN');
  const workerToken = setting('/etc/mocu/worker.env','MOCU_WORKER_TOKEN');
  async function call(token, method, path, body) {
    const response = await fetch('http://127.0.0.1:8787'+path, {
      method, headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(10000),
    });
    if (!response.ok) throw Error('Coordinator '+path+' returned HTTP '+response.status);
    return response.json();
  }
  const worker = await call(workerToken,'GET','/v1/workers/me');
  const devices = await call(owner,'GET','/v1/devices');
  const server = devices.find(item=>item.id===worker.id && item.kind==='server' && !item.revoked);
  if (!server?.capabilities.includes('build.data.v1')) throw Error('The installed server worker has not reported its capabilities.');
  const allowedDevices = [server.id];
  const capabilities = new Set([...server.capabilities,'extensions.install.v1']);
  if (options.desktopWorker) {
    const previous = devices.find(item=>item.id===options.existingDesktopId && item.kind==='desktop' && !item.revoked);
    if (previous) {
      allowedDevices.push(previous.id);
      previous.capabilities.forEach(capability=>capabilities.add(capability));
      capabilities.add('build.data.v1');
      if(options.desktopModel) capabilities.add('model.'+crypto.createHash('sha256').update(options.desktopModel).digest('hex'));
    } else {
      const id = 'desktop-worker-'+crypto.randomUUID();
      const allowed = ['build.data.v1'];
      if(options.desktopModel) allowed.push('model.'+crypto.createHash('sha256').update(options.desktopModel).digest('hex'));
      const ticket = await call(owner,'POST','/v1/pairings',{id,role:'worker',kind:'desktop',scope:'personal',capabilities:allowed,devices:[]});
      console.log('MOCU_DESKTOP_PAIRING_CODE='+ticket.code);
      allowedDevices.push(id);
      allowed.forEach(capability=>capabilities.add(capability));
    }
  }
  const ticket = await call(owner,'POST','/v1/pairings',{id:'desktop-'+crypto.randomUUID(),role:'client',kind:'desktop',scope:'personal',capabilities:[...capabilities],devices:allowedDevices});
  console.log('MOCU_PAIRING_CODE='+ticket.code);
}
main().catch(error=>{console.error('Pairing repair failed: '+error.message);process.exitCode=1;});
NODE
