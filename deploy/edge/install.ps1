<#
  NetraIQ edge device installer for Windows (office PC next to the cameras).

  Normally run by NetraIQ-Edge-Setup.exe (download from the website). By hand, in PowerShell as Administrator, from
  the NetraIQ folder:
    powershell -ExecutionPolicy Bypass -File deploy\edge\install.ps1 -Server https://netraiq.example.com -SetupCode K7Q2-M9XF
    powershell -ExecutionPolicy Bypass -File deploy\edge\install.ps1 -Server https://netraiq.example.com -Token nqe_...
  -SetupCode is the one-time code the website shows; it is exchanged for the device's token. Run again without code
  or token to update a device that is already set up (it keeps its token). A log is written to install.log.

  The server address and token come from the website: Setup > Edge devices > Add edge device.
  What it does (each step is skipped when already done, so it is safe to run again):
    1. installs Node.js 22, Python 3.12 and ffmpeg with winget if they are missing
    2. writes edge\.env (server + token) and checks that the server accepts the token
    3. builds the edge app (edge\)
    4. makes the AI engine's Python environment (engine\.venv): PyTorch (CPU), Ultralytics, OpenVINO, MediaPipe...
    5. downloads the AI models and converts them to OpenVINO (faster on Intel / AMD)
    6. registers the Windows task "NetraIQ Edge" that starts the edge app with the computer and restarts it on failure
  Options: -NoService (do not register / start the task), -SkipModels, -SkipOpenVino
#>
param(
  [Parameter(Mandatory = $true)][string]$Server,
  [string]$Token = "",
  [string]$SetupCode = "",
  [switch]$NoService,
  [switch]$SkipModels,
  [switch]$SkipOpenVino
)
$ErrorActionPreference = "Stop"
$Root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$Edge = Join-Path $Root "edge"
$Engine = Join-Path $Root "engine"
$TaskName = "NetraIQ Edge"

function Step($m) { Write-Host "`n==> $m" -ForegroundColor Cyan }
function RefreshPath {
  $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")
}
function Need($cmd, $wingetId, $what) {
  if (Get-Command $cmd -ErrorAction SilentlyContinue) { return }
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) { throw "$what is missing and winget is not available: install $what, then run this again." }
  Write-Host "installing $what ..."
  winget install -e --id $wingetId --silent --accept-source-agreements --accept-package-agreements | Out-Host
  RefreshPath
  if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) { throw "$what was installed but '$cmd' is not on the PATH yet: open a new PowerShell and run this again." }
}
function Run($exe, [string[]]$argv) {
  & $exe @argv
  if ($LASTEXITCODE -ne 0) { throw "failed: $exe $($argv -join ' ')" }
}

