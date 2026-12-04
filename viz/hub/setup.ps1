# Ackerworks Viz home hub setup (Windows, PowerShell). Needs Docker Desktop.
# Run from this folder:  powershell -ExecutionPolicy Bypass -File .\setup.ps1
# Safe to re-run: it reuses the existing tunnel and Spotify link.
$ErrorActionPreference = 'Stop'
Set-Location -Path $PSScriptRoot

$PublicHost = if ($env:HUB_HOSTNAME) { $env:HUB_HOSTNAME } else { 'hub.ackerworks.com' }
$TunnelName = if ($env:HUB_TUNNEL_NAME) { $env:HUB_TUNNEL_NAME } else { 'ackerworks-viz-hub' }

try { docker compose version | Out-Null } catch {
  Write-Host "Docker Desktop is required: https://www.docker.com/products/docker-desktop/"
  exit 1
}

New-Item -ItemType Directory -Force -Path cloudflared | Out-Null
$CfDir = (Resolve-Path cloudflared).Path
function cf { docker run --rm --user root -e HOME=/root -v "${CfDir}:/root/.cloudflared" cloudflare/cloudflared:latest @args }

if (-not (Test-Path cloudflared\cert.pem)) {
  Write-Host "== Step 1/4: connect this computer to your Cloudflare account"
  Write-Host "   A link appears below. Open it, choose ackerworks.com, and press Authorize."
  cf tunnel login
}

$Cred = Get-ChildItem cloudflared\*.json -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $Cred) {
  Write-Host "== Step 2/4: creating the private tunnel '$TunnelName'"
  cf tunnel create $TunnelName
  $Cred = Get-ChildItem cloudflared\*.json | Select-Object -First 1
}
$TunnelId = $Cred.BaseName
cf tunnel route dns --overwrite-dns $TunnelId $PublicHost

@"
tunnel: $TunnelId
credentials-file: /etc/cloudflared/$TunnelId.json
ingress:
  - hostname: $PublicHost
    service: http://hub:8080
  - service: http_status:404
"@ | Set-Content -Encoding ascii cloudflared\config.yml

Write-Host "== Step 3/4: building and starting the hub (first build takes a few minutes)"
docker compose up -d --build

Write-Host "== Step 4/4: linking your Spotify account"
for ($i = 0; $i -lt 90; $i++) {
  $code = docker compose exec -T hub wget -qO- http://127.0.0.1:3678/auth/code 2>$null
  if ($code) {
    $j = $code | ConvertFrom-Json
    Write-Host ""
    Write-Host "   Open this link on any device and approve 'Ackerworks Viz':"
    Write-Host "   $($j.url)"
    Write-Host "   (or go to spotify.com/pair and enter: $($j.code))"
    Write-Host "   You can also do this later from viz.ackerworks.com > Library."
    break
  }
  $status = docker compose exec -T hub wget -qO- http://127.0.0.1:3678/status 2>$null
  if ($status) { Write-Host "   Spotify is already linked."; break }
  Start-Sleep -Seconds 2
}

Write-Host ""
Write-Host "Done. The hub restarts by itself with Docker. Open https://viz.ackerworks.com on your phone."
