<#
  Builds the ready-to-run NetraIQ edge app (no source code on the device) into deploy\edge\windows\Output\:
    NetraIQ-Edge-Setup.exe            Windows installer (Inno Setup)
    netraiq-edge-linux-x64.tar.gz     Linux PC (x86-64)     } downloaded by install-pi.sh, which picks the one for
    netraiq-edge-linux-arm64.tar.gz   Raspberry Pi 5        }   the device
    install-pi.sh                     one-line installer for Linux / Raspberry Pi (deploy/edge/get-pi.sh, server filled in)
  Needs Inno Setup 6 (winget install -e --id JRSoftware.InnoSetup --scope user), Node.js, Python 3.12 (engine\.venv),
  the AI models in engine\models (engine\tools\fetch_models.py, export_openvino.py) and, for Linux, Docker (Linux
  containers; arm64 through Docker's emulation).
    powershell -ExecutionPolicy Bypass -File deploy\edge\windows\build.ps1 [-Server https://...] [-NoWindows] [-NoLinux]
  Each app has:
    runtime\     its own Node.js, Python 3.12 with the AI libraries already installed, ffmpeg (LGPL build) and, on
                 Windows, the Microsoft Visual C++ runtime (installed on the PC if missing)
    edge\app\    the edge app, packed and minified (esbuild); edge\node_modules: sharp only
    engine\      the AI engine compiled (.pyc, no .py sources), its settings files and models
    deploy\      the setup run on the device (Windows: device-setup.ps1, stop-edge.ps1; Linux: device-setup.sh)
  The AI libraries are the versions the engine runs with on this PC (engine\.venv). Downloads are kept in
  %LOCALAPPDATA%\netraiq-build-cache for the next build.
  Then publish them on the server:  scp deploy\edge\windows\Output\* root@<server>:/var/www/netraiq-v2/downloads/
#>
param([string]$Server = "https://admin.netraiq.hanaplatform.com",
  [string]$Stage = "",      # build the Windows app into this folder and keep it (to try it without installing)
  [switch]$NoInstaller,     # Windows: only the app folder, no installer
  [switch]$NoWindows,
  [switch]$NoLinux,
  [string[]]$LinuxArch = @("x64", "arm64"))   # which Linux apps to build
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$Root = (Resolve-Path (Join-Path $PSScriptRoot "..\..\..")).Path
$buildPy = Join-Path $Root "engine\.venv\Scripts\python.exe"           # Python 3.12 with pip and the engine's libraries
if (-not (Test-Path $buildPy)) { throw "engine\.venv is missing: its library versions are the ones the app gets." }
if (-not (Test-Path (Join-Path $Root "engine\models\openvino"))) { throw "engine\models is not complete: run engine\tools\fetch_models.py and export_openvino.py." }

$PY_VERSION = "3.12.10"                                                # Windows (embeddable Python)
$FFMPEG = "n8.1-latest"                                                # BtbN LGPL builds of ffmpeg 8.1
$Cache = Join-Path $env:LOCALAPPDATA "netraiq-build-cache"
New-Item -ItemType Directory -Force $Cache | Out-Null
function Fetch($url, $name) {
  $f = Join-Path $Cache $name
  if (-not (Test-Path $f)) { Write-Host "downloading $name ..."; Invoke-WebRequest -Uri $url -OutFile "$f.part" -UseBasicParsing; Move-Item "$f.part" $f }
  return $f
}
function Run($exe, [string[]]$argv) { & $exe @argv; if ($LASTEXITCODE -ne 0) { throw "failed: $exe $($argv -join ' ')" } }

Push-Location $Root
try { $count = (git rev-list --count HEAD).Trim() } finally { Pop-Location }
$version = "2.0.$count"
$out = Join-Path $PSScriptRoot "Output"
New-Item -ItemType Directory -Force $out | Out-Null

# ======================================================================== shared: library versions, the packed edge app
$pins = Join-Path $Cache "constraints.txt"
$freeze = & $buildPy -m pip freeze --disable-pip-version-check | Where-Object { $_ -match '^[A-Za-z0-9_.-]+==' }
[IO.File]::WriteAllText($pins, (($freeze -join "`n") + "`n"))
$js = Join-Path $out "stage-js"
if (Test-Path $js) { Remove-Item -Recurse -Force $js }
Push-Location (Join-Path $Root "edge")
try {
  Run npx @("esbuild", "src/main.ts", "src/cli/cli.ts", "--bundle", "--platform=node", "--target=node20", "--minify", "--legal-comments=none",
    "--external:sharp", "--outdir=$js", "--entry-names=[name]", "--log-level=warning")
  $sharpVer = (Get-Content "node_modules\sharp\package.json" | ConvertFrom-Json).version
} finally { Pop-Location }
Write-Host "version $version, server $Server; edge app packed"

# ======================================================================== Windows app + installer
if (-not $NoWindows) {
  $iscc = @("$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe", "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe", "$env:ProgramFiles\Inno Setup 6\ISCC.exe") |
    Where-Object { Test-Path $_ } | Select-Object -First 1
  if (-not $iscc -and -not $NoInstaller) { throw "Inno Setup 6 is not installed: winget install -e --id JRSoftware.InnoSetup --scope user" }
  $stage = if ($Stage) { $Stage } else { Join-Path $env:TEMP "netraiq-app-stage" }
  if (Test-Path $stage) { Remove-Item -Recurse -Force $stage }
  New-Item -ItemType Directory $stage | Out-Null
  $rt = Join-Path $stage "runtime"

  Write-Host "`n==> [windows] runtime: Node.js, Python, ffmpeg, Visual C++ runtime"
  New-Item -ItemType Directory -Force "$rt\node", "$rt\ffmpeg" | Out-Null
  Copy-Item (Get-Command node).Source "$rt\node\node.exe"
  Expand-Archive (Fetch "https://www.python.org/ftp/python/$PY_VERSION/python-$PY_VERSION-embed-amd64.zip" "python-$PY_VERSION-embed-amd64.zip") "$rt\python"
  # the embeddable Python reads its search path only from this file: its own library, the AI libraries, the engine
  $pth = Get-ChildItem "$rt\python" -Filter "python*._pth" | Select-Object -First 1
  $zipName = (Get-ChildItem "$rt\python" -Filter "python3*.zip" | Select-Object -First 1).Name
  [IO.File]::WriteAllText($pth.FullName, "$zipName`n.`nLib\site-packages`n..\..\engine`nimport site`n")
  $ffZip = Fetch "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-$FFMPEG-win64-lgpl-8.1.zip" "ffmpeg-win64-lgpl.zip"
  $ffTmp = Join-Path $env:TEMP "netraiq-ffmpeg"
  if (Test-Path $ffTmp) { Remove-Item -Recurse -Force $ffTmp }
  Expand-Archive $ffZip $ffTmp
  $ffDir = Get-ChildItem $ffTmp -Directory | Select-Object -First 1
  Copy-Item "$($ffDir.FullName)\bin\ffmpeg.exe" "$rt\ffmpeg\ffmpeg.exe"
  Copy-Item "$($ffDir.FullName)\LICENSE.txt" "$rt\ffmpeg\LICENSE.txt" -ErrorAction SilentlyContinue
  Remove-Item -Recurse -Force $ffTmp
  Copy-Item (Fetch "https://aka.ms/vs/17/release/vc_redist.x64.exe" "vc_redist.x64.exe") "$rt\vc_redist.x64.exe"

  Write-Host "`n==> [windows] AI libraries (installed once, then reused while the versions do not change)"
  $req = Join-Path $Root "engine\requirements-pc.txt"
  $hash = (Get-FileHash -InputStream ([IO.MemoryStream]::new([Text.Encoding]::UTF8.GetBytes((Get-Content $req -Raw) + ($freeze -join "`n"))))).Hash.Substring(0, 12)
  $site = Join-Path $Cache "site-packages-$PY_VERSION-$hash"
  if (-not (Test-Path "$site\.done")) {
    if (Test-Path $site) { Remove-Item -Recurse -Force $site }
    Run $buildPy @("-m", "pip", "install", "--disable-pip-version-check", "--no-warn-script-location", "--only-binary=:all:",
      "--target", $site, "--index-url", "https://download.pytorch.org/whl/cpu", "--extra-index-url", "https://pypi.org/simple",
      "-c", $pins, "torch", "torchvision", "-r", $req)
    Set-Content "$site\.done" $version
  }
  robocopy $site "$rt\python\Lib\site-packages" /E /NFL /NDL /NJH /NJS /NP /XF .done /XD __pycache__ | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "copying the AI libraries failed" }

  Write-Host "`n==> [windows] edge app"
  New-Item -ItemType Directory -Force "$stage\edge\app" | Out-Null
  Copy-Item "$js\main.js", "$js\cli.js" "$stage\edge\app\"
  # package.json: the version the device reports, and sharp (picture resizing, with its Windows library) installed for it
  [IO.File]::WriteAllText("$stage\edge\package.json", (@{ name = "netraiq-edge"; version = $version; private = $true; dependencies = @{ sharp = $sharpVer } } | ConvertTo-Json))
  Push-Location "$stage\edge"
  try { Run npm @("install", "--omit=dev", "--no-audit", "--no-fund", "--no-package-lock", "--loglevel=error") } finally { Pop-Location }
  Copy-Item (Join-Path $Root "edge\.env.example") "$stage\edge\.env.example"

  Write-Host "`n==> [windows] AI engine (compiled, no sources)"
  New-Item -ItemType Directory -Force "$stage\engine" | Out-Null
  Get-ChildItem (Join-Path $Root "engine") -File | Where-Object { $_.Extension -in ".py", ".yaml", ".html", ".txt" -and $_.Name -notlike "requirements*" } |
    ForEach-Object { Copy-Item $_.FullName "$stage\engine\" }
  Run "$rt\python\python.exe" @("-m", "compileall", "-b", "-q", "$stage\engine")
  Remove-Item "$stage\engine\*.py"
  robocopy (Join-Path $Root "engine\models") "$stage\engine\models" /E /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "copying the models failed" }

  Write-Host "`n==> [windows] check: the app's Python loads the engine and its libraries"
  Run "$rt\python\python.exe" @("-c", "import cv2, ultralytics, openvino, mediapipe, torch, flask, yaml, psutil, lap; import alerts, reid, table_monitor, fall_rules, attributes, identity, eating; print('engine ok: OpenCV', cv2.__version__, '| torch', torch.__version__, '| Ultralytics', ultralytics.__version__)")
  Run "$rt\ffmpeg\ffmpeg.exe" @("-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=64x48:rate=1", "-frames:v", "1", "-f", "image2pipe", "-c:v", "mjpeg", "NUL")

  New-Item -ItemType Directory -Force "$stage\deploy\edge\windows" | Out-Null
  foreach ($f in "device-setup.ps1", "stop-edge.ps1") { Copy-Item (Join-Path $PSScriptRoot $f) "$stage\deploy\edge\windows\$f" }
  Set-Content -Path (Join-Path $stage "VERSION") -Value $version -NoNewline
  $sizeMb = [math]::Round(((Get-ChildItem $stage -Recurse -File | Measure-Object Length -Sum).Sum) / 1MB)
  Write-Host "[windows] app: $sizeMb MB"

  if (-not $NoInstaller) {
    Write-Host "`n==> [windows] installer (compressing, takes several minutes)"
    & $iscc /Q "/DStage=$stage" "/DServer=$Server" "/DVersion=$version" "/O$out" "$PSScriptRoot\netraiq-edge.iss"
    if ($LASTEXITCODE -ne 0) { throw "Inno Setup failed" }
    if (-not $Stage) { Remove-Item -Recurse -Force $stage }
  } else { Write-Host "[windows] app folder: $stage" }
}

# ======================================================================== Linux PC (x64) and Raspberry Pi 5 (arm64)
if (-not $NoLinux) {
  if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { throw "Docker is needed for the Linux / Raspberry Pi app (or build with -NoLinux)." }
  $rel = Invoke-RestMethod "https://api.github.com/repos/astral-sh/python-build-standalone/releases/latest"
  $nodeVer = (node -v).Trim()
  foreach ($a in @(@{ arch = "x64"; py = "x86_64"; ff = "linux64"; docker = "linux/amd64"; profile = "pc" },
                   @{ arch = "arm64"; py = "aarch64"; ff = "linuxarm64"; docker = "linux/arm64"; profile = "pi" }) | Where-Object { $_.arch -in $LinuxArch }) {
    $pyAsset = $rel.assets | Where-Object { $_.name -match "^cpython-3\.12\.\d+\+\d+-$($a.py)-unknown-linux-gnu-install_only\.tar\.gz$" } | Select-Object -First 1
    if (-not $pyAsset) { throw "no portable Python 3.12 for $($a.py)" }
    $f = Fetch $pyAsset.browser_download_url $pyAsset.name
    Copy-Item $f (Join-Path $Cache "cpython-$($a.py).tar.gz") -Force
    $f = Fetch "https://nodejs.org/dist/$nodeVer/node-$nodeVer-linux-$($a.arch).tar.xz" "node-$nodeVer-linux-$($a.arch).tar.xz"
    Copy-Item $f (Join-Path $Cache "node-linux-$($a.arch).tar.xz") -Force
    $f = Fetch "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-$FFMPEG-$($a.ff)-lgpl-8.1.tar.xz" "ffmpeg-$($a.ff)-lgpl.tar.xz"
    Copy-Item $f (Join-Path $Cache "ffmpeg-$($a.ff).tar.xz") -Force

    Write-Host "`n==> [linux-$($a.arch)] building in a $($a.docker) container (the Raspberry Pi one is emulated: slower)"
    Run docker @("run", "--rm", "--platform", $a.docker, "-v", "${Root}:/src:ro", "-v", "${Cache}:/cache", "-v", "${out}:/out",
      "debian:bookworm-slim", "bash", "/src/deploy/edge/linux/build-linux.sh", $a.arch, $a.profile, $version)

    Write-Host "==> [linux-$($a.arch)] check in a fresh Debian (nothing installed): the app runs on its own"
    Run docker @("run", "--rm", "--platform", $a.docker, "-v", "${out}:/out:ro", "-v", "${Root}:/src:ro", "debian:bookworm-slim",
      "bash", "/src/deploy/edge/linux/check-app.sh", $a.arch)
  }
  $sh = [IO.File]::ReadAllText((Join-Path $Root "deploy\edge\get-pi.sh")).Replace("`r`n", "`n").Replace("__NETRAIQ_SERVER__", $Server.TrimEnd("/"))
  [IO.File]::WriteAllText((Join-Path $out "install-pi.sh"), $sh, (New-Object Text.UTF8Encoding($false)))
  Remove-Item (Join-Path $out "netraiq-edge.tar.gz") -ErrorAction SilentlyContinue        # the old source package
}

Remove-Item -Recurse -Force $js
Get-ChildItem $out -File | Select-Object Name, @{n = "MB"; e = { [math]::Round($_.Length / 1MB, 2) } }, LastWriteTime
