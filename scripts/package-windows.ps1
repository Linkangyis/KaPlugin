#requires -Version 7.0
param([string]$Tag = '')
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Push-Location -LiteralPath $root
try {
    $version = (Get-Content -Raw -LiteralPath package.json | ConvertFrom-Json).version
    if ($version -notmatch '^\d+\.\d+\.\d+$' -or ($Tag -and $Tag -cne "v$version")) {
        throw "Expected v$version, received '$Tag'."
    }
    $client = Get-Content -Raw -LiteralPath 'src/build-info.ts'
    $hostSource = Get-Content -Raw -LiteralPath 'backApp/internal/localapi/types.go'
    $expected = [regex]::Escape($version)
    $clientPattern = '(?m)^export\s+const\s+APP_VERSION\s*=\s*[''"]' + $expected + '[''"]\s*;?\s*$'
    if ($client -cnotmatch $clientPattern -or -not $hostSource.Contains('const AppVersion = "' + $version + '"')) {
        throw 'Frontend and native versions must match package.json.'
    }

    $stage = Join-Path $root 'tmp/portable/KaPluginEditor'
    if (Test-Path -LiteralPath $stage) {
        throw "Staging folder already exists. Move previous output out of $stage before rebuilding."
    }
    $env:CGO_ENABLED = '1'
    & "$root/backApp/build.ps1" -Destination $stage
    if ($LASTEXITCODE -ne 0) { throw 'Windows host build failed.' }
    node scripts/package-client.mjs $stage
    if ($LASTEXITCODE -ne 0) { throw 'Offline client packaging failed.' }
    & "$root/backApp/smoke.ps1" -Executable (Join-Path $stage 'KaPluginEditor.exe')
    node scripts/verify-portable.mjs
    if ($LASTEXITCODE -ne 0) { throw 'Package verification failed.' }

    $output = Join-Path $root 'tmp/artifacts'
    New-Item -Path $output -ItemType Directory -Force | Out-Null
    $name = "KaPluginEditor-v$version-windows-x64.zip"
    $zipPath = Join-Path $output $name
    [IO.Compression.ZipFile]::CreateFromDirectory($stage, $zipPath, [IO.Compression.CompressionLevel]::Fastest, $true)
    $digest = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
    [IO.File]::WriteAllText((Join-Path $output "$name.sha256"), "$digest  $name" + [Environment]::NewLine, [Text.Encoding]::ASCII)
    Write-Output "$digest  $name"
} finally {
    Pop-Location
}
