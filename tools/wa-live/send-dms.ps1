# Sends the players their sign-in links (send-dms.mjs) on the live-updates account's session: stops
# the live updates task (one connection per session), sends, starts the task again.
#   powershell -ExecutionPolicy Bypass -File tools\wa-live\send-dms.ps1 -Links <file.json> [-Announce <group>] [-Only <phone>]
# Output goes to %USERPROFILE%\.spacebar-wa-live\dms.log (no phone numbers or links).
param([Parameter(Mandatory = $true)][string]$Links, [string]$Only = "", [string]$Announce = "")

$name = "Spacebar Live WhatsApp Updates"
$node = (Get-Command node).Source
$log = "$env:USERPROFILE\.spacebar-wa-live\dms.log"
Set-Location $PSScriptRoot

Stop-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
# The task's node keeps running after its PowerShell host stops: end the live.mjs of this folder.
Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" |
  Where-Object { $_.CommandLine -match 'live\.mjs' -and $_.CommandLine -notmatch 'send-dms' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 5

try {
  if ($Only) { & $node send-dms.mjs --links $Links --only $Only *>> $log }
  elseif ($Announce) { & $node send-dms.mjs --links $Links --announce $Announce *>> $log }
  else { & $node send-dms.mjs --links $Links *>> $log }
} finally {
  Start-ScheduledTask -TaskName $name
}
