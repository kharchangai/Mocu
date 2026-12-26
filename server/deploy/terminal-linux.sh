# Sourced by the managed Linux install and update scripts after node_bin is resolved.
# Only the worker group may connect. Commands run as a separate unprivileged user.
install_terminal() {
  if ! id mocu-terminal >/dev/null 2>&1; then
    useradd --system --user-group --no-create-home --shell /usr/sbin/nologin mocu-terminal
  fi
  install -d -m 0700 -o mocu-terminal -g mocu-terminal /var/lib/mocu-terminal
  if ! getent group mocu-shares >/dev/null; then groupadd --system mocu-shares; fi
  install -d -m 2770 -o mocu-coordinator -g mocu-shares /var/lib/mocu-shares
  for service in mocu-coordinator mocu-worker; do
    install -d -m 0755 /etc/systemd/system/$service.service.d
    printf '[Service]\nSupplementaryGroups=mocu-shares\nReadWritePaths=/var/lib/mocu-shares\nEnvironment=MOCU_SHARE_ROOT=/var/lib/mocu-shares\nUMask=0007\n' > /etc/systemd/system/$service.service.d/live-shares.conf
  done
  cat > /etc/systemd/system/mocu-terminal.socket <<'UNIT'
[Unit]
Description=Mocu isolated terminal socket

[Socket]
ListenStream=/run/mocu-terminal.sock
SocketUser=root
SocketGroup=mocu-worker
SocketMode=0660
Accept=yes
MaxConnections=8
RemoveOnStop=yes

[Install]
WantedBy=sockets.target
UNIT
  cat > /etc/systemd/system/mocu-terminal@.service <<UNIT
[Unit]
Description=Mocu isolated terminal command

[Service]
Type=simple
User=mocu-terminal
Group=mocu-terminal
SupplementaryGroups=mocu-shares
WorkingDirectory=/var/lib/mocu-terminal
Environment=HOME=/var/lib/mocu-terminal
Environment=PATH=$(dirname "$node_bin"):/usr/local/bin:/usr/bin:/bin
ExecStart=$node_bin /opt/mocu/mocu.mjs terminal serve
StandardInput=socket
StandardOutput=socket
StandardError=journal
RuntimeMaxSec=45
TimeoutStopSec=3
KillMode=control-group
UMask=0007
NoNewPrivileges=true
PrivateTmp=true
PrivateDevices=true
PrivateNetwork=true
ProtectSystem=strict
ProtectHome=true
ProtectProc=invisible
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictSUIDSGID=true
RestrictNamespaces=true
ReadWritePaths=/var/lib/mocu-terminal /var/lib/mocu-shares
InaccessiblePaths=-/etc/mocu -/opt/mocu/config -/var/lib/mocu-server -/var/lib/mocu-worker
MemoryMax=512M
TasksMax=32
UNIT
  systemctl daemon-reload
  systemctl enable --now mocu-terminal.socket
  runuser -u mocu-worker -- env -i PATH=/usr/bin:/bin "$node_bin" /opt/mocu/mocu.mjs terminal probe
}

# Verify the worker has advertised the managed host tools before granting the client access.
managed_capabilities_ready() {
  "$node_bin" - "$1" "$2" "$gui_grants" <<'NODE'
const fs=require('node:fs'),crypto=require('node:crypto');
const worker=JSON.parse(fs.readFileSync(process.argv[2],'utf8')).find(item=>item.id===process.argv[3]&&!item.revoked);
const capabilities=[['tool','server_info','inspect'],['tool','terminal_executor','terminal_executor']].map(tool=>'tool.'+crypto.createHash('sha256').update(JSON.stringify(tool)).digest('hex'));
capabilities.push(...JSON.parse(process.argv[4]).required);
process.exit(worker&&capabilities.every(capability=>worker.capabilities.includes(capability))?0:1);
NODE
}
