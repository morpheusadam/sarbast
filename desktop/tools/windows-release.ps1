# Moves the built installer to -To and writes latest.json, the file the installed programs look at.
param([Parameter(Mandatory)][string]$From, [Parameter(Mandatory)][string]$To)
$ErrorActionPreference = "Stop"
$setup = @(Get-ChildItem "$From/*-setup.exe")
if ($setup.Count -ne 1) { throw "expected one installer, found $($setup.Count)" }
$signature = Get-Content "$($setup[0].FullName).sig" -Raw
$name = $setup[0].Name -replace "^Sarbast_", "Zmeryar-Desktop_"
New-Item -ItemType Directory -Force $To | Out-Null
Move-Item $setup[0].FullName "$To/$name"
Remove-Item "$($setup[0].FullName).sig"
$version = (Get-Content "$PSScriptRoot/../src-tauri/tauri.conf.json" -Raw | ConvertFrom-Json).version
$news = (Get-Content "$PSScriptRoot/../../ui/packages/shell/src/changelog.generated.json" -Raw | ConvertFrom-Json)[0]
[ordered]@{
  version   = $version
  notes     = (@($news.summary) + @($news.items | ForEach-Object { "- $_" })) -join "`n"
  pub_date  = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
  platforms = @{ "windows-x86_64" = @{
    signature = $signature.Trim()
    url       = "https://github.com/morpheusadam/sarbast/releases/download/v$version/$name"
  } }
} | ConvertTo-Json -Depth 5 | Set-Content "$To/latest.json" -Encoding utf8NoBOM
