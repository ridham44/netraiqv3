param([string]$JsFile, [int]$Port = 9333)
$expr = [string][IO.File]::ReadAllText($JsFile)
$t = (Invoke-RestMethod "http://127.0.0.1:$Port/json") | Where-Object { $_.type -eq 'page' } | Select-Object -First 1
$ws = New-Object Net.WebSockets.ClientWebSocket
$ws.ConnectAsync([Uri]$t.webSocketDebuggerUrl, [Threading.CancellationToken]::None).Wait()
$msg = @{ id = 1; method = 'Runtime.evaluate'; params = @{ expression = $expr; awaitPromise = $true; returnByValue = $true } } | ConvertTo-Json -Depth 5 -Compress
$b = [Text.Encoding]::UTF8.GetBytes($msg)
$ws.SendAsync([ArraySegment[byte]]::new($b), 'Text', $true, [Threading.CancellationToken]::None).Wait()
$ms = New-Object IO.MemoryStream; $buf = New-Object byte[] 1048576
do { $r = $ws.ReceiveAsync([ArraySegment[byte]]::new($buf), [Threading.CancellationToken]::None); $r.Wait(); $ms.Write($buf, 0, $r.Result.Count) } until ($r.Result.EndOfMessage)
$ws.Dispose()
$res = [Text.Encoding]::UTF8.GetString($ms.ToArray()) | ConvertFrom-Json
if ($res.result.exceptionDetails) { "EXCEPTION: " + ($res.result.exceptionDetails | ConvertTo-Json -Depth 6 -Compress) } else { $res.result.result.value }
