#requires -Version 7.4
# Shared helpers for the Web Bookmarks VPS backup and health tasks on jimbrownhome (run as SYSTEM).
$script:Root = 'C:\ProgramData\HeadlongLabs\WebBookmarksVps'
# MagicDNS name survives a rebuild; the Tailscale IP does not.
$script:VpsHost = 'headlonglabs-vps.tail8ad282.ts.net'
$script:Vps = "wbops@$script:VpsHost"
$script:Ssh = 'C:\Windows\System32\OpenSSH\ssh.exe'
$script:Node = 'C:\Program Files\nodejs\node.exe'
$script:Pacific = [TimeZoneInfo]::FindSystemTimeZoneById('Pacific Standard Time')

function Write-VpsLog([string]$Name, [string]$Message) {
    $line = '{0} {1}' -f [DateTimeOffset]::Now.ToString('yyyy-MM-dd HH:mm:ss zzz'), $Message
    Add-Content -LiteralPath (Join-Path $script:Root "logs\$Name.log") -Value $line
}

# Backup and health keep separate state files so the two tasks never overwrite each other.
function Get-VpsState([string]$Name) {
    $path = Join-Path $script:Root "$Name-state.json"
    if (Test-Path -LiteralPath $path) { Get-Content -LiteralPath $path -Raw | ConvertFrom-Json -AsHashtable } else { @{} }
}

function Save-VpsState([string]$Name, [hashtable]$State) {
    $path = Join-Path $script:Root "$Name-state.json"
    $State | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath "$path.tmp"
    Move-Item -LiteralPath "$path.tmp" -Destination $path -Force
}

function Invoke-VpsSsh([string]$Key, [string]$OutFile) {
    $sshArgs = "-i `"$(Join-Path $script:Root "keys\$Key")`" -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes " +
        "-o UserKnownHostsFile=`"$(Join-Path $script:Root 'known_hosts')`" -o ConnectTimeout=20 -o ServerAliveInterval=15 $script:Vps"
    # cmd.exe redirection keeps the stream byte-exact.
    $err = Join-Path $script:Root "logs\$Key.stderr"
    & cmd.exe /d /c "`"$script:Ssh`" $sshArgs > `"$OutFile`" 2> `"$err`""
    $code = $LASTEXITCODE
    $detail = if (Test-Path -LiteralPath $err) { (Get-Content -LiteralPath $err -Raw) -replace '\s+', ' ' } else { '' }
    [pscustomobject]@{ ExitCode = $code; Error = "$detail".Trim() }
}

function Send-VpsAlert([string]$Title, [string]$Message) {
    $path = Join-Path $script:Root 'alert.credential.xml'
    if (-not (Test-Path -LiteralPath $path)) { Write-VpsLog 'alerts' "NOT SENT (no credential): $Title - $Message"; return }
    try {
        $keys = Import-Clixml -LiteralPath $path
        $response = Invoke-RestMethod -Method Post -Uri 'https://api.pushover.net/1/messages.json' -TimeoutSec 20 -Body @{
            token = ConvertFrom-SecureString $keys.token -AsPlainText
            user = ConvertFrom-SecureString $keys.user -AsPlainText
            title = $Title
            message = $Message.Substring(0, [Math]::Min(1024, $Message.Length))
            priority = 1
        }
        Write-VpsLog 'alerts' "sent ($($response.status)): $Title - $Message"
    } catch {
        Write-VpsLog 'alerts' "FAILED to send: $Title - $Message ($($_.Exception.Message))"
    }
}
