param([string]$LoaderSource = 'D:\XListCom\EditorUserApp\WebView2Loader.dll')

$ErrorActionPreference = 'Stop'
$signature = Get-AuthenticodeSignature -LiteralPath $LoaderSource
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'Microsoft Corporation') {
    throw 'The existing WebView2 loader must have a valid Microsoft signature.'
}
$loaderDestination = Join-Path $PSScriptRoot 'bin\WebView2Loader.dll'
Copy-Item -LiteralPath $LoaderSource -Destination $loaderDestination
$sourceHash = (Get-FileHash -LiteralPath $LoaderSource -Algorithm SHA256).Hash
if ((Get-FileHash -LiteralPath $loaderDestination -Algorithm SHA256).Hash -ne $sourceHash) {
    throw 'Copied loader hash mismatch.'
}

$info = New-Object System.Diagnostics.ProcessStartInfo
$info.FileName = Join-Path $PSScriptRoot 'bin\native-proof.exe'
$info.Arguments = '--render-probe'
$info.WorkingDirectory = $PSScriptRoot
$info.UseShellExecute = $false
$info.CreateNoWindow = $true
$info.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Hidden
$info.RedirectStandardOutput = $true
$info.RedirectStandardError = $true
$renderProcess = New-Object System.Diagnostics.Process
$renderProcess.StartInfo = $info
try {
    if (-not $renderProcess.Start()) { throw 'Hidden render probe did not start.' }
    if (-not $renderProcess.WaitForExit(45000)) {
        $renderProcess.Kill($true)
        throw 'Hidden render probe timed out; its process tree was stopped.'
    }
    $output = $renderProcess.StandardOutput.ReadToEnd()
    $errors = $renderProcess.StandardError.ReadToEnd()
    $exitCode = $renderProcess.ExitCode
}
finally {
    $renderProcess.Dispose()
}

$utf8 = New-Object Text.UTF8Encoding($false)
$evidenceDirectory = Join-Path $PSScriptRoot 'evidence'
New-Item -ItemType Directory -Path $evidenceDirectory -Force | Out-Null
[IO.File]::WriteAllText((Join-Path $evidenceDirectory 'render-probe.json'), $output, $utf8)
[IO.File]::WriteAllText((Join-Path $evidenceDirectory 'render-probe-stderr.txt'), $errors, $utf8)
$loader = Get-Item -LiteralPath $LoaderSource
$metadata = [ordered]@{
    loader_source    = $LoaderSource
    loader_copy      = $loaderDestination
    signature_status = $signature.Status.ToString()
    signer           = $signature.SignerCertificate.Subject
    loader_version   = $loader.VersionInfo.FileVersion
    sha256           = $sourceHash.ToLowerInvariant()
    probe_exit_code  = $exitCode
}
[IO.File]::WriteAllText((Join-Path $evidenceDirectory 'render-loader.json'), ($metadata | ConvertTo-Json) + [Environment]::NewLine, $utf8)
if ($exitCode -ne 0) { throw "Render probe failed (exit $exitCode): $errors" }
$result = $output | ConvertFrom-Json
if (-not $result.passed -or -not $result.runtimeRenderingVerified -or -not $result.hostHiddenAfterRendering) {
    throw 'Render probe reported an unsuccessful or visible result.'
}
Write-Output ('PASS: hidden WebView2 + JavaScript bridge + WebGL2 readPixels: ' + ($result.browser.pixelRGBA -join ', '))
Write-Output ('Renderer: ' + $result.browser.renderer)
