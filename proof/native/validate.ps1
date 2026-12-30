param(
    [string]$GoExecutable = 'D:\Go\bin\go.exe',
    [string]$CompilerDirectory = 'D:\CppQt\Tools\mingw1120_64\bin',
    [switch]$SkipBuild
)

$ErrorActionPreference = 'Stop'
$proofDirectory = $PSScriptRoot
$previousDirectory = Get-Location
$previousEnvironment = @{}
foreach ($key in @('Path', 'CGO_ENABLED', 'CC', 'CXX')) {
    $previousEnvironment[$key] = [Environment]::GetEnvironmentVariable($key, 'Process')
}

try {
    Set-Location -LiteralPath $proofDirectory
    $env:Path = (Split-Path -Parent $GoExecutable) + ';' + $CompilerDirectory + ';' + $env:Path
    $env:CGO_ENABLED = '1'
    $env:CC = Join-Path $CompilerDirectory 'gcc.exe'
    $env:CXX = Join-Path $CompilerDirectory 'g++.exe'
    New-Item -ItemType Directory -Path 'bin', 'evidence' -Force | Out-Null

    if (-not $SkipBuild) {
        & $GoExecutable mod download
        if ($LASTEXITCODE -ne 0) { throw 'Dependency download failed.' }
        & $GoExecutable build -trimpath -ldflags '-H windowsgui' -o '.\bin\native-proof.exe' '.\cmd\desktop'
        if ($LASTEXITCODE -ne 0) { throw 'Native shell build failed.' }
        & $GoExecutable build -trimpath -o '.\bin\mcp-proof.exe' '.\cmd\mcp'
        if ($LASTEXITCODE -ne 0) { throw 'MCP server build failed.' }
    }

    # The default code path does not instantiate WebView or open a window.
    $startInfo = New-Object System.Diagnostics.ProcessStartInfo
    $startInfo.FileName = Join-Path $proofDirectory 'bin\native-proof.exe'
    $startInfo.WorkingDirectory = $proofDirectory
    $startInfo.UseShellExecute = $false
    $startInfo.CreateNoWindow = $true
    $startInfo.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Hidden
    $startInfo.RedirectStandardOutput = $true
    $startInfo.RedirectStandardError = $true
    $nativeProcess = New-Object System.Diagnostics.Process
    $nativeProcess.StartInfo = $startInfo
    try {
        if (-not $nativeProcess.Start()) { throw 'Native probe did not start.' }
        if (-not $nativeProcess.WaitForExit(10000)) {
            $nativeProcess.Kill()
            throw 'Native probe timed out.'
        }
        $nativeOutput = $nativeProcess.StandardOutput.ReadToEnd()
        $nativeError = $nativeProcess.StandardError.ReadToEnd()
        if ($nativeProcess.ExitCode -ne 0 -or $nativeError.Length -ne 0) { throw "Native probe failed: $nativeError" }
    }
    finally {
        $nativeProcess.Dispose()
    }
    $nativeResult = $nativeOutput | ConvertFrom-Json
    if (-not $nativeResult.webviewLinked -or $nativeResult.windowCreated) { throw 'Native probe result is invalid.' }
    [IO.File]::WriteAllText((Join-Path $proofDirectory 'evidence\native-probe.json'), $nativeOutput, (New-Object Text.UTF8Encoding($false)))

    & $GoExecutable run '.\cmd\verify'
    if ($LASTEXITCODE -ne 0) { throw 'STDIO wire protocol verification failed.' }

    $artifacts = @('bin\native-proof.exe', 'bin\mcp-proof.exe') | ForEach-Object {
        $artifact = Get-Item -LiteralPath $_
        [ordered]@{ name = $artifact.Name; bytes = $artifact.Length; sha256 = (Get-FileHash -LiteralPath $artifact.FullName -Algorithm SHA256).Hash.ToLowerInvariant() }
    }
    $renderEvidence = $null
    $renderEvidencePath = Join-Path $proofDirectory 'evidence\render-probe.json'
    if (Test-Path -LiteralPath $renderEvidencePath) {
        $renderEvidence = Get-Content -LiteralPath $renderEvidencePath -Raw | ConvertFrom-Json
    }
    $report = [ordered]@{
        verified_at                    = (Get-Date).ToUniversalTime().ToString('o')
        go_version                     = (& $GoExecutable version)
        compiler_version               = ((& $env:CC --version) | Select-Object -First 1)
        native_build_command           = 'go build -trimpath -ldflags "-H windowsgui" -o .\bin\native-proof.exe .\cmd\desktop'
        mcp_build_command              = 'go build -trimpath -o .\bin\mcp-proof.exe .\cmd\mcp'
        native_probe                   = $nativeResult
        render_probe                   = $renderEvidence
        mcp_protocol                   = '2025-11-25'
        artifacts                      = $artifacts
        reference_project_was_executed = $false
    }
    [IO.File]::WriteAllText((Join-Path $proofDirectory 'evidence\validation-summary.json'), ($report | ConvertTo-Json -Depth 6) + [Environment]::NewLine, (New-Object Text.UTF8Encoding($false)))
    Write-Output 'PASS: native Windows GUI executable links and exits without opening a window; MCP STDIO checks passed.'
}
finally {
    Set-Location -LiteralPath $previousDirectory.Path
    foreach ($key in $previousEnvironment.Keys) {
        [Environment]::SetEnvironmentVariable($key, $previousEnvironment[$key], 'Process')
    }
}
