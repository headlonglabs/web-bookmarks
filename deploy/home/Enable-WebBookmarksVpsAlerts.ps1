#requires -Version 7.4
# Runs once as SYSTEM (started by Set-WebBookmarksVpsAlertCredential.ps1). Encrypts the pending Pushover keys for SYSTEM,
# deletes the plaintext copy, and sends a test alert.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'WebBookmarksVps.Common.ps1')
$pending = Join-Path $Root 'alert.pending.json'
try {
    $p = Get-Content -LiteralPath $pending -Raw | ConvertFrom-Json
    [pscustomobject]@{
        user = ConvertTo-SecureString $p.user -AsPlainText -Force
        token = ConvertTo-SecureString $p.token -AsPlainText -Force
    } | Export-Clixml -LiteralPath (Join-Path $Root 'alert.credential.xml')
} finally {
    Remove-Item -LiteralPath $pending -Force -ErrorAction SilentlyContinue
}
Send-VpsAlert 'Web Bookmarks VPS alerts ready' 'Test message: backup and health alerts for the VPS are configured.'
