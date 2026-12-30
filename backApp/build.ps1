param(
    [string]$Destination = 'D:\XListCom\KaPluginUserApp',
    [string]$GoExecutable = (Get-Command go.exe -ErrorAction Stop).Source,
    [string]$CompilerDirectory = $(if ($env:KAP_MINGW_BIN) { $env:KAP_MINGW_BIN } elseif (Test-Path -LiteralPath 'D:\CppQt\Tools\mingw1120_64\bin\gcc.exe') { 'D:\CppQt\Tools\mingw1120_64\bin' } else { Split-Path -Parent (Get-Command gcc.exe -ErrorAction Stop).Source }),
    [string]$LoaderSource = (Join-Path $PSScriptRoot 'vendor-webview2\WebView2Loader.dll'),
    [switch]$SkipTests
)

$ErrorActionPreference = 'Stop'
$projectDirectory = Split-Path -Parent $PSScriptRoot
$outputDirectory = [IO.Path]::GetFullPath($Destination).TrimEnd('\')
$stagingDirectory = [IO.Path]::GetFullPath((Join-Path $projectDirectory 'release')).TrimEnd('\')
$finalDirectory = [IO.Path]::GetFullPath('D:\XListCom\KaPluginUserApp').TrimEnd('\')
$portableDirectory = [IO.Path]::GetFullPath((Join-Path $projectDirectory 'tmp\portable\KaPluginEditor'))
$portable = $outputDirectory -eq $portableDirectory
if (-not ($portable -or $outputDirectory.Equals($stagingDirectory, [StringComparison]::OrdinalIgnoreCase) -or $outputDirectory.Equals($finalDirectory, [StringComparison]::OrdinalIgnoreCase))) { throw 'Invalid application output directory.' }
$appVersion = (Get-Content -Raw -LiteralPath (Join-Path $projectDirectory 'package.json') | ConvertFrom-Json).version
if ($outputDirectory.StartsWith('D:\XListCom\EditorMOX\Ht', [StringComparison]::OrdinalIgnoreCase)) { throw 'The reference project is read only.' }
$previousDirectory = Get-Location
$previousEnvironment = @{}
foreach ($name in @('Path', 'CGO_ENABLED', 'CC', 'CXX')) { $previousEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
$utf8 = New-Object Text.UTF8Encoding($false)

try {
    Set-Location -LiteralPath $PSScriptRoot
    $env:Path = (Split-Path -Parent $GoExecutable) + ';' + $CompilerDirectory + ';' + $env:Path
    $env:CGO_ENABLED = '1'
    $env:CC = Join-Path $CompilerDirectory 'gcc.exe'
    $env:CXX = Join-Path $CompilerDirectory 'g++.exe'
    if ((& $env:CC -dumpmachine) -notmatch '^x86_64-w64-mingw32') { throw 'Set KAP_MINGW_BIN to a 64-bit MinGW-w64 bin directory.' }
    & $GoExecutable mod download
    if ($LASTEXITCODE -ne 0) { throw 'Dependency download failed.' }
    $brandingDirectory = Join-Path $projectDirectory 'assets\branding'
    $iconSource = Join-Path $brandingDirectory 'kaplugin-icon.ico'
    $resourceCompiler = Join-Path $CompilerDirectory 'windres.exe'
    if (-not (Test-Path -LiteralPath $iconSource)) { throw 'Application ICO is missing; regenerate assets/branding/kaplugin-icon.ico with assets/branding/build-icon.mjs first.' }
    & $resourceCompiler '-I' $brandingDirectory '-I' (Join-Path $PSScriptRoot 'cmd\kaplugin') '-i' (Join-Path $PSScriptRoot 'cmd\kaplugin\appicon.rc') '-o' (Join-Path $PSScriptRoot 'cmd\kaplugin\appicon_windows_amd64.syso') '-O' 'coff'
    if ($LASTEXITCODE -ne 0) { throw 'Application icon resource compilation failed.' }
    if (-not $SkipTests) {
        & $GoExecutable test '-timeout' '0' './...'
        if ($LASTEXITCODE -ne 0) { throw 'Go tests failed.' }
    }
    New-Item -ItemType Directory -Path $outputDirectory -Force | Out-Null
    $executable = Join-Path $outputDirectory 'KaPluginEditor.exe'
    & $GoExecutable build -trimpath -ldflags '-H windowsgui -s -w' -o $executable './cmd/kaplugin'
    if ($LASTEXITCODE -ne 0) { throw 'Desktop build failed.' }
    Copy-Item -LiteralPath $iconSource -Destination (Join-Path $outputDirectory 'KaPluginEditor.ico') -Force

    $signature = Get-AuthenticodeSignature -LiteralPath $LoaderSource
    $expectedLoaderHash = 'c66e4a92fdc7a216118e43b7a5024ea2200e8c43f9310bf20d96a0084f82c5bc'
    $loaderHash = (Get-FileHash -LiteralPath $LoaderSource -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'Microsoft Corporation' -or $loaderHash -ne $expectedLoaderHash) {
        throw 'The pinned Microsoft WebView2 Loader 1.0.4191.47 does not match its signature/hash.'
    }
    Copy-Item -Force -LiteralPath $LoaderSource -Destination (Join-Path $outputDirectory 'WebView2Loader.dll')

    $licenseDirectory = Join-Path $outputDirectory 'licenses'
    New-Item -ItemType Directory -Path $licenseDirectory -Force | Out-Null
    $moduleLines = & $GoExecutable list -deps -f '{{if .Module}}{{.Module.Path}}|{{.Module.Version}}|{{.Module.Dir}}{{end}}' './cmd/kaplugin'
    if ($LASTEXITCODE -ne 0) { throw 'Could not list Go module licenses.' }
    $dependencies = @()
    foreach ($line in ($moduleLines | Where-Object { $_ -ne '' } | Sort-Object -Unique)) {
        $fields = $line.Split('|')
        if ($fields.Length -lt 3 -or $fields[1] -eq '') { continue }
        $moduleName = ($fields[0] -replace '[^A-Za-z0-9._-]', '_') + '@' + $fields[1]
        $moduleDirectory = Join-Path $licenseDirectory $moduleName
        New-Item -ItemType Directory -Path $moduleDirectory -Force | Out-Null
        $licenseFiles = Get-ChildItem -LiteralPath $fields[2] -File | Where-Object { $_.Name -match '^(LICENSE|LICENCE|COPYING|NOTICE)(\.|$)' }
        foreach ($license in $licenseFiles) { Copy-Item -Force -LiteralPath $license.FullName -Destination (Join-Path $moduleDirectory $license.Name) }
        if ($fields[0] -eq 'github.com/webview/webview_go') {
            Copy-Item -Force -LiteralPath (Join-Path $fields[2] 'libs\webview\LICENSE') -Destination (Join-Path $moduleDirectory 'webview-LICENSE')
            Copy-Item -Force -LiteralPath (Join-Path $fields[2] 'libs\mswebview2\LICENSE') -Destination (Join-Path $moduleDirectory 'mswebview2-SDK-LICENSE')
        }
        $dependencies += [ordered]@{ module = $fields[0]; version = $fields[1]; licenseDirectory = 'licenses/' + $moduleName }
    }
    $goRoot = & $GoExecutable env GOROOT
    Copy-Item -Force -LiteralPath (Join-Path $goRoot 'LICENSE') -Destination (Join-Path $licenseDirectory 'Go-LICENSE')
    $loaderLicense = Join-Path (Split-Path -Parent $LoaderSource) 'WebView2-LICENSE.txt'
    if (-not (Test-Path -LiteralPath $loaderLicense)) { throw 'WebView2 redistributable license is missing beside the source loader.' }
    Copy-Item -Force -LiteralPath $loaderLicense -Destination (Join-Path $licenseDirectory 'WebView2-LICENSE.txt')

    $commandPath = if ($portable) { 'C:\KaPluginEditor\KaPluginEditor.exe' } else { $executable }
    $config = [ordered]@{ mcpServers = [ordered]@{ kaplugin_editor = [ordered]@{ command = $commandPath; args = @('--mcp') } } }
    [IO.File]::WriteAllText((Join-Path $outputDirectory 'mcp-config.example.json'), ($config | ConvertTo-Json -Depth 5) + [Environment]::NewLine, $utf8)
    $manifest = [ordered]@{
        app = 'KaPluginEditor'; version = $appVersion; builtAt = (Get-Date).ToUniversalTime().ToString('o')
        go = (& $GoExecutable version); platform = 'windows/amd64'; executable = 'KaPluginEditor.exe'
        executableSHA256 = (Get-FileHash -LiteralPath $executable -Algorithm SHA256).Hash.ToLowerInvariant()
        webView2LoaderVersion = '1.0.4191.47'; webView2LoaderSHA256 = $loaderHash; dependencies = $dependencies
    }
    [IO.File]::WriteAllText((Join-Path $outputDirectory 'runtime-manifest.json'), ($manifest | ConvertTo-Json -Depth 6) + [Environment]::NewLine, $utf8)
    $notice = @'
KaPluginEditor — third-party notices

This directory contains the Windows desktop host, its pinned Microsoft WebView2 Loader,
and the Go module license texts in licenses/. Microsoft WebView2 Runtime must be installed
on the target machine. The loader is version 1.0.4191.47, x64, signed by Microsoft.

The desktop window, save and lock integration is adapted from the user's existing local
Go/WebView2 host. This notice does not grant or change a license for the user's project.
Dependency licenses apply to their respective third-party components.

Frontend static assets are built separately into static/. Their dependency notices are
managed by the frontend build. mcp-config.example.json is an example only; the build never
edits any global AI-client or MCP configuration.
'@
    [IO.File]::WriteAllText((Join-Path $outputDirectory 'THIRD-PARTY-NOTICES.txt'), $notice, $utf8)
    Write-Output ('Desktop build ready: ' + $executable)
    if (-not (Test-Path -LiteralPath (Join-Path $outputDirectory 'static\tool-catalog.json'))) {
        Write-Output 'Frontend static/tool-catalog.json is not present yet; copy the separate frontend build before launching.'
    }
}
finally {
    Set-Location -LiteralPath $previousDirectory.Path
    foreach ($name in $previousEnvironment.Keys) { [Environment]::SetEnvironmentVariable($name, $previousEnvironment[$name], 'Process') }
}
