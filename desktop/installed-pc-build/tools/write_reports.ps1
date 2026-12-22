$sp = "C:\Users\Omfinitive\AppData\Local\Temp\claude\s\235586554634\scratchpad"
$out = "c:\Users\Omfinitive\Downloads\NetraIQ-Work24-data-2026-12-18\demo-reports\week 2026-12-16 to 2026-12-22"
$json = & "$sp\cdp.ps1" "$sp\export_demo.js"
if ($json -like 'EXCEPTION*') { $json; return }
New-Item -ItemType Directory -Force $out | Out-Null
$files = $json | ConvertFrom-Json
$enc = New-Object Text.UTF8Encoding($true)
foreach ($p in $files.PSObject.Properties) { [IO.File]::WriteAllText((Join-Path $out $p.Name), $p.Value, $enc) }
Get-ChildItem $out | Select-Object Name, Length | Format-Table -AutoSize
