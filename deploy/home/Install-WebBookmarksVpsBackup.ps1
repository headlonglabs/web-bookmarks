#requires -Version 7.4
# One-time setup on jimbrownhome, run as an administrator. Creates the SYSTEM-only folder, two restricted SSH keys,
# the pinned VPS host key and the two SYSTEM tasks. Prints the public keys for `bootstrap.sh backup-access` on the VPS.
# Safe to re-run: keeps existing keys, state and backups.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Source,
    [Parameter(Mandatory)][string]$HostKeyLine,
    [string]$Pwsh = 'C:\ProgramData\SolutionDeploy\runtime\powershell\7\pwsh.exe'
)
$ErrorActionPreference = 'Stop'
$root = 'C:\ProgramData\HeadlongLabs\WebBookmarksVps'
if ($HostKeyLine -notmatch '^headlonglabs-vps\.tail8ad282\.ts\.net ssh-ed25519 \S+$') { throw 'HostKeyLine must be the pinned ed25519 known_hosts line for headlonglabs-vps.tail8ad282.ts.net.' }
if (-not (Test-Path -LiteralPath $Pwsh)) { throw "PowerShell 7 not found at $Pwsh" }

New-Item -ItemType Directory -Force -Path $root | Out-Null
# SYSTEM and Administrators only, set once on the root; everything below inherits it.
& icacls.exe $root /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' /Q | Out-Null
if ($LASTEXITCODE) { throw 'Setting folder permissions failed.' }
foreach ($dir in "$root\bin", "$root\keys", "$root\logs", "$root\backups") { New-Item -ItemType Directory -Force -Path $dir | Out-Null }

foreach ($file in 'WebBookmarksVps.Common.ps1', 'Invoke-WebBookmarksVpsBackup.ps1', 'Test-WebBookmarksVpsHealth.ps1', 'Enable-WebBookmarksVpsAlerts.ps1', 'check-sqlite.mjs') {
    Copy-Item -LiteralPath (Join-Path $Source $file) -Destination "$root\bin\$file" -Force
}
Set-Content -LiteralPath "$root\known_hosts" -Value $HostKeyLine

foreach ($key in 'backup_ed25519', 'health_ed25519') {
    $path = "$root\keys\$key"
    if (-not (Test-Path -LiteralPath $path)) {
        # Start-Process passes the raw string, so -N "" is a truly empty passphrase (PowerShell would pass literal quotes).
        $gen = Start-Process -FilePath 'ssh-keygen.exe' -ArgumentList "-q -t ed25519 -N `"`" -C jimbrownhome-wb-$($key -replace '_ed25519$','') -f `"$path`"" -NoNewWindow -Wait -PassThru
        if ($gen.ExitCode) { throw "ssh-keygen failed for $key" }
        # ssh-keygen writes an owner-only ACL; give ownership to Administrators and return to the inherited SYSTEM/Administrators ACL.
        foreach ($file in $path, "$path.pub") {
            & takeown.exe /F $file /A | Out-Null
            & icacls.exe $file /reset /Q | Out-Null
            if ($LASTEXITCODE) { throw "Setting permissions on $file failed." }
        }
    }
}

$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$start = (Get-Date).Date.AddMinutes(2)
$tasks = @(
    @{ Name = 'WebBookmarksVps-Backup'; Script = 'Invoke-WebBookmarksVpsBackup.ps1'; Every = (New-TimeSpan -Hours 1); Limit = (New-TimeSpan -Minutes 15)
       Description = 'Pulls a checked SQLite snapshot from the Web Bookmarks VPS after 04:00 Pacific (hourly catch-up), keeps 7 days, alerts when older than 26 hours.' },
    @{ Name = 'WebBookmarksVps-Health'; Script = 'Test-WebBookmarksVpsHealth.ps1'; Every = (New-TimeSpan -Minutes 5); Limit = (New-TimeSpan -Minutes 2)
       Description = 'Checks Web Bookmarks VPS /healthz over a restricted SSH key, logs uptime, alerts after 3 failures.' }
)
foreach ($t in $tasks) {
    $action = New-ScheduledTaskAction -Execute $Pwsh -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$root\bin\$($t.Script)`"" -WorkingDirectory "$root\bin"
    $trigger = New-ScheduledTaskTrigger -Once -At $start -RepetitionInterval $t.Every
    $settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit $t.Limit -StartWhenAvailable -DontStopIfGoingOnBatteries -AllowStartIfOnBatteries
    Register-ScheduledTask -TaskPath '\HeadlongLabs\' -TaskName $t.Name -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description $t.Description -Force | Out-Null
}

[pscustomobject]@{
    backupPublicKey = (Get-Content -LiteralPath "$root\keys\backup_ed25519.pub" -Raw).Trim()
    healthPublicKey = (Get-Content -LiteralPath "$root\keys\health_ed25519.pub" -Raw).Trim()
    tasks = ($tasks | ForEach-Object { "\HeadlongLabs\$($_.Name)" }) -join ', '
} | ConvertTo-Json
