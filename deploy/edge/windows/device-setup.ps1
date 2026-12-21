<#
  Sets up the installed NetraIQ edge app on this PC. Run by NetraIQ-Edge-Setup.exe after it copied the app to C:\NetraIQ
  (the app comes ready to run: its own Node.js, Python with the AI libraries, models and ffmpeg; nothing is downloaded).
    powershell -ExecutionPolicy Bypass -File device-setup.ps1 -Server https://... [-SetupCode K7Q2-M9XF]
  1. Microsoft Visual C++ runtime (needed by the AI libraries), if this PC does not have it
  2. the setup code from the website -> this device's token (an update keeps the token it has)
  3. edge\.env: server, token, the app's own ffmpeg and Python
  4. checks that the AI engine loads
  5. the "NetraIQ Edge" start-up task (runs as SYSTEM, starts with the PC, restarts after a crash) and starts it
  A log is written to C:\NetraIQ\install.log.
#>
param([Parameter(Mandatory = $true)][string]$Server, [string]$SetupCode = "")
$ErrorActionPreference = "Stop"
$Root = (Resolve-Path (Join-Path $PSScriptRoot "..\..\..")).Path
$Edge = Join-Path $Root "edge"
$Node = Join-Path $Root "runtime\node\node.exe"
$Python = Join-Path $Root "runtime\python\python.exe"
$Ffmpeg = Join-Path $Root "runtime\ffmpeg\ffmpeg.exe"
$envFile = Join-Path $Edge ".env"
$TaskName = "NetraIQ Edge"
function Step($m) { Write-Host "`n==> $m" -ForegroundColor Cyan }

try { Start-Transcript -Path (Join-Path $Root "install.log") -Append | Out-Null } catch { }
try {
  $Server = $Server.Trim().TrimEnd("/")
  if ($Server -notmatch '^https?://') { throw "The NetraIQ website must start with https://" }

  Step "1/5 Microsoft Visual C++ runtime"
  $vc = Get-ItemProperty "HKLM:\SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64" -ErrorAction SilentlyContinue
  if ($vc -and $vc.Installed -eq 1 -and [int]$vc.Minor -ge 40) { Write-Host "present ($($vc.Version))" }
  else {
    $p = Start-Process -FilePath (Join-Path $Root "runtime\vc_redist.x64.exe") -ArgumentList "/install", "/quiet", "/norestart" -Wait -PassThru
    if ($p.ExitCode -notin 0, 1638, 3010) { throw "The Visual C++ runtime could not be installed (code $($p.ExitCode))." }
    Write-Host "installed"
  }

  Step "2/5 connect to $Server"
  $Token = ""
  if (Test-Path $envFile) {
    $old = Get-Content $envFile | Where-Object { $_ -match '^\s*EDGE_TOKEN\s*=' } | Select-Object -First 1
    if ($old) { $Token = ($old -split '=', 2)[1].Trim() }
  }
  $SetupCode = $SetupCode.Trim().ToUpper()
  if ($SetupCode) {
    try {
      $r = Invoke-RestMethod -Method Post -Uri "$Server/api/edge/pair" -ContentType "application/json" `
        -Body (@{ code = $SetupCode } | ConvertTo-Json) -TimeoutSec 30
    } catch {
      $msg = $_.ErrorDetails.Message
      if (-not $msg -and $_.Exception.Response) {
        try { $msg = (New-Object IO.StreamReader($_.Exception.Response.GetResponseStream())).ReadToEnd() } catch { }
      }
      try { $msg = ($msg | ConvertFrom-Json).error } catch { }
      throw "Setup code not accepted: $(if ($msg) { $msg } else { $_.Exception.Message })"
    }
    $Token = $r.token
    Write-Host "connected as edge device '$($r.name)'"
  } elseif ($Token) { Write-Host "update: keeping this device's connection" }
  if ($Token -notmatch '^nqe_[A-Za-z0-9_-]{20,100}$') { throw "No setup code: enter the code shown on the NetraIQ website." }

  Step "3/5 settings (edge\.env)"
  $keep = @()
  if (Test-Path $envFile) { $keep = @(Get-Content $envFile | Where-Object { $_ -notmatch '^\s*(EDGE_SERVER|EDGE_TOKEN|FFMPEG|EDGE_PYTHON)\s*=' -and $_ -notmatch '^# NetraIQ edge device settings' }) }
  $lines = @("# NetraIQ edge device settings (written by the installer). Keep this file private: the token is this device's password.",
    "EDGE_SERVER=$Server", "EDGE_TOKEN=$Token", "FFMPEG=$Ffmpeg", "EDGE_PYTHON=$Python") + $keep
  [IO.File]::WriteAllText($envFile, (($lines -join "`n") + "`n"), (New-Object Text.UTF8Encoding($false)))
  # only Administrators and SYSTEM may read it (it holds the device's token)
  icacls $envFile /inheritance:r /grant:r "*S-1-5-18:F" "*S-1-5-32-544:F" | Out-Null
  Write-Host "written"

  Step "4/5 AI engine check"
  & $Python -c "import cv2, ultralytics, openvino, mediapipe, torch; print('AI engine ok: OpenCV', cv2.__version__, '| Ultralytics', ultralytics.__version__)"
  if ($LASTEXITCODE -ne 0) { throw "The AI engine did not load (see above)." }

  Step "5/5 start-up task '$TaskName'"
  $action = New-ScheduledTaskAction -Execute $Node -Argument "`"$Edge\app\main.js`"" -WorkingDirectory $Edge
  $trigger = New-ScheduledTaskTrigger -AtStartup
  $principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false }
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings `
    -Description "NetraIQ edge app: camera AI for the NetraIQ website" | Out-Null
  Start-ScheduledTask -TaskName $TaskName
  Start-Sleep -Seconds 12
  Push-Location $Edge; try { & $Node "app\cli.js" status } finally { Pop-Location }
  Write-Host "`nDone. NetraIQ Edge runs now and starts with this PC." -ForegroundColor Green
  try { Stop-Transcript | Out-Null } catch { }
  exit 0
} catch {
  Write-Host "`nSETUP FAILED: $($_.Exception.Message)" -ForegroundColor Red
  try { Stop-Transcript | Out-Null } catch { }
  exit 1
}
