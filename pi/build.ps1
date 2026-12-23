# Builds the WorkPass Pi bundle from the current WorkPass desktop build (Windows PowerShell).
#   pi\backend\app\     engine for the Pi: dist/main (the app's main process), engine/ (Python AI), node_modules/better-sqlite3
#   pi\frontend\renderer\  the WorkPass screens for serve.py
#   pi\dist\workpass-pi.tar.gz   everything the Pi needs: copy it to the Pi and run deploy/install.sh
# usage: powershell -ExecutionPolicy Bypass -File pi\build.ps1 [-Source <extracted app.asar folder>] [-Version 1.0.1-w24.pi]
param(
  [string]$Source = "$env:LOCALAPPDATA\Programs\NetraIQ Offline\resources",   # installed WorkPass (app.asar + engine)
  [string]$Extracted = "",                                                      # optional: an already extracted app.asar
  [string]$Version = "1.0.1-w24.pi"
)
$ErrorActionPreference = "Stop"
$pi = $PSScriptRoot
$app = Join-Path $pi "backend\app"
$ui = Join-Path $pi "frontend\renderer"
$py = Join-Path $Source "python\python.exe"

if (-not $Extracted) {
  $Extracted = Join-Path $env:TEMP "workpass-pi-asar"
  if (Test-Path $Extracted) { Remove-Item $Extracted -Recurse -Force }
  & $py -I (Join-Path $pi "..\desktop\installed-pc-build\tools\asar_extract.py") (Join-Path $Source "app.asar") $Extracted | Out-Null
}
foreach ($d in $app, $ui) { if (Test-Path $d) { Remove-Item $d -Recurse -Force } }
New-Item -ItemType Directory -Force "$app\dist", "$app\node_modules", "$app\engine\models", $ui | Out-Null

# engine (main process) and screens
Copy-Item "$Extracted\dist\main" "$app\dist\main" -Recurse
Copy-Item "$Extracted\dist\renderer\*" $ui -Recurse
# database library: N-API build with prebuilt binaries for linux-arm64 (Pi), linux-x64 and Windows
Copy-Item (Join-Path $Source "app.asar.unpacked\node_modules\better-sqlite3") "$app\node_modules\better-sqlite3" -Recurse
[IO.File]::WriteAllText("$app\package.json", (@{ name = "netraiq-workpass-pi"; version = $Version; private = $true; main = "dist/main/index.js" } | ConvertTo-Json), (New-Object Text.UTF8Encoding($false)))   # no BOM: Node's JSON.parse rejects it
# Python AI engine and the models WorkPass uses (person + pose, face detection, face recognition, re-identification)
Get-ChildItem (Join-Path $Source "engine") -File | Where-Object { $_.Extension -in ".py", ".yaml", ".html", ".md" } | Copy-Item -Destination "$app\engine"
$m = Join-Path $Source "engine\models"
foreach ($f in "yolo11n-pose.pt", "yolo11n-pose_office.pt", "face\face_detection_yunet_2023mar.onnx", "face\face_recognition_sface_2021dec.onnx", "reid\person_reid_youtu_2021nov.onnx") {
  $src = Join-Path $m $f
  if (Test-Path $src) { $dst = Join-Path "$app\engine\models" $f; New-Item -ItemType Directory -Force (Split-Path $dst) | Out-Null; Copy-Item $src $dst }
}

# one bundle for the Pi
$dist = Join-Path $pi "dist"; New-Item -ItemType Directory -Force $dist | Out-Null
$tgz = Join-Path $dist "workpass-pi.tar.gz"; if (Test-Path $tgz) { Remove-Item $tgz }
tar -czf $tgz -C $pi backend/server.js backend/app deploy
$size = (Get-Item $tgz).Length / 1MB
"built WorkPass Pi $Version -> $tgz ({0:N0} MB)" -f $size
"screens for this PC -> $ui"
