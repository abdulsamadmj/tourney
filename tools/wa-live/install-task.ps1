# Runs the live updates poster in the background at every Windows sign-in (hidden window,
# restarts after a crash, logs to %USERPROFILE%\.spacebar-wa-live\live.log).
#   Install:  powershell -ExecutionPolicy Bypass -File tools\wa-live\install-task.ps1
#   Remove:   Unregister-ScheduledTask -TaskName "Spacebar Live WhatsApp Updates" -Confirm:$false
# Link the account first (run `node live.mjs` once by hand and scan the QR). Two copies on the
# same link fight over the session: stop any other live.mjs first.

$name = "Spacebar Live WhatsApp Updates"
$node = (Get-Command node).Source
$dir = $PSScriptRoot
$log = "$env:USERPROFILE\.spacebar-wa-live\live.log"
$cmd = "`$env:WA_LIVE_NO_OPEN='1'; Set-Location '$dir'; & '$node' live.mjs *>> '$log'"

$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -Command `"$cmd`""
$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings `
  -Description "SpaceBar live match updates to a WhatsApp group (tourney/tools/wa-live)" -Force | Out-Null
Start-ScheduledTask -TaskName $name
Start-Sleep -Seconds 12
Get-ScheduledTask -TaskName $name | Select-Object TaskName, State
Get-Content $log -Tail 3
