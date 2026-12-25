#requires -Version 7.4
# 5-minute SYSTEM task on jimbrownhome. Checks /healthz on the VPS through a restricted SSH key (port 8792 stays loopback),
# appends every result to health.csv for uptime, and alerts after 3 consecutive failures and again on recovery.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'WebBookmarksVps.Common.ps1')

$csv = Join-Path $Root 'logs\health.csv'
if (-not (Test-Path -LiteralPath $csv)) { Set-Content -LiteralPath $csv -Value 'utc,ok,ms,detail' }
$out = Join-Path $Root 'logs\health.last'
$clock = [Diagnostics.Stopwatch]::StartNew()
$run = Invoke-VpsSsh 'health_ed25519' $out
$clock.Stop()
$body = if (Test-Path -LiteralPath $out) { (Get-Content -LiteralPath $out -Raw) } else { '' }
$ok = $run.ExitCode -eq 0 -and $body -match '"status"\s*:\s*"healthy"'
$detail = if ($ok) { '' } else { ("exit $($run.ExitCode) $($run.Error) $body" -replace '[,\r\n]+', ' ').Trim() }
Add-Content -LiteralPath $csv -Value ('{0},{1},{2},{3}' -f [DateTime]::UtcNow.ToString('o'), [int]$ok, $clock.ElapsedMilliseconds, $detail)

$state = Get-VpsState 'health'
if ($ok) {
    if ($state.alerted) { Send-VpsAlert 'Web Bookmarks VPS recovered' "Healthy again after $($state.failures) failed checks." }
    $state.failures = 0
    $state.alerted = $false
} else {
    $state.failures = [int]$state.failures + 1
    if ($state.failures -ge 3 -and -not $state.alerted) {
        Send-VpsAlert 'Web Bookmarks VPS is down' "$($state.failures) failed health checks in a row. Last: $detail"
        $state.alerted = $true
    }
}
Save-VpsState 'health' $state
if (-not $ok) { exit 1 }
