param([int]$MaxSeconds = 180, [int]$AfterSeconds = 20)
$cores = [Environment]::ProcessorCount
$home2 = "C:\Users\Omfinitive\AppData\Roaming\NetraIQ Offline"
$log = "$home2\slots\cam-c23afba2aa\run.log"
$py = "C:\Users\Omfinitive\AppData\Local\Programs\NetraIQ Offline\resources\python\python.exe"
$q = "import sqlite3,sys; c=sqlite3.connect('file:'+sys.argv[1]+'?mode=ro',uri=True); r=c.execute('select id,at,dir,name from crossings order by rowid desc limit 1').fetchone(); print(r if r else '-')"
$app = { Get-Process | Where-Object { $_.Path -like '*NetraIQ Offline*' } }
$seen = (Get-Content $log).Count
$lastRow = & $py -I -c $q "$home2\netraiq.db"
$prev = @{}; foreach ($p in & $app) { $prev[$p.Id] = $p.TotalProcessorTime.TotalSeconds }
$sw = [Diagnostics.Stopwatch]::StartNew(); $last = 0.0; $stopAt = $null; $mode = 'IDLE'; $rows = @()
"watching... (last saved crossing: $lastRow)"
while ($sw.Elapsed.TotalSeconds -lt $MaxSeconds -and ($null -eq $stopAt -or $sw.Elapsed.TotalSeconds -lt $stopAt)) {
    Start-Sleep 2
    $now = $sw.Elapsed.TotalSeconds; $dt = $now - $last; $last = $now
    $tot = 0.0; $eng = 0.0; $cur = @{}
    foreach ($p in & $app) {
        $c = $p.TotalProcessorTime.TotalSeconds; $cur[$p.Id] = $c
        if ($prev.ContainsKey($p.Id)) { $pct = ($c - $prev[$p.Id]) / $dt / $cores * 100; $tot += $pct; if ($p.Name -eq 'python') { $eng += $pct } }
    }
    $prev = $cur
    $new = Get-Content $log | Select-Object -Skip $seen; $seen += $new.Count
    foreach ($l in $new) {
        if ($l -match 'MODE\s+\w+ -> (\w+)') { $mode = $Matches[1] }
        if ($l -match 'MODE|ENTER|COUNT|FACE|SEEN|LEAVE|PERF|PHOTO|ID track|Traceback|failed') { "   log> $l" }
        if ($null -eq $stopAt -and $l -match 'MODE  IDLE -> ACTIVE|COUNT') { $stopAt = $now + $AfterSeconds; "   (person detected - watching $AfterSeconds s more)" }
    }
    $row = & $py -I -c $q "$home2\netraiq.db"
    if ($row -ne $lastRow) { "{0:HH:mm:ss}  DB   new crossing saved: {1}" -f (Get-Date), $row; $lastRow = $row }
    $rows += [pscustomobject]@{ Mode = $mode; Total = $tot; Engine = $eng }
    "{0:HH:mm:ss}  {1,-6}  NetraIQ {2,5:N1}%  engine {3,5:N1}%" -f (Get-Date), $mode, $tot, $eng
}
foreach ($m in 'ACTIVE', 'IDLE') {
    $s = @($rows | Where-Object Mode -eq $m)
    if ($s.Count) { "{0,-6} {1,3} samples  NetraIQ avg {2,5:N1}% (peak {3,5:N1}%)  engine avg {4,5:N1}%" -f $m, $s.Count, ($s | Measure-Object Total -Average).Average, ($s | Measure-Object Total -Maximum).Maximum, ($s | Measure-Object Engine -Average).Average }
}
if ($null -eq $stopAt) { "nobody came in during $MaxSeconds s" }
