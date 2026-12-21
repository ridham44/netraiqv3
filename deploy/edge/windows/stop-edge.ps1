<#
  Stops the NetraIQ edge app on this PC: its start-up task and its programs (edge app, AI engines, ffmpeg).
  Used by NetraIQ-Edge-Setup.exe before an update and by its uninstaller (with -Remove: the start-up task is deleted).
    powershell -ExecutionPolicy Bypass -File stop-edge.ps1 -Root C:\NetraIQ [-Remove]
  It never stops the program that runs it or any of that program's parents: the uninstaller runs from a temporary copy
  whose command line names the NetraIQ folder too, and stopping it ended the uninstall half-way.
#>
param([Parameter(Mandatory = $true)][string]$Root, [switch]$Remove)
$ErrorActionPreference = "Continue"
$Root = $Root.TrimEnd("\")
$TaskName = "NetraIQ Edge"

if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
  Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  if ($Remove) { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false; Write-Host "start-up task removed" }
  else { Write-Host "start-up task stopped" }
}

$all = @(Get-CimInstance Win32_Process)
# this script, the PowerShell running it, the uninstaller / setup and everything above them: never stopped
$keep = @{}
$id = $PID
for ($i = 0; $i -lt 20 -and $id; $i++) {
  $keep[[int]$id] = $true
  $p = $all | Where-Object { $_.ProcessId -eq $id } | Select-Object -First 1
  if (-not $p) { break }
  $id = $p.ParentProcessId
}
$names = '^(node|python|pythonw|ffmpeg|pip|powershell|cmd)\.exe$'
$targets = @($all | Where-Object {
    -not $keep.ContainsKey([int]$_.ProcessId) -and $_.Name -notmatch '^(unins\d+\.exe|_iu.*\.tmp|.*setup.*)$' -and (
      ($_.ExecutablePath -and $_.ExecutablePath.StartsWith($Root + "\", "OrdinalIgnoreCase")) -or
      ($_.Name -match $names -and $_.CommandLine -and $_.CommandLine.IndexOf($Root, [StringComparison]::OrdinalIgnoreCase) -ge 0)) })
foreach ($p in $targets) { taskkill /PID $p.ProcessId /T /F 2>$null | Out-Null }

# wait until the files are free (an AI engine can take a few seconds to exit)
for ($i = 0; $i -lt 15; $i++) {
  $left = @(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($Root + "\", "OrdinalIgnoreCase") -and
      -not $keep.ContainsKey([int]$_.ProcessId) })
  if (-not $left.Count) { break }
  Start-Sleep -Seconds 1
}
Write-Host "stopped $($targets.Count) program(s)"
exit 0
