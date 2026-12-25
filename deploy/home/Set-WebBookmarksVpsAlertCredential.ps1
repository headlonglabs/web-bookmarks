#requires -Version 7.4
# Run once from your own PowerShell 7 on the laptop (outside VS Code). Encrypts your existing Copilot Pushover keys
# for SYSTEM on jimbrownhome so the Web Bookmarks VPS tasks can alert. Keys never appear on screen or in arguments;
# the temporary copy lives only inside the SYSTEM/Administrators-only folder and a SYSTEM task deletes it.
[CmdletBinding()]
param([string]$Remote = 'jimbrownhome')
$ErrorActionPreference = 'Stop'
$plain = { param($v) if ($v -is [securestring]) { ConvertFrom-SecureString $v -AsPlainText } else { [string]$v } }
try {
    $keys = Import-Clixml (Join-Path $env:LOCALAPPDATA 'Copilot\pushover.credential.xml')
    $names = @($keys.PSObject.Properties.Name)
    $userName = @('user', 'UserKey', 'userKey') | Where-Object { $_ -in $names } | Select-Object -First 1
    $tokenName = @('token', 'AppToken', 'appToken', 'apiToken') | Where-Object { $_ -in $names } | Select-Object -First 1
    if (-not $userName -or -not $tokenName) { throw "Unrecognized Pushover credential fields: $($names -join ', ')" }
    $user = & $plain $keys.$userName
    $token = & $plain $keys.$tokenName
} catch {
    Write-Host "Saved Pushover credential not usable here ($($_.Exception.Message)). Enter the keys instead (input hidden)."
    $user = ConvertFrom-SecureString (Read-Host 'Pushover user key' -AsSecureString) -AsPlainText
    $token = ConvertFrom-SecureString (Read-Host 'Pushover application token' -AsSecureString) -AsPlainText
}
$temp = Join-Path ([IO.Path]::GetTempPath()) "wbvps-$([guid]::NewGuid()).json"
try {
    @{ user = $user; token = $token } | ConvertTo-Json -Compress | Set-Content -LiteralPath $temp -NoNewline
    $user = $null; $token = $null
    & scp.exe -q -o BatchMode=yes $temp "${Remote}:C:/ProgramData/HeadlongLabs/WebBookmarksVps/alert.pending.json"
    if ($LASTEXITCODE) { throw 'Copy to jimbrownhome failed.' }
} finally { Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue }

$remoteScript = @'
$root='C:\ProgramData\HeadlongLabs\WebBookmarksVps'
$action=New-ScheduledTaskAction -Execute 'C:\ProgramData\SolutionDeploy\runtime\powershell\7\pwsh.exe' -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$root\bin\Enable-WebBookmarksVpsAlerts.ps1`""
$principal=New-ScheduledTaskPrincipal -UserId SYSTEM -LogonType ServiceAccount -RunLevel Highest
Register-ScheduledTask -TaskPath '\HeadlongLabs\' -TaskName 'WebBookmarksVps-AlertSetup' -Action $action -Principal $principal -Force|Out-Null
Start-ScheduledTask -TaskPath '\HeadlongLabs\' -TaskName 'WebBookmarksVps-AlertSetup'
Start-Sleep 3
for($i=0;$i -lt 30 -and (Get-ScheduledTask -TaskPath '\HeadlongLabs\' -TaskName 'WebBookmarksVps-AlertSetup').State -eq 'Running';$i++){Start-Sleep 1}
$ConfirmPreference='None'
Unregister-ScheduledTask -TaskPath '\HeadlongLabs\' -TaskName 'WebBookmarksVps-AlertSetup'
"credential saved: $(Test-Path "$root\alert.credential.xml"); plaintext removed: $(-not (Test-Path "$root\alert.pending.json"))"
Get-Content "$root\logs\alerts.log" -Tail 1
'@
& ssh.exe -o BatchMode=yes $Remote "powershell -NoProfile -EncodedCommand $([Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($remoteScript)))"
