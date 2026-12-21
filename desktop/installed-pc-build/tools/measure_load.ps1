param([int]$Seconds = 20)
$cores = [Environment]::ProcessorCount
$os = Get-CimInstance Win32_OperatingSystem
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
$app = { Get-Process | Where-Object { $_.Path -like '*NetraIQ Offline*' } }
$t0 = @{}; foreach ($p in & $app) { $t0[$p.Id] = $p.TotalProcessorTime.TotalSeconds }
$sw = [Diagnostics.Stopwatch]::StartNew()
$sys0 = (Get-CimInstance Win32_PerfFormattedData_PerfOS_Processor -Filter "Name='_Total'").PercentProcessorTime
$samples = @()
for ($i = 0; $i -lt $Seconds; $i += 2) { Start-Sleep 2; $samples += (Get-CimInstance Win32_PerfFormattedData_PerfOS_Processor -Filter "Name='_Total'").PercentProcessorTime }
$procs = & $app; $elapsed = $sw.Elapsed.TotalSeconds
$rows = foreach ($p in $procs) {
    if (-not $t0.ContainsKey($p.Id)) { continue }
    $cpuPct = ($p.TotalProcessorTime.TotalSeconds - $t0[$p.Id]) / $elapsed / $cores * 100
    $cmd = (Get-CimInstance Win32_Process -Filter "ProcessId=$($p.Id)").CommandLine
    $role = if ($p.Name -eq 'python') { if ($cmd -match 'grab\.py') { 'live view grabber' } else { 'AI engine' } } elseif ($cmd -match '--type=renderer') { 'app window (renderer)' } elseif ($cmd -match '--type=gpu') { 'app GPU process' } elseif ($cmd -match '--type=') { 'app helper' } else { 'app main' }
    [pscustomobject]@{ Process = $role; PID = $p.Id; 'CPU %' = [math]::Round($cpuPct, 1); 'RAM MB' = [math]::Round($p.WorkingSet64 / 1MB) }
}
"CPU: $($cpu.Name.Trim())  ($cores logical cores)"
"RAM: {0:N1} GB total, {1:N1} GB free" -f ($os.TotalVisibleMemorySize / 1MB), ($os.FreePhysicalMemory / 1MB)
"Whole-PC CPU over {0:N0}s: avg {1:N0}%  (samples: {2})" -f $elapsed, (($samples | Measure-Object -Average).Average), ($samples -join ', ')
$rows | Sort-Object 'CPU %' -Descending | Format-Table -AutoSize
"NetraIQ total: {0:N1}% CPU, {1:N0} MB RAM" -f (($rows | Measure-Object 'CPU %' -Sum).Sum), (($rows | Measure-Object 'RAM MB' -Sum).Sum)
