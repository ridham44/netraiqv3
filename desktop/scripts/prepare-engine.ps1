# Prepares the Python camera AI for the installer (run once on the build PC, before `npm run dist`):
#   desktop\python\          the embeddable Python 3.12 (python.org) + the packages the engine needs (CPU PyTorch, Ultralytics,
#                            OpenCV, MediaPipe, Flask, ...), copied from an existing engine environment (default: the v2
#                            engine's .venv), so the client PC needs no Python and no internet.
#   desktop\engine\models\   the trained models, copied from the v2 engine (only the files the engine uses).
# Usage:  powershell -ExecutionPolicy Bypass -File scripts\prepare-engine.ps1 [-Venv <path>] [-Models <path>]
param(
  [string]$Venv = (Join-Path $PSScriptRoot "..\..\..\..\netraiq-v2\engine\.venv"),
  [string]$Models = (Join-Path $PSScriptRoot "..\..\..\..\netraiq-v2\engine\models"),
  [string]$PyVersion = "3.12.10"
)
$ErrorActionPreference = "Stop"
$desk = Resolve-Path (Join-Path $PSScriptRoot "..")
$py = Join-Path $desk "python"

# ---------------------------------------------------------------- Python
$venvPy = Join-Path $Venv "Scripts\python.exe"
if (-not (Test-Path $venvPy)) { throw "Engine environment not found: $Venv (pass -Venv)" }
$ver = & $venvPy -c "import sys; print('%d.%d' % sys.version_info[:2])"
if ($ver -ne "3.12") { throw "The engine environment is Python $ver; this script expects 3.12 (change -PyVersion to match)." }
if (-not (Test-Path (Join-Path $py "python.exe"))) {
  $zip = Join-Path $env:TEMP "python-$PyVersion-embed-amd64.zip"
  if (-not (Test-Path $zip)) {
    Write-Host "Downloading the embeddable Python $PyVersion (build PC only; the client needs no internet)"
    Invoke-WebRequest "https://www.python.org/ftp/python/$PyVersion/python-$PyVersion-embed-amd64.zip" -OutFile $zip
  }
  New-Item -ItemType Directory -Force $py | Out-Null
  Expand-Archive $zip -DestinationPath $py -Force
  # let the embedded Python find site-packages and the engine's own modules (an embedded Python ignores the script folder)
  $pth = Get-ChildItem $py -Filter "python3*._pth" | Select-Object -First 1
  Set-Content $pth.FullName -Encoding ascii -Value @("python312.zip", ".", "Lib\site-packages", "..\engine", "import site")
}
$site = Join-Path $py "Lib\site-packages"
Write-Host "Copying engine packages from $Venv (CPU PyTorch, Ultralytics, OpenCV, MediaPipe, ...)"
New-Item -ItemType Directory -Force $site | Out-Null
robocopy (Join-Path $Venv "Lib\site-packages") $site /MIR /NFL /NDL /NJH /NJS /NP /XD __pycache__ pip setuptools "_distutils_hack" /XF distutils-precedence.pth | Out-Null
if ($LASTEXITCODE -ge 8) { throw "copying site-packages failed ($LASTEXITCODE)" }
# Visual C++ runtime next to python.exe (PyTorch / OpenCV need it; a clean Windows may not have it)
# (msvcp140_atomic_wait / vcruntime140_threads: PyTorch 2.x needs them; only newer redistributables have them)
foreach ($dll in "msvcp140.dll", "msvcp140_1.dll", "msvcp140_2.dll", "msvcp140_atomic_wait.dll", "vcruntime140.dll", "vcruntime140_1.dll",
                 "vcruntime140_threads.dll", "concrt140.dll", "vcomp140.dll") {
  $src = Join-Path $env:WINDIR "System32\$dll"
  if ((Test-Path $src) -and -not (Test-Path (Join-Path $py $dll))) { Copy-Item $src $py }
}
$ErrorActionPreference = "Continue"   # Python warnings on stderr are not failures; the exit code is checked
& (Join-Path $py "python.exe") -c "import torch, ultralytics, cv2, mediapipe, flask, yaml, psutil, lap; print('engine packages OK: torch', torch.__version__, 'cuda', torch.cuda.is_available())"
if ($LASTEXITCODE -ne 0) { throw "the bundled Python cannot load the engine packages" }
$ErrorActionPreference = "Stop"

# ---------------------------------------------------------------- models (only those the engine uses)
$dst = Join-Path $desk "engine\models"
$item = Get-Item $dst -ErrorAction SilentlyContinue
if ($item -and $item.LinkType) { Remove-Item $dst -Force -Recurse:$false }   # a development junction: replace by real files
$want = @("yolo11n-pose_office.pt", "yolo11n_office.pt", "yolo11n-pose.pt", "yolo11n.pt", "posture_cls.pt", "posture_cls.json",
  "activity_cls.pt", "activity_cls.json", "face_landmarker.task", "gesture_recognizer.task", "movinet_a0_stream.tflite",
  "kinetics_600_labels.txt", "face\face_detection_yunet_2023mar.onnx", "face\face_recognition_sface_2021dec.onnx",
  "face\auraface_glintr100.onnx", "reid\person_reid_youtu_2021nov.onnx")
foreach ($m in $want) {
  $s = Join-Path $Models $m
  if (-not (Test-Path $s)) { Write-Warning "model missing (feature falls back or switches off): $m"; continue }
  $d = Join-Path $dst $m
  New-Item -ItemType Directory -Force (Split-Path $d) | Out-Null
  Copy-Item $s $d -Force
}
Write-Host "Ready: $py and $dst. Now run: npm run dist"
