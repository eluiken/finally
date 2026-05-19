# FinAlly - stop the application container (Windows / PowerShell).
#
# Stops and removes the `finally` container. The `finally-data` volume
# (and therefore the SQLite database) is preserved.
#
# Usage:
#   .\scripts\stop_windows.ps1

[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$ContainerName = 'finally'

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Write-Error 'docker not found in PATH.'
    exit 1
}

$existing = & docker ps -a --format '{{.Names}}'
if ($existing -split "`n" | Where-Object { $_ -eq $ContainerName }) {
    Write-Host ">> Stopping container $ContainerName ..."
    & docker stop $ContainerName *> $null
    Write-Host ">> Removing container $ContainerName ..."
    & docker rm $ContainerName *> $null
    Write-Host 'Stopped. Data volume preserved (volume: finally-data).'
} else {
    Write-Host "No container named '$ContainerName' is running."
}
