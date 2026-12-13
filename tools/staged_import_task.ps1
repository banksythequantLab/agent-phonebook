$py = (Get-Command python).Source
$cmd = "cd /d D:\agent-phonebook && set PYTHONIOENCODING=utf-8 && echo ==== %DATE% %TIME% >> tools\staged_import.log && `"$py`" tools\load_imports.py --new-only --max 6000 --apply >> tools\staged_import.log 2>&1"
$act = New-ScheduledTaskAction -Execute "cmd.exe" -Argument "/c $cmd" -WorkingDirectory "D:\agent-phonebook"
# 19:35 New York = 00:35 UTC, just after Cloudflare D1's daily write allowance resets.
$trig = New-ScheduledTaskTrigger -Daily -At "19:35"
$set = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -StartWhenAvailable -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName "Agent Phonebook staged import" -Action $act -Trigger $trig -Settings $set -Description "Loads up to 6,000 vetted registry agents a night as unclaimed entries (new ones only; does nothing once all are in). D:\agent-phonebook\tools\load_imports.py" -Force | Out-Null
Get-ScheduledTask -TaskName "Agent Phonebook staged import" | Get-ScheduledTaskInfo | Select NextRunTime
