param([int]$MaxMinutes = 20, [int]$WantActiveSeconds = 90)
# Samples NetraIQ CPU every 5 s and splits it by the engine's mode (ACTIVE = people in view, IDLE = nobody).
$cores = [Environment]::ProcessorCount
$log = "C:\Users\Omfinitive\AppData\Roaming\NetraIQ Offline\slots\cam-c23afba2aa\run.log"
$startLine = (Get-Content $log).Count
$mode = 'IDLE'
$samples = @()
$app = { Get-Process | Where-Object { $_.Path -like '*NetraIQ Offline*' } }
$prev = @{}; foreach ($p in & $app) { $prev[$p.Id] = $p.TotalProcessorTime.TotalSeconds }
$sw = [Diagnostics.Stopwatch]::StartNew(); $last = 0.0; $seen = $startLine
while ($sw.Elapsed.TotalMinutes -lt $MaxMinutes) {
    Start-Sleep 5
    $lines = Get-Content $log | Select-Object -Skip $seen
    $seen += $lines.Count
    foreach ($l in $lines) { if ($l -match 'MODE\s+\w+ -> (\w+)') { $mode = $Matches[1] } }
    $now = $sw.Elapsed.TotalSeconds; $dt = $now - $last; $last = $now
    $eng = 0.0; $tot = 0.0; $cur = @{}
    foreach ($p in & $app) {
        $cpu = $p.TotalProcessorTime.TotalSeconds; $cur[$p.Id] = $cpu
        if ($prev.ContainsKey($p.Id)) {
            $pct = ($cpu - $prev[$p.Id]) / $dt / $cores * 100
            $tot += $pct; if ($p.Name -eq 'python') { $eng += $pct }
        }
    }
    $prev = $cur
    $samples += [pscustomobject]@{ Mode = $mode; Engine = $eng; Total = $tot }
    "{0:HH:mm:ss}  {1,-6}  NetraIQ {2,5:N1}%  engine {3,5:N1}%" -f (Get-Date), $mode, $tot, $eng
    $act = @($samples | Where-Object Mode -eq 'ACTIVE').Count * 5
    if ($act -ge $WantActiveSeconds) { break }
}
$all = Get-Content $log | Select-Object -Skip $startLine
"watched {0:N0} min" -f $sw.Elapsed.TotalMinutes
foreach ($m in 'ACTIVE', 'IDLE') {
    $s = @($samples | Where-Object Mode -eq $m)
    if ($s.Count) {
        "{0,-6} {1,4}s  NetraIQ avg {2,5:N1}% (peak {3,5:N1}%)  engine avg {4,5:N1}%" -f $m, ($s.Count * 5),
            ($s | Measure-Object Total -Average).Average, ($s | Measure-Object Total -Maximum).Maximum, ($s | Measure-Object Engine -Average).Average
    }
}
"--- engine log while watching:"
$all | Where-Object { $_ -match 'PERF|MODE|ENTER|COUNT|NAME|staff|Traceback|failed' } | Select-Object -Last 25
