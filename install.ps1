# Adds everything in this folder to Pear Desktop, or takes it out with -Remove. Run again after each
# app update.
param([switch]$Remove)
$ErrorActionPreference = 'Stop'
$app = "$env:LOCALAPPDATA\Programs\youtube-music"
$res = "$app\resources"
if (-not (Test-Path "$app\YouTube Music.exe")) { throw "Pear Desktop is not installed in $app" }
if (Get-Process 'YouTube Music' -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$app\*" }) {
    throw 'Pear Desktop is running. Quit it from its tray icon, then run this again.'
}
function Move-Asar($from, $to) {
    foreach ($suffix in '', '.unpacked') {
        if (Test-Path "$res\$from$suffix") {
            if (Test-Path "$res\$to$suffix") { Remove-Item "$res\$to$suffix" -Recurse -Force }
            Rename-Item "$res\$from$suffix" "$to$suffix"
        }
    }
}
function Set-ShortcutIcon($icon) {
    $link = "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\YouTube Music.lnk"
    if (-not (Test-Path $link)) { return }
    $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($link)
    $shortcut.IconLocation = $icon
    $shortcut.Save()
}
if ($Remove) {
    Set-ShortcutIcon "$app\YouTube Music.exe,0"
    if (-not (Test-Path "$res\app.asar")) { Move-Asar 'pear-app.asar' 'app.asar' }
    if (Test-Path "$res\app") { Remove-Item "$res\app" -Recurse -Force }
    'Hotkeys removed. Pear Desktop is back to its original files.'
    return
}
if (-not (Test-Path "$PSScriptRoot\better-lyrics\manifest.json")) { & "$PSScriptRoot\better-lyrics.ps1" }
# app.asar is there on a fresh or updated app; it is already pear-app.asar when only the script changed.
if (Test-Path "$res\app.asar") { Move-Asar 'app.asar' 'pear-app.asar' }
if (-not (Test-Path "$res\pear-app.asar")) { throw 'Neither app.asar nor pear-app.asar found. Reinstall Pear Desktop.' }
if (Test-Path "$res\app") { Remove-Item "$res\app" -Recurse -Force }
New-Item -ItemType Directory "$res\app" | Out-Null
Copy-Item "$PSScriptRoot\loader.mjs", "$PSScriptRoot\preload.cjs", "$PSScriptRoot\hotkeys.js", "$PSScriptRoot\cast.mjs", "$PSScriptRoot\cast-page.js" "$res\app" -Force
if (Test-Path "$PSScriptRoot\playlists.json") { Copy-Item "$PSScriptRoot\playlists.json" "$res\app" }
else { 'No playlists.json yet, so Alt+1 and Alt+2 do nothing. See the README.' }
Copy-Item "$PSScriptRoot\icons", "$PSScriptRoot\better-lyrics" "$res\app" -Recurse -Force
Set-ShortcutIcon "$PSScriptRoot\icons\app.ico,0"
$version = (Get-Item "$app\YouTube Music.exe").VersionInfo.ProductVersion -replace '^(\d+\.\d+\.\d+).*', '$1'
$package = "{`"name`":`"youtube-music`",`"productName`":`"YouTube Music`",`"version`":`"$version`",`"type`":`"module`",`"main`":`"loader.mjs`"}"
[IO.File]::WriteAllText("$res\app\package.json", $package)
"Hotkeys installed for Pear Desktop $version. Start the app as usual."