try { Start-Transcript -Path (Join-Path $Root "install.log") -Append | Out-Null } catch { }
$Server = $Server.TrimEnd("/")
if ($Server -notmatch '^https?://') { throw "Server: the website's address, e.g. https://netraiq.example.com" }
$envFile = Join-Path $Edge ".env"
if (-not $Token -and -not $SetupCode -and (Test-Path $envFile)) {     # update of a device that is set up already
  $old = Get-Content $envFile | Where-Object { $_ -match '^\s*EDGE_TOKEN\s*=' } | Select-Object -First 1
  if ($old) { $Token = ($old -split '=', 2)[1].Trim(); Write-Host "keeping this device's token (update)" }
}
if ($SetupCode) {                                                    # one-time code from the website -> token
  Write-Host "exchanging the setup code with $Server ..."
  try {
    $r = Invoke-RestMethod -Method Post -Uri "$Server/api/edge/pair" -ContentType "application/json" `
      -Body (@{ code = $SetupCode } | ConvertTo-Json) -TimeoutSec 30
  } catch {
    $msg = $_.ErrorDetails.Message
    if (-not $msg -and $_.Exception.Response) {                     # Windows PowerShell 5.1: read the reply body
      try { $msg = (New-Object IO.StreamReader($_.Exception.Response.GetResponseStream())).ReadToEnd() } catch { }
    }
    try { $msg = ($msg | ConvertFrom-Json).error } catch { }
    throw "Setup code not accepted: $(if ($msg) { $msg } else { $_.Exception.Message })"
  }
  $Token = $r.token
  Write-Host "connected as edge device '$($r.name)'"
}
if ($Token -notmatch '^nqe_[A-Za-z0-9_-]{20,100}$') { throw "No valid token: give -SetupCode (from the website) or -Token (starts with nqe_)." }
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $NoService -and -not $isAdmin) { throw "Run PowerShell as Administrator (needed for the start-up task), or add -NoService." }

Step "1/6 Node.js, Python 3.12, ffmpeg"
Need node "OpenJS.NodeJS.LTS" "Node.js"
$nodeMajor = [int]((node -v).TrimStart("v").Split(".")[0])
if ($nodeMajor -lt 20) { throw "Node.js $(node -v) is too old: version 20 or newer is needed." }
$py = $null
if (Get-Command py -ErrorAction SilentlyContinue) { & py -3.12 -c "import sys" 2>$null; if ($LASTEXITCODE -eq 0) { $py = @("py", "-3.12") } }
if (-not $py) {
  winget install -e --id Python.Python.3.12 --silent --accept-source-agreements --accept-package-agreements | Out-Host
  RefreshPath
  & py -3.12 -c "import sys" 2>$null
  if ($LASTEXITCODE -ne 0) { throw "Python 3.12 could not be found after installing it: open a new PowerShell and run this again." }
  $py = @("py", "-3.12")
}
Need ffmpeg "Gyan.FFmpeg" "ffmpeg"
Write-Host "node $(node -v), $(& $py[0] $py[1] --version), $((ffmpeg -version | Select-Object -First 1).Split(' ')[0..2] -join ' ')"

Step "2/6 settings (edge\.env)"
$keep = @()
if (Test-Path $envFile) { $keep = Get-Content $envFile | Where-Object { $_ -notmatch '^\s*(EDGE_SERVER|EDGE_TOKEN|FFMPEG)\s*=' } }
$ffmpegPath = (Get-Command ffmpeg).Source
@("# NetraIQ edge device settings (written by deploy\edge\install.ps1). Keep this file private: the token is this device's password.",
  "EDGE_SERVER=$Server", "EDGE_TOKEN=$Token", "FFMPEG=$ffmpegPath") + ($keep | Where-Object { $_ -notmatch '^# NetraIQ edge device settings' }) |
  ForEach-Object -Begin { $lines = @() } -Process { $lines += $_ } -End { [IO.File]::WriteAllLines($envFile, $lines, (New-Object Text.UTF8Encoding($false))) }
icacls $envFile /inheritance:r /grant:r "*S-1-5-32-544:F" "*S-1-5-18:F" "$($env:USERNAME):F" | Out-Null   # Administrators, SYSTEM, you

Step "3/6 edge app"
if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {   # re-install: stop the running app first
  Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 5
}
Push-Location $Edge
try {
  Run npm @("ci", "--ignore-scripts", "--no-audit", "--no-fund")
  Run npm @("run", "build")
  Run node @("dist/cli/cli.js", "check")
} finally { Pop-Location }

Step "4/6 AI engine (Python environment, about 1.5 GB, takes a while)"
$venvPy = Join-Path $Engine ".venv\Scripts\python.exe"
if (-not (Test-Path $venvPy)) { Run $py[0] @($py[1], "-m", "venv", (Join-Path $Engine ".venv")) }
Run $venvPy @("-m", "pip", "install", "--upgrade", "pip", "wheel")
Run $venvPy @("-m", "pip", "install", "torch", "torchvision", "--index-url", "https://download.pytorch.org/whl/cpu")
Run $venvPy @("-m", "pip", "install", "-r", (Join-Path $Engine "requirements-pc.txt"))
Run $venvPy @("-c", "import cv2, ultralytics, torch, flask, yaml; print('engine ok: OpenCV', cv2.__version__, '| Ultralytics', ultralytics.__version__, '| torch', torch.__version__)")

if (-not $SkipModels) {
  Step "5/6 AI models"
  Push-Location $Engine
  try {
    Run $venvPy @("-I", (Join-Path $Engine "tools\fetch_models.py"))
    if (-not $SkipOpenVino) { Run $venvPy @("-I", (Join-Path $Engine "tools\export_openvino.py")) }
  } finally { Pop-Location }
}

if ($NoService) {
  Write-Host "`nDone (no start-up task). Start by hand:  cd edge; node dist\main.js" -ForegroundColor Green
  try { Stop-Transcript | Out-Null } catch { }
  exit 0
}
Step "6/6 start-up task '$TaskName'"
$node = (Get-Command node).Source
$action = New-ScheduledTaskAction -Execute $node -Argument "`"$Edge\dist\main.js`"" -WorkingDirectory $Edge
$trigger = New-ScheduledTaskTrigger -AtStartup
$principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
  Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
}
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings `
  -Description "NetraIQ edge app: camera AI for the NetraIQ website" | Out-Null
Start-ScheduledTask -TaskName $TaskName
Start-Sleep -Seconds 15
Push-Location $Edge; try { node dist/cli/cli.js status } finally { Pop-Location }
Write-Host "`nDone. The edge app runs now and starts with the computer." -ForegroundColor Green
Write-Host "  status:  cd edge; node dist\cli\cli.js status"
Write-Host "  stop:    Stop-ScheduledTask '$TaskName'     start: Start-ScheduledTask '$TaskName'"
Write-Host "  logs:    edge\data\logs\edge.log, and per camera edge\data\slots\<camera>\run.log"
try { Stop-Transcript | Out-Null } catch { }
