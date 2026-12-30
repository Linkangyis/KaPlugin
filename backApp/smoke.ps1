param([string]$Executable = (Join-Path (Split-Path -Parent $PSScriptRoot) 'release\KaPluginEditor.exe'))

$ErrorActionPreference = 'Stop'
$static = Join-Path $PSScriptRoot 'testdata\static'
$runDirectory = Join-Path $PSScriptRoot ('test-output\smoke-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $runDirectory -Force | Out-Null
$dataDirectory = Join-Path $runDirectory 'client-data'
$transcript = [Collections.Generic.List[object]]::new()
$checks = [Collections.Generic.List[string]]::new()
$serveProcess = $null
$mcpProcess = $null

function Start-HiddenHost([string[]]$Arguments) {
    $info = [Diagnostics.ProcessStartInfo]::new()
    $info.FileName = $Executable
    foreach ($argument in $Arguments) { $info.ArgumentList.Add($argument) }
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.WindowStyle = [Diagnostics.ProcessWindowStyle]::Hidden
    $info.RedirectStandardInput = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $process = [Diagnostics.Process]::new()
    $process.StartInfo = $info
    if (-not $process.Start()) { throw 'Process did not start.' }
    return $process
}
function Send-MCP($Message) {
    $line = $Message | ConvertTo-Json -Depth 20 -Compress
    $transcript.Add([ordered]@{ direction = 'client_to_server'; message = $Message })
    $mcpProcess.StandardInput.WriteLine($line)
    $mcpProcess.StandardInput.Flush()
}
function Read-MCP([int]$ExpectedID) {
    $read = $mcpProcess.StandardOutput.ReadLineAsync()
    if (-not $read.Wait(10000)) { throw 'MCP response timed out.' }
    if ($null -eq $read.Result) { throw 'MCP stdout closed prematurely.' }
    $message = $read.Result | ConvertFrom-Json -Depth 30
    $transcript.Add([ordered]@{ direction = 'server_to_client'; message = $message })
    if ($message.jsonrpc -ne '2.0' -or $message.id -ne $ExpectedID) { throw 'Invalid JSON-RPC envelope.' }
    return $message
}
function Call-MCP([int]$ID) {
    Send-MCP @{jsonrpc = '2.0'; id = $ID; method = 'tools/call'; params = @{name = 'kap_native_smoke'; arguments = @{value = 21 } } }
}

try {
    $mcpProcess = Start-HiddenHost @('--mcp', '--static-dir', $static, '--data-dir', $dataDirectory)
    Send-MCP @{jsonrpc = '2.0'; id = 1; method = 'initialize'; params = @{protocolVersion = '2025-11-25'; capabilities = @{}; clientInfo = @{name = 'release-smoke'; version = '1' } } }
    $response = Read-MCP 1
    if ($response.result.serverInfo.name -ne 'kaplugin-editor-local') { throw 'Unexpected server identity.' }
    Send-MCP @{jsonrpc = '2.0'; method = 'notifications/initialized' }
    Send-MCP @{jsonrpc = '2.0'; id = 2; method = 'tools/list'; params = @{} }
    $response = Read-MCP 2
    if ($response.result.tools[0].name -ne 'kap_native_smoke') { throw 'Tool catalog mismatch.' }
    $checks.Add('Release EXE initializes and lists tools over STDIO.')
    Call-MCP 3
    $response = Read-MCP 3
    if ($response.result.structuredContent.error.code -ne 'EDITOR_NOT_STARTED') { throw 'Offline mode returned wrong error.' }
    if (Test-Path -LiteralPath $dataDirectory) { throw 'MCP mode created a client data directory.' }
    $checks.Add('No client returns EDITOR_NOT_STARTED without creating data or a window.')

    $serveProcess = Start-HiddenHost @('--serve', '--static-dir', $static, '--data-dir', $dataDirectory)
    $sessionFile = Join-Path $dataDirectory 'session.json'
    $deadline = [DateTime]::UtcNow.AddSeconds(10)
    while (-not (Test-Path -LiteralPath $sessionFile)) {
        if ($serveProcess.HasExited) { throw ('Local host exited: ' + $serveProcess.StandardError.ReadToEnd()) }
        if ([DateTime]::UtcNow -ge $deadline) { throw 'Local host discovery timed out.' }
        Start-Sleep -Milliseconds 50
    }
    $session = Get-Content -LiteralPath $sessionFile -Raw | ConvertFrom-Json
    $headers = @{ Authorization = 'Bearer ' + $session.token }
    Call-MCP 4
    $response = Read-MCP 4
    if ($response.result.structuredContent.error.code -ne 'EDITOR_OFFLINE') { throw 'Disconnected frontend returned wrong error.' }
    $checks.Add('Running host without a frontend returns EDITOR_OFFLINE.')

    $sessionID = [guid]::NewGuid().ToString()
    Invoke-RestMethod -Uri ($session.baseUrl + '/__kap/connect') -Method Post -Headers $headers -ContentType 'application/json' -Body (@{sessionId = $sessionID } | ConvertTo-Json) | Out-Null
    Call-MCP 5
    $poll = Invoke-RestMethod -Uri ($session.baseUrl + '/__kap/poll?sessionId=' + $sessionID) -Headers $headers -TimeoutSec 10
    if ($poll.command.name -ne 'kap_native_smoke' -or $poll.command.arguments.value -ne 21) { throw 'Proxy changed command data.' }
    $body = @{sessionId = $sessionID; id = $poll.command.id; result = @{answer = 42 } } | ConvertTo-Json -Depth 5
    Invoke-RestMethod -Uri ($session.baseUrl + '/__kap/result') -Method Post -Headers $headers -ContentType 'application/json' -Body $body | Out-Null
    $response = Read-MCP 5
    if ($response.result.isError -eq $true -or $response.result.structuredContent.answer -ne 42) { throw 'Frontend result did not reach MCP.' }
    $checks.Add('Release EXE MCP -> authenticated HTTP -> frontend poll/result -> MCP returns structured result.')
    $mcpProcess.StandardInput.Close()
    if (-not $mcpProcess.WaitForExit(10000)) { throw 'MCP did not exit after EOF.' }
    if ($mcpProcess.ExitCode -ne 0 -or $mcpProcess.StandardError.ReadToEnd() -ne '') { throw 'MCP did not exit cleanly.' }
    $checks.Add('MCP EOF exits 0 with empty stderr.')
    $report = [ordered]@{ verifiedAt = [DateTime]::UtcNow.ToString('o'); executable = $Executable; passed = $true; checks = $checks; transcript = $transcript }
    $reportPath = Join-Path $runDirectory 'mcp-release-smoke.json'
    [IO.File]::WriteAllText($reportPath, ($report | ConvertTo-Json -Depth 30), [Text.UTF8Encoding]::new($false))
    Write-Output ('PASS: ' + $checks.Count + ' release checks; evidence ' + $reportPath)
}
finally {
    foreach ($process in @($mcpProcess, $serveProcess)) {
        if ($null -ne $process) { if (-not $process.HasExited) { $process.Kill($true); $process.WaitForExit() }; $process.Dispose() }
    }
    # Only this smoke run's ephemeral discovery token is removed.
    $sessionFile = Join-Path $dataDirectory 'session.json'
    if (Test-Path -LiteralPath $sessionFile) { Remove-Item -LiteralPath $sessionFile }
}
