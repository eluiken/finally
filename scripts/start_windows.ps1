# FinAlly - start the application container (Windows / PowerShell).
#
# Usage:
#   .\scripts\start_windows.ps1              # start (build image if missing)
#   .\scripts\start_windows.ps1 -Build       # force-rebuild the image
#   .\scripts\start_windows.ps1 -NoOpen      # don't open browser
#
# Idempotent: safe to run repeatedly. The persistent SQLite volume
# (`finally-data`) is preserved across restarts.

[CmdletBinding()]
param(
    [switch]$Build,
    [switch]$NoOpen
)

$ErrorActionPreference = 'Stop'

$ImageName     = 'finally:latest'
$ContainerName = 'finally'
$VolumeName    = 'finally-data'
$HostPort      = if ($env:HOST_PORT) { $env:HOST_PORT } else { '8000' }

$ScriptDir   = Split-Path -Parent $MyInvocation.MyCommand.Definition
$ProjectRoot = (Resolve-Path (Join-Path $ScriptDir '..')).Path

function Require-Docker {
    if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
        Write-Error 'docker not found in PATH. Install Docker Desktop and retry.'
        exit 1
    }
    & docker info *> $null
    if ($LASTEXITCODE -ne 0) {
        Write-Error 'Docker daemon is not running. Start Docker Desktop and retry.'
        exit 1
    }
}

Require-Docker

$EnvFile = Join-Path $ProjectRoot '.env'
if (-not (Test-Path $EnvFile)) {
    $Example = Join-Path $ProjectRoot '.env.example'
    if (Test-Path $Example) {
        Write-Host 'No .env found - copying .env.example to .env (edit it to add your API keys).'
        Copy-Item $Example $EnvFile
    } else {
        Write-Error "No .env or .env.example found in $ProjectRoot"
        exit 1
    }
}

# Build image if missing or -Build was passed.
$imageExists = $false
& docker image inspect $ImageName *> $null
if ($LASTEXITCODE -eq 0) { $imageExists = $true }

if ($Build -or -not $imageExists) {
    Write-Host ">> Building image $ImageName ..."
    & docker build -t $ImageName $ProjectRoot
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

# Ensure named volume exists.
& docker volume inspect $VolumeName *> $null
if ($LASTEXITCODE -ne 0) {
    & docker volume create $VolumeName *> $null
}

# Remove any existing container with the same name. Volume is preserved.
$existing = & docker ps -a --format '{{.Names}}'
if ($existing -split "`n" | Where-Object { $_ -eq $ContainerName }) {
    Write-Host ">> Removing existing container $ContainerName ..."
    & docker rm -f $ContainerName *> $null
}

Write-Host ">> Starting container $ContainerName on port $HostPort ..."
& docker run -d `
    --name $ContainerName `
    --env-file $EnvFile `
    -p "${HostPort}:8000" `
    -v "${VolumeName}:/app/db" `
    --restart unless-stopped `
    $ImageName *> $null
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$Url = "http://localhost:$HostPort"
Write-Host ''
Write-Host 'FinAlly is starting up.'
Write-Host "  URL:        $Url"
Write-Host "  Logs:       docker logs -f $ContainerName"
Write-Host '  Stop:       .\scripts\stop_windows.ps1'
Write-Host ''

if (-not $NoOpen) {
    for ($i = 0; $i -lt 10; $i++) {
        try {
            $r = Invoke-WebRequest -Uri "$Url/api/health" -UseBasicParsing -TimeoutSec 2
            if ($r.StatusCode -eq 200) { break }
        } catch { Start-Sleep -Seconds 1 }
    }
    Start-Process $Url | Out-Null
}
