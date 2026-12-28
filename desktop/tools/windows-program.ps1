# Fills desktop/src-tauri/program with what the installer carries: PostgreSQL, the server, the
# models and the web app. Run from the repository root after `pnpm build:sotun` and
# `cargo build --release -p sarbast-server`. Needs about 1 GB free; downloads 340 MB once.
param(
  [string]$PgVersion = "18.6-2",
  [string]$Cache = "$env:TEMP\sarbast-pg"
)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$program = "desktop\src-tauri\program"
if (Test-Path $program) { Remove-Item -Recurse -Force $program }
New-Item -ItemType Directory -Force "$program\pg", "$program\web", $Cache | Out-Null

$zip = "$Cache\pg-$PgVersion.zip"
if (-not (Test-Path $zip)) {
  Invoke-WebRequest "https://get.enterprisedb.com/postgresql/postgresql-$PgVersion-windows-x64-binaries.zip" -OutFile $zip
}
# only the server and its tools: no pgAdmin, headers, debug symbols or documentation
tar -xf $zip -C $Cache pgsql/bin pgsql/lib pgsql/share
if ($LASTEXITCODE -ne 0) { throw "could not unpack $zip" }
Copy-Item -Recurse "$Cache\pgsql\*" "$program\pg"
Get-ChildItem -Recurse "$program\pg" -Include *.pdb, *.lib | Remove-Item -Force
foreach ($d in "share\locale", "share\doc", "share\man") {
  if (Test-Path "$program\pg\$d") { Remove-Item -Recurse -Force "$program\pg\$d" }
}

# the Visual C++ runtime next to the programs, so a fresh Windows needs nothing else
foreach ($dll in "vcruntime140.dll", "vcruntime140_1.dll", "msvcp140.dll") {
  Copy-Item "$env:SystemRoot\System32\$dll" "$program\pg\bin"
  Copy-Item "$env:SystemRoot\System32\$dll" $program
}

Copy-Item "server\target\release\sarbast-server.exe" $program
Copy-Item -Recurse "server\apps" "$program\apps"
Copy-Item -Recurse "ui\apps\web\dist-sotun" "$program\web\dist"
Get-ChildItem -Recurse "$program\web" -Include *.map | Remove-Item -Force
"program: {0:N0} MB" -f ((Get-ChildItem -Recurse -File $program | Measure-Object Length -Sum).Sum / 1MB)
