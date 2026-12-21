# Requires Administrator, Node 22, and a user-provided WinSW 2.x binary.
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$WinSW,
    [string]$InstallRoot = "$env:ProgramData\MocuServer"
)
$ErrorActionPreference = 'Stop'
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Open PowerShell as Administrator.'
}
$node = (Get-Command node -CommandType Application).Source
$bundle = (Resolve-Path (Join-Path $PSScriptRoot '../dist/mocu.mjs')).Path
$wrapper = (Resolve-Path -LiteralPath $WinSW).Path
if (Get-Service MocuCoordinator,MocuWorker -ErrorAction SilentlyContinue) { throw 'Existing Mocu services require an explicit upgrade procedure.' }
if (Test-Path -LiteralPath $InstallRoot) { throw 'Use an unused installation directory.' }
New-Item -ItemType Directory -Path $InstallRoot | Out-Null
function Protect-Directory([string]$Path,[string]$AccountSid,[string]$Access) {
    & icacls.exe $Path /inheritance:r /grant:r '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' "${AccountSid}:(OI)(CI)$Access" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not restrict directory permissions.' }
}
$coordinatorDir = Join-Path $InstallRoot 'coordinator'
$workerDir = Join-Path $InstallRoot 'worker'
foreach ($name in @('MocuCoordinator','MocuWorker')) {
    $directory = if ($name -eq 'MocuCoordinator') { $coordinatorDir } else { $workerDir }
    $sid = if ($name -eq 'MocuCoordinator') { '*S-1-5-19' } else { '*S-1-5-20' }
    New-Item -ItemType Directory -Path $directory | Out-Null
    Protect-Directory $directory $sid 'RX'
    $logs = Join-Path $directory 'logs'
    New-Item -ItemType Directory -Path $logs | Out-Null
    Protect-Directory $logs $sid 'M'
    if ($name -eq 'MocuCoordinator') {
        $data = Join-Path $directory 'data'
        New-Item -ItemType Directory -Path $data | Out-Null
        Protect-Directory $data $sid 'M'
    }
    Copy-Item -LiteralPath $bundle -Destination (Join-Path $directory 'mocu.mjs')
    Copy-Item -LiteralPath $wrapper -Destination (Join-Path $directory "$name.exe")
    $xml = (Get-Content -LiteralPath (Join-Path $PSScriptRoot "$name.xml") -Raw).Replace('NODE_EXE',[Security.SecurityElement]::Escape($node))
    Set-Content -LiteralPath (Join-Path $directory "$name.xml") -Value $xml -Encoding UTF8
}
$owner = (& $node $bundle server token | Out-String).Trim()
if ($LASTEXITCODE -ne 0 -or $owner.Length -lt 32) { throw 'Could not create owner token.' }
@{MOCU_OWNER_TOKEN=$owner; MOCU_SERVER_DATA=(Join-Path $coordinatorDir 'data')} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $coordinatorDir 'service.json') -Encoding UTF8
& (Join-Path $coordinatorDir 'MocuCoordinator.exe') install
if ($LASTEXITCODE -ne 0) { throw 'Coordinator service installation failed.' }
& (Join-Path $coordinatorDir 'MocuCoordinator.exe') start
if ($LASTEXITCODE -ne 0) { throw 'Coordinator service start failed.' }
$ready=$false
for ($i=0; $i -lt 30; $i++) {
    try { if ((Invoke-RestMethod 'http://127.0.0.1:8787/health' -TimeoutSec 2).status -eq 'ok') { $ready=$true;break } } catch {}
    Start-Sleep -Seconds 1
}
if (-not $ready) { throw 'Coordinator health check failed.' }
$previousOwner=$env:MOCU_OWNER_TOKEN
$previousUrl=$env:MOCU_URL
$previousConfig=$env:MOCU_SERVICE_CONFIG
try {
    $env:MOCU_OWNER_TOKEN=$owner
    $env:MOCU_URL='http://127.0.0.1:8787'
    $env:MOCU_SERVICE_CONFIG=$null
    $registration=(& $node $bundle device pair windows-worker server | Out-String | ConvertFrom-Json)
    if ($LASTEXITCODE -ne 0 -or -not $registration.token) { throw 'Worker pairing failed.' }
} finally {
    $env:MOCU_OWNER_TOKEN=$previousOwner
    $env:MOCU_URL=$previousUrl
    $env:MOCU_SERVICE_CONFIG=$previousConfig
}
@{MOCU_WORKER_TOKEN=$registration.token; MOCU_URL='http://127.0.0.1:8787'} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $workerDir 'service.json') -Encoding UTF8
& (Join-Path $workerDir 'MocuWorker.exe') install
if ($LASTEXITCODE -ne 0) { throw 'Worker service installation failed.' }
& (Join-Path $workerDir 'MocuWorker.exe') start
if ($LASTEXITCODE -ne 0) { throw 'Worker service start failed.' }
Get-Service MocuCoordinator,MocuWorker
Write-Output "Owner credential stored in the restricted coordinator service.json file."
