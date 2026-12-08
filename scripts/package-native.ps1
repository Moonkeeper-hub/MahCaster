param(
  [Parameter(Mandatory)] [string]$OutputDir,
  [Parameter(Mandatory)] [string]$InnoCompiler
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$compiler = (Resolve-Path -LiteralPath $InnoCompiler).Path
$output = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDir)
if($output.TrimEnd('\') -eq $root -or $output.StartsWith(($root+'\'),[StringComparison]::OrdinalIgnoreCase)) {
  throw 'Choose an output directory outside the source repository.'
}
Set-Location $root
$release = Get-Content -Raw 'release.json' | ConvertFrom-Json
if($release.version -notmatch '^\d+\.\d+\.\d+$'){throw 'Invalid release version'}
$package = Get-Content -Raw 'package.json' | ConvertFrom-Json
if($package.version -ne $release.version){throw 'Package and release versions disagree'}
$node = '.deps-stage4/src/node-v24.23.0-win-x64'
$nodeExe = Join-Path $node 'node.exe'
$officialNodeHash = '1a86b01b32f129527aaf4226c334a8f75a0d318fd021c9f05112f3b8bac08c25'
if((Get-FileHash -LiteralPath $nodeExe).Hash -ne $officialNodeHash){throw 'Expected the verified Node.js 24.23.0 x64 runtime'}
$build = 'obs-plugin/build-ninja'
if (!(Select-String -Quiet -LiteralPath "$build/CMakeCache.txt" -Pattern '^MACRA_INTEGRATION_TEST:BOOL=OFF$')) {
  throw 'Packaging requires the release build with MACRA_INTEGRATION_TEST=OFF.'
}
$dll = "$build/macra-broadcast.dll"
$binary = [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes((Resolve-Path $dll).Path))
if(!$binary.Contains($release.buildId)){throw 'DLL and server build IDs disagree'}

$stagingRoot = Join-Path $root '.deps-stage4/package-staging'
$stage = Join-Path $stagingRoot ([guid]::NewGuid().ToString('N'))
$plugin = Join-Path $stage 'macra-broadcast'
$module = Join-Path $plugin 'data'
$web = Join-Path $module 'web'
try {
  foreach($dir in @($output,"$module/runtime","$module/licenses","$module/locale","$web/node_modules","$web/assets")){
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
  }
  Copy-Item -LiteralPath $dll -Destination $plugin
  Copy-Item -LiteralPath $nodeExe -Destination "$module/runtime/node.exe"
  Copy-Item -LiteralPath "$node/LICENSE" -Destination "$module/licenses/Node-LICENSE.txt"
  Copy-Item -LiteralPath 'LICENSE','THIRD_PARTY_NOTICES','ASSET_LICENSES.md','README.md' -Destination $module
  Copy-Item -LiteralPath 'licenses/OBS-Browser-GPL-2.0.txt','licenses/ws-MIT.txt','licenses/Inno-Setup.txt','licenses/FluffyStuff-CC0.txt' -Destination "$module/licenses"
  Copy-Item -LiteralPath 'obs-plugin/locale/en-US.ini','obs-plugin/locale/ru-RU.ini' -Destination "$module/locale"
  Copy-Item -LiteralPath 'public','src' -Destination $web -Recurse
  Copy-Item -LiteralPath 'package.json','package-lock.json','release.json' -Destination $web
  Copy-Item -LiteralPath 'node_modules/ws' -Destination "$web/node_modules" -Recurse

  # Only files listed in the public artwork manifest can enter the package.
  $assets = Get-Content -Raw 'assets/manifest.json' | ConvertFrom-Json
  Copy-Item -LiteralPath 'assets/manifest.json' -Destination "$web/assets/manifest.json"
  foreach($asset in $assets){
    if($asset.file -notmatch '^(?:(?:backgrounds|effects|frames|lettering|silhouettes|winds)/[a-z0-9_.-]+\.(?:png|webp)|tiles/(?:[1-9][mps]|[1-7]z)\.svg)){throw "Invalid asset path: $($asset.file)"}
    $target = Join-Path "$web/assets" $asset.file
    New-Item -ItemType Directory -Force -Path (Split-Path $target -Parent) | Out-Null
    Copy-Item -LiteralPath (Join-Path 'assets' $asset.file) -Destination $target
  }
  foreach($file in @('src/server.js','public/index.html','public/client.js','public/silhouettes.js','node_modules/ws/index.js')){
    if(!(Test-Path -LiteralPath "$web/$file" -PathType Leaf)){throw "Missing package file $file"}
  }

  $zip = Join-Path $output "MahCaster-Portable-v$($release.version)-win-x64.zip"
  $exe = Join-Path $output "MahCaster-Setup-v$($release.version)-win-x64.exe"
  & tar.exe -a -cf $zip -C $stage macra-broadcast
  if($LASTEXITCODE -ne 0){throw 'ZIP creation failed'}
  & $compiler "/DMyAppVersion=$($release.version)" "/DOutputDirectory=$output" "/DStageDirectory=$plugin" 'packaging/macra.iss'
  if($LASTEXITCODE -ne 0){throw 'Inno Setup failed'}
  Get-FileHash -Algorithm SHA256 $exe,$zip |
    ForEach-Object { "$($_.Hash.ToLowerInvariant())  $([IO.Path]::GetFileName($_.Path))" } |
    Set-Content -Encoding Ascii (Join-Path $output 'SHA256SUMS.txt')
} finally {
  if(Test-Path -LiteralPath $stage){
    $resolved = (Resolve-Path -LiteralPath $stage).Path
    if([IO.Path]::GetDirectoryName($resolved) -ne $stagingRoot){throw 'Unsafe staging cleanup path'}
    Remove-Item -LiteralPath $resolved -Recurse -Force
  }
}
){throw "Invalid asset path: $($asset.file)"}
    $target = Join-Path "$web/assets" $asset.file
    New-Item -ItemType Directory -Force -Path (Split-Path $target -Parent) | Out-Null
    Copy-Item -LiteralPath (Join-Path 'assets' $asset.file) -Destination $target
  }
  foreach($file in @('src/server.js','public/index.html','public/client.js','public/silhouettes.js','node_modules/ws/index.js')){
    if(!(Test-Path -LiteralPath "$web/$file" -PathType Leaf)){throw "Missing package file $file"}
  }

  $zip = Join-Path $output "MahCaster-Portable-v$($release.version)-win-x64.zip"
  $exe = Join-Path $output "MahCaster-Setup-v$($release.version)-win-x64.exe"
  & tar.exe -a -cf $zip -C $stage macra-broadcast
  if($LASTEXITCODE -ne 0){throw 'ZIP creation failed'}
  & $compiler "/DMyAppVersion=$($release.version)" "/DOutputDirectory=$output" "/DStageDirectory=$plugin" 'packaging/macra.iss'
  if($LASTEXITCODE -ne 0){throw 'Inno Setup failed'}
  Get-FileHash -Algorithm SHA256 $exe,$zip |
    ForEach-Object { "$($_.Hash.ToLowerInvariant())  $([IO.Path]::GetFileName($_.Path))" } |
    Set-Content -Encoding Ascii (Join-Path $output 'SHA256SUMS.txt')
} finally {
  if(Test-Path -LiteralPath $stage){
    $resolved = (Resolve-Path -LiteralPath $stage).Path
    if([IO.Path]::GetDirectoryName($resolved) -ne $stagingRoot){throw 'Unsafe staging cleanup path'}
    Remove-Item -LiteralPath $resolved -Recurse -Force
  }
}
