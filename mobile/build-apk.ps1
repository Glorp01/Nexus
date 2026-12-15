# Builds a signed release APK of Nexus for Android and puts it in mobile\release, where Nexus on your PC
# offers it to linked phones (phone: Settings → Updates).
#
#   .\build-apk.ps1                     build the current version (mobile\version.json)
#   .\build-apk.ps1 -Bump               next version: 1.0.0 → 1.0.1 (build number +1)
#   .\build-apk.ps1 -Bump -Notes "Faster sync","Share photos to Nexus"
#
# Then run `npm run package` in the Nexus folder so the installed PC app carries the new APK.
param(
  [switch]$Bump,
  [string]$Version,
  [string[]]$Notes = @()
)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$utf8 = New-Object System.Text.UTF8Encoding($false) # no BOM: the PC reads these files as JSON

$jdk = (Get-ChildItem "$env:USERPROFILE\.jdks" -Directory -Filter 'jdk-21*' | Select-Object -First 1).FullName
if (-not $jdk) { throw 'JDK 21 not found in ~/.jdks' }
$env:JAVA_HOME = $jdk
$env:ANDROID_HOME = Join-Path $env:LOCALAPPDATA 'Android\Sdk'
$env:Path = "$jdk\bin;$env:Path"
if (-not (Test-Path 'android\keystore.properties')) { throw 'android\keystore.properties is missing: the release signing key is needed so updates install over the old version.' }

$v = Get-Content 'version.json' -Raw | ConvertFrom-Json
if ($Bump -or $Version) {
  $v.versionCode = [int]$v.versionCode + 1
  if ($Version) { $v.versionName = $Version }
  else { $p = $v.versionName.Split('.'); $p[2] = [string]([int]$p[2] + 1); $v.versionName = $p -join '.' }
  [System.IO.File]::WriteAllText((Join-Path $PSScriptRoot 'version.json'), (ConvertTo-Json $v -Compress), $utf8)
}
Write-Output "Building Nexus for Android $($v.versionName) (build $($v.versionCode))"

node build.mjs
if ($LASTEXITCODE) { throw 'Web build failed' }
npx cap sync android
if ($LASTEXITCODE) { throw 'Capacitor sync failed' }

Push-Location android
try {
  .\gradlew.bat assembleRelease --no-daemon --console=plain
  if ($LASTEXITCODE) { throw 'Gradle build failed' }
} finally { Pop-Location }

New-Item -ItemType Directory -Force 'release' | Out-Null
$apk = Join-Path $PSScriptRoot 'release\Nexus.apk'
Copy-Item 'android\app\build\outputs\apk\release\app-release.apk' $apk -Force
$sha = (Get-FileHash $apk -Algorithm SHA256).Hash.ToLower()
$latest = [ordered]@{
  versionName = $v.versionName
  versionCode = [int]$v.versionCode
  file        = 'Nexus.apk'
  sha256      = $sha
  size        = (Get-Item $apk).Length
  builtAt     = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
  notes       = @($Notes)
}
[System.IO.File]::WriteAllText((Join-Path $PSScriptRoot 'release\latest.json'), (ConvertTo-Json $latest), $utf8)
Write-Output "APK ready: $apk ($([math]::Round((Get-Item $apk).Length / 1MB, 1)) MB, sha256 $($sha.Substring(0, 12))...)"
