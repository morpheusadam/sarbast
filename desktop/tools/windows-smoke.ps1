# Installs the built installer on this (throw-away) Windows, opens the app, checks the page and the
# bridge, imports a made-up shop, closes it, installs over a running app, and uninstalls. The books
# must survive all of it. It starts from the last release called Sarbast, which must become Zmeryar Desktop in place. Then the older version updates itself to this one from inside the program.
param([Parameter(Mandatory)][string]$Setup, [Parameter(Mandatory)][string]$Older,
  [Parameter(Mandatory)][string]$Released, [string]$Shots = "smoke",
  [string]$Shop = "server/crates/sarbast-import/tests/data/shop-export.jsonl.gz")
$ErrorActionPreference = "Stop"
$books = "$env:LOCALAPPDATA\Sarbast Data"
$dir = "$env:LOCALAPPDATA\Sarbast"
if (Test-Path $books) { throw "this computer already has books in $books; run this on a clean one" }
New-Item -ItemType Directory -Force $Shots | Out-Null
# the webview ignores the environment variable in an elevated session, so the machine policy is set
$policy = "HKLM:\SOFTWARE\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments"
New-Item -Force $policy | Out-Null
Set-ItemProperty $policy -Name "sarbast-desktop.exe" -Value "--remote-debugging-port=9333"

function Install([string]$File = $Setup, [string[]]$Flags = "/S") { $p = Start-Process $File $Flags -PassThru -Wait; if ($p.ExitCode) { throw "installer: $($p.ExitCode)" } }
function Show-State {
  Get-Process sarbast*, postgres, msedgewebview2 -ErrorAction Ignore | Group-Object Name | ForEach-Object { "$($_.Count) x $($_.Name)" }
  Get-NetTCPConnection -State Listen -ErrorAction Ignore | Where-Object { $_.LocalPort -in 8700..8750 -or $_.LocalPort -eq 9333 } | ForEach-Object { "listening: $($_.LocalAddress):$($_.LocalPort)" }
  Get-WinEvent -FilterHashtable @{ LogName = "Application"; Level = 2; StartTime = (Get-Date).AddMinutes(-10) } -ErrorAction Ignore | Select-Object -First 3 | ForEach-Object { $_.Message }
  Get-ChildItem "$books", "$books\logs" -ErrorAction Ignore | ForEach-Object { "$($_.Length) $($_.FullName)" }
  Get-ChildItem "$books\logs\*.log" -ErrorAction Ignore | ForEach-Object { "== $($_.Name)"; Get-Content $_ -Tail 15 }
  Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $m = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  [System.Drawing.Graphics]::FromImage($m).CopyFromScreen(0, 0, 0, 0, $m.Size)
  $m.Save("$((Resolve-Path $Shots).Path)\screen.png")
}
function Open-App {
  $app = Start-Process "$dir\sarbast-desktop.exe" -PassThru
  node desktop/tools/windows-smoke.mjs $Shots | Out-Host
  if ($LASTEXITCODE) {
    "app ended: $($app.HasExited) $($app.ExitCode)" | Out-Host
    Show-State | Out-Host
    throw "the app did not open"
  }
  $app
}
function Test-Shop([string]$File) {
  node desktop/tools/windows-import.mjs $Shots $File | Out-Host
  if ($LASTEXITCODE) { Show-State | Out-Host; throw "the shop did not open" }
}
function Wait-Gone {
  foreach ($i in 1..60) {
    if (-not (Get-Process sarbast-desktop, sarbast-server, postgres -ErrorAction Ignore | Where-Object Path -like "$dir*")) { return }
    Start-Sleep 1
  }
  throw "programs still running after the window closed"
}
function Uninstall {
  Start-Process "$dir\uninstall.exe" "/S" -Wait
  foreach ($i in 1..30) { if (-not (Test-Path "$dir\sarbast-desktop.exe")) { break }; Start-Sleep 1 }
  if (Test-Path "$dir\sarbast-desktop.exe") { throw "not uninstalled" }
}
# What Windows shows of the program: its shortcuts and its line in "Installed apps".
function Test-Name([string]$Want) {
  $links = @("Desktop", "Programs" | ForEach-Object { Get-ChildItem ([Environment]::GetFolderPath($_)) -Filter *.lnk } |
      Where-Object BaseName -in "Sarbast", "Zmeryar Desktop" | ForEach-Object BaseName) -join ", "
  $apps = @(Get-ItemProperty "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*" |
      Where-Object DisplayName -in "Sarbast", "Zmeryar Desktop" | ForEach-Object DisplayName) -join ", "
  $both = if ($Want) { "$Want, $Want" } else { "" }
  if ($links -ne $both -or $apps -ne $Want) { throw "expected the name '$Want'; shortcuts: '$links'; installed apps: '$apps'" }
}
function Backups { @(Get-ChildItem "$books\backups\*.dump").Count }

Install
Test-Name "Zmeryar Desktop"
Uninstall
Test-Name ""
"fresh install: the new name, and nothing left after uninstalling"

Install $Released
Test-Name "Sarbast"
$app = Open-App
Test-Shop $Shop
if (-not $app.CloseMainWindow()) { throw "no window to close" }
Wait-Gone
if ((Backups) -ne 1) { throw "closing made $(Backups) backups, expected 1" }
"closed: one backup, nothing left running"

$null = Open-App
Install $Setup "/S", "/UPDATE"
Wait-Gone
Test-Name "Zmeryar Desktop"
if ((Backups) -ne 2) { throw "updating over a running app made $(Backups) backups, expected 2" }
$app = Open-App
Test-Shop
$null = $app.CloseMainWindow()
Wait-Gone
"updated over a running app: books open again"

Install $Older
$null = Open-App
$before = Backups
node desktop/tools/windows-update.mjs $Shots (Split-Path $Setup) | Out-Host
if ($LASTEXITCODE) { Show-State | Out-Host; throw "the program did not update itself" }
$want = (Get-Content desktop/src-tauri/tauri.conf.json -Raw | ConvertFrom-Json).version
foreach ($i in 1..120) {
  $now = (Get-Item "$dir\sarbast-desktop.exe" -ErrorAction Ignore).VersionInfo.ProductVersion
  if ($now -eq $want -and (Get-Process sarbast-desktop -ErrorAction Ignore)) { break }
  Start-Sleep 1
}
if ($now -ne $want) { Show-State | Out-Host; throw "still version $now after the update, expected $want" }
node desktop/tools/windows-smoke.mjs $Shots | Out-Host
if ($LASTEXITCODE) { Show-State | Out-Host; throw "the program did not open again after the update" }
Test-Shop
if ((Backups) -le $before) { throw "no backup before the update" }
"updated itself from 0.0.1 to $now, opened again, books there"
Get-Process sarbast-desktop | ForEach-Object { $null = $_.CloseMainWindow() }
Wait-Gone

$env:SARBAST_SITE_URL = "http://127.0.0.1:9445"
$app = Open-App
node desktop/tools/windows-site.mjs $Shots | Out-Host
if ($LASTEXITCODE) { Show-State | Out-Host; throw "the sign-up button did not open the site" }
$null = $app.CloseMainWindow()
Wait-Gone

Test-Name "Zmeryar Desktop"
Uninstall
Test-Name ""
if (-not (Test-Path "$books\pg\PG_VERSION")) { throw "uninstalling removed the books" }
"uninstalled: books kept"
