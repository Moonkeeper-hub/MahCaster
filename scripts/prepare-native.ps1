param(
  [Parameter(Mandatory)] [string]$ObsRoot,
  [Parameter(Mandatory)] [string]$VsRoot,
  [string]$ArchiveCache,
  [switch]$SkipRuntime
)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
$root = (Get-Location).Path
if ((Get-Item (Join-Path $ObsRoot 'bin/64bit/obs64.exe')).VersionInfo.FileVersion -notmatch '^33\.0\.3') { throw 'OBS 33.0.3 is required.' }
if (-not (Test-Path "$VsRoot/VC/Auxiliary/Build/vcvars64.bat")) { throw 'Visual Studio C++ tools are required.' }
New-Item -ItemType Directory -Force '.deps-stage4/downloads','.deps-stage4/src','.deps-stage4/qt' | Out-Null
$archives = @(
  @('obs-33.0.3.zip','https://github.com/obsproject/obs-studio/archive/refs/tags/33.0.3.zip','85a9d6d3dcdb6c972a445e8f0b3c03e1db9d914e9666c3a94bf0a15df4cadce7'),
  @('obs-browser.zip','https://github.com/obsproject/obs-browser/archive/08a0ada1d77b7003735823ff07cf1be1fb427ac1.zip','118330cfdfac4a0b0c7681efddbe6814d7fa3a1746abf6570a1b92296d63e0ec'),
  @('qt.zip','https://github.com/obsproject/obs-deps/releases/download/2026-10-23/windows-deps-qt6-2026-10-23-x64.zip','78cd7a138464bb6edcdd3b85fcd63a5a7c69e369629963f3bc395bab74fb3f47'),
  @('node-24.23.0.zip','https://nodejs.org/dist/v24.23.0/node-v24.23.0-win-x64.zip','7f8cb5585b380e593928948c25f94dedea987f5f5a8d51fbbf3b2a1511cc8772')
)
foreach($a in $archives) {
  if($SkipRuntime -and $a[0] -eq 'node-24.23.0.zip'){continue}
  $file = Join-Path $root ".deps-stage4/downloads/$($a[0])"
  if($ArchiveCache -and !(Test-Path -LiteralPath $file)) {
    $cached = Join-Path $ArchiveCache $a[0]
    if(Test-Path -LiteralPath $cached -PathType Leaf){Copy-Item -LiteralPath $cached -Destination $file}
  }
  if(!(Test-Path -LiteralPath $file)) { & curl.exe -fL --retry 2 -o $file $a[1]; if($LASTEXITCODE -ne 0){throw "Download failed: $($a[1])"} }
  if((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant() -ne $a[2]) { throw "SHA256 mismatch: $file" }
}
function Expand-Dependency([string]$Archive, [string]$Directory, [string]$Marker, [switch]$WindowsZip) {
  $stamp = "$Archive.unpacked"
  if(!(Test-Path -LiteralPath $Marker -PathType Leaf) -or !(Test-Path -LiteralPath $stamp -PathType Leaf)) {
    if($WindowsZip){Expand-Archive -LiteralPath $Archive -DestinationPath $Directory -Force}
    else {
      & tar.exe -xf $Archive -C $Directory
      if($LASTEXITCODE -ne 0){throw "Could not extract $Archive"}
    }
    if(!(Test-Path -LiteralPath $Marker -PathType Leaf)){throw "Expected file missing after extracting $Archive"}
    New-Item -ItemType File -Force -Path $stamp | Out-Null
  }
}
Expand-Dependency '.deps-stage4/downloads/obs-33.0.3.zip' '.deps-stage4/src' '.deps-stage4/src/obs-studio-33.0.3/libobs/obs.h' -WindowsZip
Expand-Dependency '.deps-stage4/downloads/obs-browser.zip' '.deps-stage4/src' '.deps-stage4/src/obs-browser-08a0ada1d77b7003735823ff07cf1be1fb427ac1/panel/browser-panel.hpp' -WindowsZip
Expand-Dependency '.deps-stage4/downloads/qt.zip' '.deps-stage4/qt' '.deps-stage4/qt/lib/cmake/Qt6/Qt6Config.cmake'
if(!$SkipRuntime){Expand-Dependency '.deps-stage4/downloads/node-24.23.0.zip' '.deps-stage4/src' '.deps-stage4/src/node-v24.23.0-win-x64/node.exe'}
$vcvars = Join-Path $VsRoot 'VC/Auxiliary/Build/vcvars64.bat'
foreach($pair in @(@('obs','obs.dll'),@('obs-frontend-api','obs-frontend-api.dll'))) {
  $dll = Join-Path $ObsRoot "bin/64bit/$($pair[1])"
  $list = Join-Path $root ".deps-stage4/$($pair[0])-exports.txt"
  $definition = Join-Path $root ".deps-stage4/$($pair[0]).def"
  $import = Join-Path $root ".deps-stage4/$($pair[0]).lib"
  $batch = Join-Path $root '.deps-stage4/native-tools.cmd'
  @('@echo off',"call `"$vcvars`" 10.0.26100.0 -vcvars_ver=14.44 >nul || exit /b 1", "dumpbin /exports `"$dll`" > `"$list`"") | Set-Content -Encoding Ascii $batch
  & cmd.exe /d /c $batch
  if($LASTEXITCODE -ne 0){throw "dumpbin failed: $dll"}
  $names = @(Get-Content $list | ForEach-Object { if($_ -match '^\s*\d+\s+[0-9A-Fa-f]+\s+[0-9A-Fa-f]+\s+(\w+)'){$Matches[1]} })
  if($names.Count -lt 20){throw "Could not read exports from $dll"}
  @("LIBRARY $($pair[1])",'EXPORTS') + $names | Set-Content -Encoding Ascii $definition
  @('@echo off',"call `"$vcvars`" 10.0.26100.0 -vcvars_ver=14.44 >nul || exit /b 1", "lib /nologo /machine:x64 /def:`"$definition`" /out:`"$import`"") | Set-Content -Encoding Ascii $batch
  & cmd.exe /d /c $batch
  if($LASTEXITCODE -ne 0){throw "Import library creation failed: $dll"}
}
Write-Host 'Native dependencies prepared. Set MACRA_VS_ROOT to the Visual Studio installation path.'
