#requires -Version 7.4
# Hourly SYSTEM task on jimbrownhome. Pulls a checked VACUUM INTO snapshot from the VPS when there is no good copy
# since the most recent 04:00 Pacific (so missed nights catch up), verifies it, keeps 7 days, and alerts when stale.
[CmdletBinding()]
param([switch]$Force)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'WebBookmarksVps.Common.ps1')

$retentionDays = 7
$staleHours = 26
$backups = Join-Path $Root 'backups'
$state = Get-VpsState 'backup'
$now = [DateTimeOffset]::Now
$pacificNow = [TimeZoneInfo]::ConvertTime($now, $Pacific)
$fourAm = $pacificNow.Date.AddHours(4)
$target = [DateTimeOffset]::new($fourAm, $Pacific.GetUtcOffset($fourAm))
if ($pacificNow -lt $target) { $fourAm = $fourAm.AddDays(-1); $target = [DateTimeOffset]::new($fourAm, $Pacific.GetUtcOffset($fourAm)) }
$lastGood = if ($state.lastGoodUtc) { [DateTimeOffset]::Parse($state.lastGoodUtc) } else { $null }

$failure = $null
if ($Force -or -not $lastGood -or $lastGood -lt $target) {
    $stamp = $now.UtcDateTime.ToString('yyyyMMdd-HHmmss') + 'Z'
    $partial = Join-Path $backups "web-bookmarks-$stamp.db.partial"
    $final = Join-Path $backups "web-bookmarks-$stamp.db"
    try {
        $run = Invoke-VpsSsh 'backup_ed25519' $partial
        if ($run.ExitCode -ne 0) { throw "ssh exit $($run.ExitCode): $($run.Error)" }
        $size = (Get-Item -LiteralPath $partial).Length
        if ($size -lt 4096) { throw "snapshot too small ($size bytes)" }
        $check = & $Node (Join-Path $PSScriptRoot 'check-sqlite.mjs') $partial 2>&1 | Where-Object { $_ -notmatch 'ExperimentalWarning|--trace-warnings' }
        if ($LASTEXITCODE -ne 0) { throw "check failed: $check" }
        $result = ($check | Select-Object -Last 1) | ConvertFrom-Json
        $hash = (Get-FileHash -LiteralPath $partial -Algorithm SHA256).Hash.ToLowerInvariant()
        Move-Item -LiteralPath $partial -Destination $final
        $state.lastGoodUtc = $now.UtcDateTime.ToString('o')
        $state.lastGoodFile = (Split-Path $final -Leaf)
        $state.lastGoodRows = $result.rows
        $state.lastGoodIdHighWater = $result.idHighWater
        $state.lastGoodSha256 = $hash
        $state.lastFailure = $null
        $state.staleAlertUtc = $null
        Save-VpsState 'backup' $state
        Write-VpsLog 'backup' "ok $(Split-Path $final -Leaf) rows=$($result.rows) idHighWater=$($result.idHighWater) bytes=$size sha256=$hash"
    } catch {
        $failure = $_.Exception.Message
        Remove-Item -LiteralPath $partial -Force -ErrorAction SilentlyContinue
        $state.lastFailure = "$($now.ToString('o')) $failure"
        Save-VpsState 'backup' $state
        Write-VpsLog 'backup' "FAILED $failure"
    }
}

# Retention: drop copies older than 7 days, always keeping the newest good copy.
$copies = @(Get-ChildItem -LiteralPath $backups -Filter 'web-bookmarks-*.db' -File | Sort-Object Name -Descending)
foreach ($old in ($copies | Select-Object -Skip 1 | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-$retentionDays) })) {
    Remove-Item -LiteralPath $old.FullName -Force
    Write-VpsLog 'backup' "retention removed $($old.Name)"
}
Get-ChildItem -LiteralPath $backups -Filter '*.partial' -File | Where-Object LastWriteTime -lt (Get-Date).AddHours(-2) | Remove-Item -Force

$state = Get-VpsState 'backup'
$lastGood = if ($state.lastGoodUtc) { [DateTimeOffset]::Parse($state.lastGoodUtc) } else { $null }
$ageHours = if ($lastGood) { ($now - $lastGood).TotalHours } else { [double]::PositiveInfinity }
if ($ageHours -gt $staleHours) {
    $lastAlert = if ($state.staleAlertUtc) { [DateTimeOffset]::Parse($state.staleAlertUtc) } else { $null }
    if (-not $lastAlert -or ($now - $lastAlert).TotalHours -ge 6) {
        $age = if ($lastGood) { '{0:N0} hours old' -f $ageHours } else { 'missing' }
        Send-VpsAlert 'Web Bookmarks VPS backup is stale' "Last good copy is $age. Last error: $($state.lastFailure)"
        $state.staleAlertUtc = $now.UtcDateTime.ToString('o')
        Save-VpsState 'backup' $state
    }
}
if ($failure) { exit 1 }
