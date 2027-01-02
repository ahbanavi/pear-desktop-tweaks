# Pear Desktop tweaks

My additions to [Pear Desktop](https://github.com/pear-devs/pear-desktop), the YouTube Music app, on Windows. Built and tested with version 3.12.1.

- **Hotkeys:** `Alt+1` and `Alt+2` add the current song to a playlist and like it, `Alt+P` opens the "Save to playlist" window. They work while the app has focus.
- **Sidebar:** playlist covers, and the hotkey playlists stay at the top.
- **Lyrics:** the official [Better Lyrics](https://github.com/better-lyrics/better-lyrics) extension, with word-by-word timing.
- **Casting:** YouTube Music's own cast button works, for Google Cast speakers and TVs on your network. See [Casting](#casting).
- **Theme:** [Dynamic Background](https://github.com/chengggit/YouTube-Music-Dynamic-Theme), plus `dynamic-extras.css`, which gives it the blurred cover of the current song and the lyrics style of its browser version.
- **Speed:** a playlist shows its songs in about 0.9 s instead of 2.2 s, and in 0.2 s when you have just been there. See [Speed](#speed).
- **Offline start:** without internet, the app opens YouTube Music's stored home page with its "Go to downloads" button, instead of Pear's "Internet disconnected?" page.
- **Small things:** YouTube Music's own icon in the taskbar and tray, and no white scrollbars in song menus.

## Install

1. Install Pear Desktop with its `Web-Setup` file, not the portable one. Start it once, sign in, then quit it from its tray icon.
2. Clone this repo to a folder that will stay where it is. The Start menu icon and the theme are read from there.
3. Copy `playlists.example.json` to `playlists.json` and fill in your playlists. The `id` is what follows `list=` in a playlist's link. `Digit1` means `Alt+1`, and you can add more lines.
4. Run `Install hotkeys.cmd`. The first time, it also downloads Better Lyrics.
5. In the app, under **Options > Visual Tweaks > Theme > Import custom CSS file**, select `theme\pear-ytm.css` and `theme\dynamic-extras.css` together.
6. Turn on the plugin **Album Color Theme**, turn off **Synced Lyrics**, and restart the app.

**After an app update**, quit the app and run `Install hotkeys.cmd` again. Until then the app works as usual, without the additions. The theme setting survives updates.

**After changing a file here**, do the same. A change to a theme file only needs an app restart.

**To undo it**, quit the app and run `Remove hotkeys.cmd`.

## How it works

Pear Desktop cannot load scripts or extensions. The installer renames its code, `resources\app.asar`, to `pear-app.asar` and puts a small loader in `resources\app`, which Electron starts instead. The loader adds everything and then starts the original, unchanged code. An update brings back `app.asar`, which Electron prefers, so an update only switches the additions off.

The new name has to contain `app.asar`: the app finds its icons by that text.

| File | What it does |
|---|---|
| `loader.mjs` | Starts first: icons, Better Lyrics, `preload.cjs`, `hotkeys.js`, the offline start, then the app |
| `preload.cjs` | Runs before the page: keeps slow style rules out, remembers pages, hands out playlists in small parts |
| `hotkeys.js` | Runs in the page: hotkeys, sidebar, the cover for the theme, preloading |
| `cast.mjs` | Finds cast devices, connects to one and passes messages along |
| `cast-page.js` | Gives the page the part of Chrome's cast API that YouTube Music uses |
| `playlists.json` | Your playlists and their keys. Not in the repo |
| `install.ps1` | Installs, or removes with `-Remove` |
| `better-lyrics.ps1` | Downloads the extension and checks its hash |
| `theme\` | The theme, its extras, and `paper-strips.css`, an earlier theme of my own that is not in use |

Whether it loaded is in `%APPDATA%\YouTube Music\hotkeys.log`.

## Speed

The same test on one PC: Pear Desktop 3.12.1 with five of its plugins on, first as it comes, then with everything in this repo.

| | Original app | With this repo |
|---|---|---|
| Playlist, first visit | 2.0 to 2.3 s | 0.8 to 1.0 s |
| Playlist, pointed at for 0.3 s first | 1.8 to 2.2 s | 0.6 to 0.7 s |
| Playlist, going back to it | 1.6 to 2.4 s | 0.2 s |
| Home | 1.7 to 2.0 s | 0.2 s |
| Longest freeze, playlist | 1.0 to 1.5 s | 0.1 to 0.2 s |
| App start until the sidebar is there | 2.4 s | 2.5 s |

### Pages

YouTube Music asks for a playlist again at every visit, then builds 100 rows of about 200 elements each in one go.

- **Pages are remembered** for 5 minutes, for playlists and Home. Liking a song or editing a playlist in the app clears them. A change made on another device can take those 5 minutes to show.
- **Pointing at a sidebar entry** loads it, so a click finds it ready.
- **Rows come in small parts:** 14 at first, then 10 at a time as you scroll, through the page's own way of loading more songs.
- **The end of a list is watched by `hotkeys.js`.** The page only loads more once the invisible end marker has been on screen. A fast scroll jumps over it, and then the list stays stuck.

### Style rules

A style rule that starts with a whole-page element and `:has(...)` makes the browser restyle the entire app at every change, over 100 times per opened playlist. There were three:

| Rule | From | Now |
|---|---|---|
| `ytmusic-app:has(ytmusic-player[player-ui-state=FULLSCREEN]) ~ …` | Pear Desktop's In-App Menu plugin | Removed by `preload.cjs`; `hotkeys.js` hides the title bar in full screen |
| `:root:has(#ThemeSong-MainContainer) …` | Better Lyrics, for another extension | Switched off by `preload.cjs` |
| `ytmusic-app-layout:has(ytmusic-search-box[opened])::after` | The theme | Replaced by `loader.mjs`; `hotkeys.js` sets the attribute |

An element stays slow once such a rule has applied to it, so removing one from a running page shows no gain. If the app gets slow after an update, look for a new rule like these first.

## Casting

YouTube Music's page can cast by itself: it shows the button, sends the queue and stays in step with the device. It only needs a browser with Google Cast, which Electron does not have. `cast-page.js` offers the page the same functions as Chrome, and `cast.mjs` does the work behind them.

- Click the cast button at the top right. With one device on the network it connects right away, with more it asks which one. Click it again to stop.
- The device plays the music itself. Pause, skip, volume, jumping and Better Lyrics follow it.
- A device that switches to another input ends the cast. A soundbar on a TV can do that when you change the volume with the TV's remote, so use the slider in the app.

Tested with one device, a Samsung Q800F soundbar.

## Limits

- Hotkeys and covers use YouTube Music's internal page code, so a change there can break them.
- Better Lyrics has no settings button here, and does not update itself: see `better-lyrics.ps1`. Keep it unmodified. [Its terms](https://github.com/better-lyrics/better-lyrics/blob/master/TERMS.md) reserve its lyrics service for the official extension.

## Not mine

- `theme\pear-ytm.css`: Dynamic Background 4.0.1 by chengggit, MIT. The lyrics styles in `dynamic-extras.css` are based on it too.
- `cast-page.js`: adapted from [pear-desktop#4815](https://github.com/pear-devs/pear-desktop/pull/4815) by alpar-t, which builds on [ytmdesktop2](https://github.com/Venipa/ytmdesktop2) by Venipa. MIT.
- The Inter font inside `dynamic-extras.css`: SIL Open Font License.
- `icons\`: YouTube Music's logo, which belongs to Google.

The licence texts are in `licenses\`.
