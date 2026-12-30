param([string]$Destination = 'D:\XListCom\KaPluginUserApp')
$ErrorActionPreference = 'Stop'
$taskProjectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
Push-Location -LiteralPath $taskProjectRoot
try {
    npm run catalog
    if ($LASTEXITCODE -ne 0) { throw 'Tool catalog generation failed.' }
    npm test
    if ($LASTEXITCODE -ne 0) { throw 'Product regression tests failed.' }
    npm run build
    if ($LASTEXITCODE -ne 0) { throw 'Frontend build failed.' }
    node scripts/package-client.mjs $Destination
    if ($LASTEXITCODE -ne 0) { throw 'Frontend packaging failed.' }
    & .\backApp\build.ps1 -Destination $Destination
    if ($LASTEXITCODE -ne 0) { throw 'Desktop build failed.' }
    Write-Output "KaPlugin Editor published at $Destination"
}
finally { Pop-Location }
