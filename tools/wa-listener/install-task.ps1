# Runs the read-only WhatsApp listener in the background at every Windows sign-in (hidden window,
# restarts after a crash, logs to %USERPROFILE%\.spacebar-wa\listener.log).
#   Install:  powershell -ExecutionPolicy Bypass -File tools\wa-listener\install-task.ps1
#   Remove:   Unregister-ScheduledTask -TaskName "Spacebar Fund WhatsApp Listener" -Confirm:$false
# Stop any other copy of listener.mjs first: two copies on the same link fight over the session.

$name = "Spacebar Fund WhatsApp Listener"
$node = (Get-Command node).Source
$dir = $PSScriptRoot
$log = "$env:USERPROFILE\.spacebar-wa\listener.log"
$cmd = "`$env:WA_LISTENER_NO_OPEN='1'; Set-Location '$dir'; & '$node' listener.mjs *>> '$log'"

$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -Command `"$cmd`""
$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings `
  -Description "Read-only WhatsApp listener for the SpaceBar Cup fund page (tourney/tools/wa-listener)" -Force | Out-Null
Start-ScheduledTask -TaskName $name
Start-Sleep -Seconds 12
Get-ScheduledTask -TaskName $name | Select-Object TaskName, State
Get-Content $log -Tail 3
