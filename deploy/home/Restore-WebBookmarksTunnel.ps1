# Rebuild helper: reconnects the existing web-bookmarks-vps tunnel on a freshly rebuilt VPS. No new tunnel, no DNS change.
# Run in PowerShell 7 outside VS Code (DPAPI token):
#   pwsh -File <this file>
# Fetches the tunnel token from Cloudflare, turns it into a credentials file, copies it to the VPS, runs
# `bootstrap.sh cloudflared`, and deletes every copy. Never prints the token or secret.
[CmdletBinding()]
param([string]$Vps = 'ubuntu@headlonglabs-vps.tail8ad282.ts.net')
$ErrorActionPreference = 'Stop'
$account = '/accounts/ec74856ed4fe9f15833c5419011f2507'
$tunnelId = '5dc13c13-0a1b-437c-aef2-69ba348e81b2'
$hostName = 'web-bookmarks-test.headlonglabs.com'
$token = Import-Clixml (Join-Path $env:LOCALAPPDATA 'HeadlongLabs\SolutionDeploy\cloudflare-token.dpapi.xml')
function Api([string]$Method, [string]$Path) {
    try { $v = Invoke-RestMethod -Uri ('https://api.cloudflare.com/client/v4' + $Path) -Authentication Bearer -Token $token -Method $Method -TimeoutSec 30 }
    catch { throw "Cloudflare $Method $Path failed ($($_.Exception.Response.StatusCode))." }
    if (-not $v.success) { throw "Cloudflare $Method $Path refused." }
    $v.result
}
$team = ((Api Get "$account/access/organizations").auth_domain -split '\.')[0]
$app = @(Api Get "$account/access/apps?per_page=100" | Where-Object domain -eq $hostName)
if ($app.Count -ne 1) { throw 'Expected exactly one Access app for the test hostname.' }
$tunnelToken = Api Get "$account/cfd_tunnel/$tunnelId/token"
$decoded = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($tunnelToken)) | ConvertFrom-Json
if ($decoded.t -ne $tunnelId) { throw 'Tunnel token does not match the expected tunnel.' }
$creds = Join-Path ([IO.Path]::GetTempPath()) "cf-$([guid]::NewGuid()).json"
try {
    @{ AccountTag = $decoded.a; TunnelSecret = $decoded.s; TunnelID = $decoded.t } | ConvertTo-Json -Compress | Set-Content -LiteralPath $creds -NoNewline
    & scp -q -o BatchMode=yes $creds "${Vps}:cf-creds.json"
    if ($LASTEXITCODE) { throw 'Copying tunnel credentials to the VPS failed.' }
} finally { Remove-Item -LiteralPath $creds -Force -ErrorAction SilentlyContinue; $decoded = $null; $tunnelToken = $null }
& ssh -o BatchMode=yes $Vps "sudo ~/wb-linux/bootstrap.sh cloudflared $tunnelId ~/cf-creds.json $hostName $team $($app[0].aud); rc=`$?; rm -f ~/cf-creds.json; exit `$rc"
if ($LASTEXITCODE) { throw 'cloudflared setup on the VPS failed; the remote credentials copy was removed.' }
for ($i = 0; $i -lt 20; $i++) {
    $state = Api Get "$account/cfd_tunnel/$tunnelId"
    if (@($state.connections).Count) { Write-Host "Tunnel reconnected: $(@($state.connections).Count) connection(s). Tell Copilot it finished."; return }
    Start-Sleep -Seconds 3
}
throw 'Tunnel has no connections yet; check `journalctl -u cloudflared` on the VPS.'
