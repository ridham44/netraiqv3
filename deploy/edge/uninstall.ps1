<#
  Removes the NetraIQ edge app's start-up task and stops its programs (edge app, AI engines, ffmpeg).
  Run by the uninstaller of NetraIQ-Edge-Setup.exe before it deletes the folder; by hand as Administrator:
    powershell -ExecutionPolicy Bypass -File deploy\edge\uninstall.ps1
  The edge device stays listed on the website: remove it there (Setup > Edge devices > Remove).
#>
$ErrorActionPreference = "Continue"
$Root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$TaskName = "NetraIQ Edge"
if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
  Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
  Write-Host "start-up task removed"
}
# every program started from this folder (node edge app, python engines) and its children (ffmpeg), but never this
# script or anything above it: the uninstaller runs from a temporary copy whose command line names this folder too
$all = @(Get-CimInstance Win32_Process)
$keep = @{}; $id = $PID
for ($i = 0; $i -lt 20 -and $id; $i++) { $keep[[int]$id] = $true; $p = $all | Where-Object { $_.ProcessId -eq $id } | Select-Object -First 1; if (-not $p) { break }; $id = $p.ParentProcessId }
$procs = @($all | Where-Object { -not $keep.ContainsKey([int]$_.ProcessId) -and $_.Name -notmatch '^(unins\d+\.exe|_iu.*\.tmp|.*setup.*)$' -and (
    ($_.ExecutablePath -and $_.ExecutablePath.StartsWith($Root + "\", "OrdinalIgnoreCase")) -or
    ($_.Name -match '^(node|python|pythonw|ffmpeg|pip|powershell|cmd)\.exe$' -and $_.CommandLine -and $_.CommandLine.IndexOf($Root, [StringComparison]::OrdinalIgnoreCase) -ge 0)) })
foreach ($p in $procs) { taskkill /PID $p.ProcessId /T /F 2>$null | Out-Null }
Write-Host "stopped $(@($procs).Count) program(s)"
