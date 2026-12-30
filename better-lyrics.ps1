# Downloads the official Better Lyrics extension into better-lyrics\. install.ps1 runs this when the
# folder is missing. To update: change the version and the hash, delete the folder, install again.
# The hash is on https://github.com/better-lyrics/better-lyrics/releases, next to chrome-v*.zip.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$version = '3.0.2'
$sha256 = '0f03e06a90f950a76013e1660f9d4e116391fd09f6d19467a74a118e7955ad9c'
$target = "$PSScriptRoot\better-lyrics"
$zip = "$env:TEMP\better-lyrics-$version.zip"

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
Invoke-WebRequest "https://github.com/better-lyrics/better-lyrics/releases/download/v$version/chrome-v$version.zip" -OutFile $zip -UseBasicParsing
try {
    if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne $sha256) { throw "Better Lyrics $version does not match its expected hash." }
    if (Test-Path $target) { Remove-Item $target -Recurse -Force }
    Expand-Archive $zip $target
} finally {
    Remove-Item $zip -Force
}
"Better Lyrics $version downloaded."
