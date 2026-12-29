# Luma

> The web, calmly under the moon.

Luma is a private, open-source Chromium browser for Windows, macOS and Linux — in the spirit of
[Helium](https://github.com/imputnet/helium): no bloat, no noise, ad and tracker blocking built in,
and nothing phoning home. It wears the same night-sky design as
[MoonDisk](https://github.com/Luna-OS/MoonDisk) and [MoonTask](https://github.com/Luna-OS/Moon-Task).

Luma was called **Moon Browser** until version 0.1.35. Copies installed under the old name
update to Luma by themselves and keep their profile — bookmarks, history, logins, extensions —
and their place as the default browser.

![The new tab page: today's moon phase, the time and a search box](docs/screenshots/new-tab.png)

![Split view: two tabs side by side](docs/screenshots/split-view.png)

![The menu, drawn over the page](docs/screenshots/menu.png)

## Features

- **Perplexity search** by default — answers instead of a list of links. DuckDuckGo, Startpage,
  Brave Search, Kagi, Ecosia, Qwant, Google, Bing or your own engine are one click away.
- **Bangs** straight from the address bar, like Helium's native bangs: `!w moon` searches
  Wikipedia, `!yt` YouTube, `!gh` GitHub, `!p` Perplexity — 60 of them, resolved locally.
- **Luma Shield** — ads and trackers blocked with uBlock Origin's filter lists, EasyList,
  EasyPrivacy, Peter Lowe's list and HaGeZi's Multi PRO list (no "acceptable ads" exceptions),
  including cosmetic filters
  and scriptlets, on Brave's fast adblock-rust engine. Optional cookie-banner and annoyance lists.
  One click switches it off per site.
- **Hide any part of a page** — right-click → *Hide this part of the page…* marks what is under
  the pointer (*Larger* and *Smaller* adjust it), and it stays away on every visit. Luma Shield's
  panel shows it again. In Luma for Android: *Hide Part of Page* in the menu.
- **Import from Comet** — bookmarks (with their folders, just as they were) and history from
  Comet, Chrome, Brave, Edge, Helium, Vivaldi or any other Chromium browser, and from Zen, Firefox
  and other Firefox-based browsers, read directly from its profile folder — Chrome's bookmarks
  saved in your Google Account included; passwords straight from Zen and Firefox, or from the
  CSV file Chrome, Comet and Helium export
- **Chrome extensions** from the Chrome Web Store — your password manager (NordPass, Bitwarden,
  1Password, …) with its toolbar button and pop-up, and side-panel extensions like Claude. The
  puzzle button lists them like Chrome does (*Full access* / *No access needed* on the current
  site), pins them to the toolbar and opens their options. Claude takes screenshots, downloads its
  GIFs and talks to Claude Desktop and Claude Code (native messaging, through the apps registered
  for Chrome). Before an extension is added, Luma shows
  what it will be able to do; `moon://extensions` switches them off, removes them
  and shows their issues (repeats counted once, noise left out), and repairs an extension whose files got damaged.
- **Luma AI — bring your own assistant** — the ✦ button (or `Ctrl Shift A`) opens a panel next to
  the page with the assistant you choose: Claude, ChatGPT, Gemini, Perplexity, Le Chat, or any
  other with a website (*Settings → Luma AI*; one running on your own computer works too). It is
  the assistant's own site, so you sign in with your own account — Claude with your Claude
  subscription, without the extension — and the sign-in is the one your tabs have. *Send page*
  (`Ctrl Shift M`) puts the page's title, address and the text you selected into the message box;
  sending it stays up to you. Luma has no AI of its own and sends nothing anywhere by itself.
- **Claude that acts in your tabs** (optional) — "Claude (API key)" in the same panel is Luma's
  own chat: it reads the page you're on and, when you allow it, clicks, types and opens pages —
  and tidies your tabs: sorts them into named, coloured groups, moves them and closes the ones
  you are done with (never the window's last one).
  Every action is shown first (*Allow once* / *Allow for this chat* / *Don't allow*; typing into
  password and payment fields always asks, and what is in them is never read), pages are treated
  as untrusted, and it stays out of private windows and Luma's own pages. It needs an
  [Anthropic API key](https://platform.claude.com/settings/keys): Anthropic lets a Claude
  subscription sign in only on claude.ai and in its own apps, not in other apps. The key is kept
  encrypted by your system's keyring and goes to Anthropic only.
- **Claude Code and the Claude app can use Luma** — no API key needed: with *Settings → Luma AI →
  Let Claude Code and the Claude app use Luma*, Luma runs a small MCP server on your own computer
  (127.0.0.1 only, with a key). Copy the one-line `claude mcp add …` command (or the snippet for
  the Claude desktop app) from Settings, sign in to Claude Code or the Claude app with your own
  Claude subscription as usual, and ask it to work in Luma: it lists, reads and screenshots your
  tabs, clicks, types and opens pages — with the same questions before it acts, never in private
  windows or on Luma's own pages. Luma never sees your Claude account.
- **Developer mode** on `moon://extensions` — load your own extension from a folder (*Load
  unpacked*), reload it after changes, see its ID and errors
- **Updates without reinstalling** — Luma downloads a new version in the background; one
  click on *Update* installs it over the old one and brings your tabs back — on macOS too
- **Default browser in one click** — from the new tab page, the menu or *Settings → System*
- **Signing in to Google works** — Google turns away browsers that look like an app with a
  browser built in ("This browser or app may not be secure"). Luma gives pages Chrome's
  whole `window.chrome` and says the same Chromium everywhere: in its user agent, its client
  hints and to scripts. "Sign in with Google" on other sites opens Google's pop-up
- **Tab groups** like Chrome's — right-click a tab → *Add tab to new group*, give the group a
  name and a colour, click its label to collapse it, drag tabs in and out, drag the label to move
  the whole group, or right-click it to move the group to a window of its own. Extensions can use them through `chrome.tabGroups`.
- **Tabs on the left or right** — or at the top, as you like (*Settings → Appearance → Tabs*, or
  right-click a tab). On the side, the bar holds everything: back, forward and reload, the address
  bar, pinned tabs as tiles, groups as folders, and the other buttons at its foot; pages sit beside
  it as cards with round corners, on a night sky with a soft glow and a few stars. Narrow the bar
  to just the icons with the button at its top.
- **Continue where you left off** — your tabs and tab groups come back after a restart, an update
  or a crash, and when you closed every window and click Luma's icon or a link in another app
  (switch it off under *Settings → Tabs & startup*). A window you close, or one that wasn't
  brought back, stays under *Recently closed* with all its tabs, after a restart too: `Ctrl/Cmd +
  Shift + T` opens it again. Workspaces stay in any case, with their names and tabs
- **Split view** — two tabs side by side, with a divider to resize
- **Perplexity in Luma's look** — the night sky and lavender instead of teal, and **Axo**, Moon
  Code's pixel axolotl, sitting on the search box: it introduces itself, shows how the search works and
  has tips when you click it (*Settings → Search* switches it off). On an answer, Axo sits beside it
  and says it — the answer becomes its speech bubble — and follows you through the conversation
- **YouTube in Luma's look** (optional, *Settings → Appearance*) — the night sky on YouTube and YouTube Music, a
  glowing moon on the progress bar and a sparkle on the volume slider
- **MoonTok, Luma's TikTok mod** (*Settings → TikTok*). It changes only how tiktok.com looks
  and how light it runs. Sign-in, For You, Following, search, likes, comments, sharing,
  messages, profiles, upload and Live all work as before.
  - Four themes on CSS variables:
    - *Moon*: MoonTube's night and lavender.
    - *AMOLED*: pure black.
    - *Clean Light*.
    - *Original*: TikTok's own look, with the fixes still on.
  - You pick the theme in the settings or with the moon at the bottom left of TikTok. It
    applies at once, without a reload.
  - Videos far out of view are paused.
  - Optional fixes, each on its own switch:
    - no animations or blur
    - hide "Get the app" and its pop-ups
    - hide banners
    - hide coin promotions
    - hide sidebar suggestions
    - a desktop layout with the comments beside the video
  - Shortcuts: ↑/↓ next or previous video, L like, M mute, C comments.
- **Netflix, Disney+, Prime Video and Spotify** play: protected (DRM) content works with
  Google's Widevine module, through castLabs' Electron for Content Security. *Settings → System*
  switches it off, as well as hardware acceleration
- **WebGPU** for 3D sites and games where Chromium offers it (Windows, macOS). *Settings →
  System → WebGPU on every graphics card* also turns it on for graphics cards Chromium doesn't
  allow yet, and on Linux
- **Sleeping tabs** — tabs you haven't looked at for a while give their memory back and wake up
  when you return
- **Address bar** with suggestions from your history, bookmarks and open tabs, and inline
  completion — suggestions never leave your computer
- **Private windows** with their own in-memory session, wiped when the last one closes
- Tabs you can pin, mute, duplicate, drag around and reopen after closing
- A quiet taskbar icon: sites can't put their unread counts on it (`navigator.setAppBadge` does
  nothing, as in Chrome for sites that aren't installed apps)
- **Bookmarks with folders** — on the bookmarks bar a folder opens as a menu (folders inside
  it too); the star (`Ctrl D`) names a bookmark and puts it in a folder, or in a new one;
  `moon://bookmarks` sorts them, and a right-click on the bar opens a folder's bookmarks all at
  once, renames it or moves things to another folder. Folders hold folders: *New folder in …*
  in a folder's menu, its right-click menu, the star's editor (`+`) and on `moon://bookmarks`. Show the bar or not — your choice: in the menu, on
  `moon://bookmarks`, in the star's editor, with a right-click on the bar or with `Ctrl Shift B`
- **Bookmarks as a file** — `moon://bookmarks` imports the HTML file every browser exports, and
  exports one itself
- **What's playing, one click away** — when another tab plays sound or video, a button in the
  toolbar pauses it, mutes it or takes you there
- **Pages to take along** — save one as a PDF, show its address as a QR code for your phone, copy
  it without tracking, or copy a link straight to the passage you selected
- History of visited pages and of searches (History → Pages / Searches), downloads, find in page, zoom per site, print, full screen, developer tools
- **Night and day themes** (or follow the system); websites follow along when they support dark
  mode
- A new tab page with the **real moon phase** of today

![Settings: importing from Comet](docs/screenshots/settings-import.png)

## Privacy and security

Luma is built to be safe by default. See [SECURITY.md](SECURITY.md) for the details.

- **No telemetry, no accounts, no server.** Sync goes from your phone to your computer directly,
  end-to-end encrypted, in the same Wi-Fi. Luma only goes online for the pages you open,
  to refresh its filter lists every few days and to look for a new release on GitHub (every few
  hours; *Settings → Updates* switches it off). Installed extensions are kept up to date from the
  Chrome Web Store. Even Chromium's spell-check dictionaries are not fetched from Google unless
  you switch spell checking on (Linux). The Widevine module for protected content (Netflix and
  the like) comes from Google and is kept up to date from there, unless you switch protected
  content off. Luma AI is off until you open it: a web assistant is a page like any other, and
  "Claude (API key)" talks to Anthropic's API only, with your key, when you send it a message.
- **HTTPS first** — every site is tried over HTTPS; if a site has no working HTTPS, or sends you
  back to HTTP, Luma warns before loading it insecurely. Nothing is downgraded silently.
- **Dangerous pages are stopped** before they load: sites on the malware and scam lists get a
  warning page instead (like uBlock Origin's strict blocking). Ad and tracker servers are blocked
  inside pages, so a link through one still opens.
- **Third-party cookies blocked**, **Global Privacy Control** sent, **tracking parameters**
  (`utm_…`, `fbclid`, `gclid`, …) removed from links, **WebRTC** can't reveal your local IP,
  **secure DNS** (DNS over HTTPS, with Quad9, Mullvad or Cloudflare to choose) — or **your own
  DNS server**, named as you like: a Pi-hole or Unbound at home or one in Netbird or Tailscale
  by IP address and port (`100.64.0.53:5335`), or any DNS-over-HTTPS address
  (*Settings → Privacy & Shield → Your DNS servers*).
- **Permissions are asked for** — camera, microphone, location, notifications, clipboard,
  opening other apps and pop-ups without a click. Until you've answered, sites see "not asked
  yet" (as in Chrome), not "blocked", so they ask. USB, serial, HID and Bluetooth access are
  refused. The site icon in the address bar shows a site's permissions and changes them (allow,
  block, or ask again), with a dot when something was blocked because of an earlier answer; if
  Windows or macOS keeps Luma from the camera or microphone, Luma says where to switch it on.
  Local files can ask too.
- **Downloads** — programs and scripts are held under a harmless name (`Unconfirmed ….crdownload`)
  until you choose *Keep anyway*. On Windows every download gets the Mark of the Web, so
  SmartScreen checks it; on macOS the quarantine mark, so Gatekeeper checks apps before they
  first open.
- **Questions in Luma's own dialogs** — adding or removing an extension, its requests
  for more access, program downloads, *Leave site?* and a page's `alert()`, `confirm()` and
  `prompt()` are asked in the night-sky look over the window, not in the system's message box.
  A page that keeps asking can be stopped (*Don't let this page show more dialogs*).
- **Sandboxed everything** — every page, Luma's own pages and the browser UI run in
  Chromium's sandbox with context isolation; web pages can't reach the internal API or the
  `moon://` pages, and every IPC message is checked for who sent it.
- **Security updates on their own** — Chromium's security fixes (the ones Chrome and Helium
  ship) reach Luma through Electron's patch releases. Every six hours a workflow looks
  for one, runs every test with it and, if they all pass, releases the next version; your copy
  then updates itself.
- **Hardened app** — Electron fuses are flipped in the shipped binary: no running as Node.js,
  no `--inspect`, no `NODE_OPTIONS`, only the integrity-checked `app.asar` is loaded, and
  **cookies are encrypted on disk** with the system's key store.
- **Saved passwords stay on your computer** — encrypted with the system's key store (Windows'
  DPAPI, the macOS Keychain, the Linux keyring), never synced anywhere, and filled only into
  the site they belong to. Prefer a password manager? Its extension (NordPass, Bitwarden,
  1Password, …) works too, and *Settings → Passwords* can switch Luma's own off. Luma offers a
  strong password when you sign up, finds weak, reused and (on request) leaked ones, and asks
  "Is it you?" before showing one.
- **Two-factor codes and passkeys** (`moon://authenticator`) — a site's setup QR code is added in
  one click, and its codes fill in by themselves. Import from Google Authenticator, Proton
  Authenticator and Aegis. Sealed with a passphrase only you know; an encrypted backup opens on
  another computer or in Luma for Android. Passkeys use Windows Hello on Windows and Luma's own
  vault (with Touch ID) on macOS and Linux.
- **Extensions only with your OK** — each one shows its permissions before it is added, only
  comes from the Chrome Web Store, and never runs in private windows.
- Optional: delete cookies and site data every time Luma closes.

## Keyboard

| Keys                              | Action                                |
|-----------------------------------|---------------------------------------|
| `Ctrl T` / `Ctrl W`               | New tab / close tab                   |
| `Ctrl Shift T`                    | Reopen the last closed tab            |
| `Ctrl Tab` / `Ctrl Shift Tab`     | Next / previous tab                   |
| `Ctrl 1` … `Ctrl 8`, `Ctrl 9`     | Go to tab 1 … 8, to the last tab      |
| `Ctrl L`, `Alt D`, `F6`           | Address bar                           |
| `Alt Enter` in the address bar    | Open in a new tab                     |
| `Ctrl N` / `Ctrl Shift N`         | New window / new private window       |
| `Alt ←` / `Alt →`                 | Back / forward                        |
| `Ctrl R`, `F5` / `Ctrl Shift R`   | Reload / reload without cache         |
| `Ctrl F`, `F3` / `Shift F3`       | Find in page / next / previous match  |
| `Ctrl D`                          | Bookmark this page (name, folder)     |
| `Ctrl H` / `Ctrl J` / `Ctrl Shift O` | History / downloads / bookmarks    |
| `Ctrl Shift B`                    | Show or hide the bookmarks bar        |
| `Ctrl Shift A` / `Ctrl Shift M`   | Luma AI panel / send it this page     |
| `Ctrl +` / `Ctrl -` / `Ctrl 0`    | Zoom in / out / reset                 |
| `Ctrl ,`                          | Settings                              |
| `Ctrl Shift Delete`               | Clear browsing data                   |
| `F11` / `F12`                     | Full screen / developer tools         |
| `Ctrl Shift Q`                    | Quit                                  |

On a Mac, `⌘` takes the place of `Ctrl`, and Chrome's Mac keys work: `⌘ [` / `⌘ ]` back and
forward, `⌘ ⇧ [` / `⌘ ⇧ ]` or `⌘ ⌥ ←` / `⌘ ⌥ →` previous and next tab, `⌘ Y` history,
`⌥ ⌘ B` bookmarks, `⇧ ⌘ J` downloads, `⌃ ⌘ F` full screen, `⌥ ⌘ I` developer tools, `⌘ Q`
quit. The menu bar has them all; `⌘ H` hides Luma, as in every Mac app.

## Installation

Installers for **Windows** (`.exe`, x64; runs on ARM64 through Windows' emulation), **macOS**
(`.dmg`, for Apple Silicon and for Intel Macs) and **Linux** (`.AppImage`, `.deb`, `.rpm`) are
published on the [Releases](https://github.com/Luna-OS/Moon-Browser/releases) page.
**Android** gets an APK there too (`Luma-Android-<version>.apk`, Android 10 or newer). It can become your
default browser; see [android/README.md](android/README.md). The **iPhone and iPad** version
comes through TestFlight; see [ios/README.md](ios/README.md).

- **Windows:** run **Luma Setup** (`luma-<version>-setup-x64.exe`) — in Luma's own look
  (the night sky of the new tab page, cards and switches as in its settings), the moon waxes
  from new to full and Luma's satellite travels once around its orbit while Luma installs, in German, English, Spanish or
  French. It installs for your user account, needs no administrator rights, lets you choose
  the folder, a desktop shortcut and whether Luma should become your default browser, and
  updates an installed Luma in place. Underneath it runs the classic installer
  (`luma-<version>-win-x64.exe`, also on the Releases page), so the browser registration, the
  uninstaller (*Settings → Apps*) and updates are the same either way. Luma registers itself
  as a web browser; *Make default* (new tab page, menu or settings) opens Windows' *Default
  apps* with Luma preselected.
- **macOS** (13 Ventura or newer): open the `.dmg` for your Mac — `arm64` for Apple Silicon
  (M1 and later), `x64` for Intel — and drag Luma into *Applications*. *Make default*
  asks macOS, which then asks you to confirm.
- **Linux:** install the `.deb` or `.rpm`, or make the `.AppImage` executable and start it.
  On Ubuntu 24.04 and newer, prefer the `.deb`: it sets up Chromium's sandbox helper, which the
  AppImage can't.

The builds are not code-signed yet, so Windows SmartScreen asks once before the first start
(*More info → Run anyway*). The Mac app is signed only "ad hoc", not with an Apple Developer ID,
and not notarized by Apple, so macOS refuses the first start ("Apple could not verify …"):

- macOS 15 Sequoia and newer: try to open it once, then *System Settings → Privacy & Security →
  Open Anyway*.
- macOS 14 and older: right-click Luma in *Applications* → *Open* → *Open*.
- Or, in Terminal: `xattr -dr com.apple.quarantine "/Applications/Luma.app"`

macOS asks only once. Cookies are encrypted with a key in your Keychain; after an update macOS
may ask once more whether Luma may use it (*Always Allow*).

### Updates

Luma looks for a new release every few hours and downloads it in the background — a small
moon next to the menu fills up as it does, with the percentage. When it is ready, an
**Update** button appears in its place: click it and Luma restarts
into the new version with your tabs. Nothing has to be uninstalled, and your profile —
bookmarks, history, settings, extensions — stays where it is. *Settings → Updates* shows the
state and has a *Check now* button.

- **Windows:** clicking *Update* opens Luma Setup's moon, which waxes while the new version is
  installed and opens Luma again when it is full. When you simply quit, the update installs
  silently instead.

After an update, a **What's new** button next to the menu opens the notes of the new version
once.
- **AppImage:** the AppImage file is replaced.
- **.deb / .rpm:** the package is installed with your system's package tool, which asks for your
  password — so only when you click *Update*.
- **macOS:** the Mac builds aren't signed with an Apple Developer ID, so macOS's own updater won't
  install over them; Luma does it itself. It downloads the zip for your Mac, checks it
  against the SHA-512 the release lists, checks the new app's signature, bundle ID and version,
  and swaps it in for the old one when you click *Update* (or when you quit). This needs Luma in
  a folder you can write to — *Applications* is fine. Started from the disk image,
  *Update* opens the release's download page instead.

  Copies older than 0.1.35 (still called Moon Browser) can't do that yet. To bring one up to date
  in place — no uninstalling, everything stays — paste this into *Terminal*:

  ```sh
  curl -fsSL https://github.com/Luna-OS/Moon-Browser/releases/latest/download/update-mac.sh | bash
  ```

  It ([scripts/update-mac.sh](scripts/update-mac.sh)) makes the same checks, quits the browser,
  swaps in the new app as *Luma* and opens it again.

Running the installer of a newer version by hand works too: it updates in place.

### Using NordPass (or another password manager)

1. Open *Menu → Extensions* and click **Chrome Web Store** (or go straight to
   [NordPass in the Chrome Web Store](https://chromewebstore.google.com/detail/eiaeiblijfjekdanodkjadfinkhbfgcd)).
2. Click **Add to Luma** and confirm what the extension may do.
3. The NordPass button appears in the toolbar: sign in there. Autofill, saved logins and the
   2FA codes of NordPass Authenticator all live in the extension.
4. On Windows, NordPass can use **Windows Hello** (fingerprint, face or PIN) to unlock and for
   NordPass Authenticator: Luma passes the extension's request to Windows' own
   WebAuthn dialog, laid out exactly as Chrome lays it out. Should Windows refuse it at once,
   Luma tries again from the page's own window and with the older layout, and
   `moon://extensions` lists what Windows said to each try.

Extensions get the Chrome APIs password managers rely on — storage, alarms, idle, tabs, windows,
scripting, cookies, context menus, notifications, offscreen documents, identity (sign-in
windows), pop-ups and content scripts. Talking to the NordPass *desktop app* (native messaging)
uses the connection the app registers for Google Chrome. If an extension misbehaves,
`moon://extensions` shows its errors under *Errors*. Messages an extension sends while none of
its pages is open to receive them (*Could not establish connection. Receiving end does not
exist.*) are harmless and not listed — only for your own extensions, loaded from a folder in
developer mode, where they can help.

### Coming from Comet

Open *Settings → Import* (the new tab page offers it on a fresh profile too), pick Comet and
import your bookmarks and history. The bookmarks keep their folders, and the bookmarks bar
switches on to show them. If Comet isn't found automatically, *Choose folder…* and
point Luma at Comet's profile folder (on Windows usually
`%LOCALAPPDATA%\Perplexity\Comet\User Data\Default`). Comet, like Chrome and Helium, locks its
passwords so only it can read them: export them in Comet (*Settings → Passwords → Export*) and
import the CSV file in *Settings → Passwords → Import from a file…* — then delete the file. From
Zen and Firefox, passwords come along with the import directly.

## How it compares to Helium

Helium is a patched Chromium (on top of ungoogled-chromium). Luma takes Helium's ideas —
unbiased blocking, bangs, a quiet interface, privacy by default, split view, extensions from the
Chrome Web Store — and builds them on [Electron](https://www.electronjs.org), which ships the
same Chromium engine and security fixes but can be built on an ordinary machine in minutes
instead of hours on a build farm. The trade-off: Electron's extension support covers the common
Chrome extension APIs (pop-ups, side panels, content scripts, storage, tabs, windows, context
menus, cookies, notifications, identity, native messaging, tab groups, keyboard shortcuts,
`declarativeNetRequest` rules, proxy), not all of them — `chrome.webRequest` events are missing, for example. The most important extension, an ad
blocker, is built in.

## Development

You need Node.js 22 and [Rust](https://rustup.rs): Luma Shield's engine (`native/shield`, Brave's
adblock-rust) is a native module that `npm run build` and `npm test` compile.

```sh
npm install
npm run dev              # build and start Luma
npm test                 # unit tests (address bar, bangs, settings, import, security rules, …)
npm run lint && npm run typecheck && npm run format:check
npm run test:e2e         # drives the real browser, with a test extension (needs a display)
npm run dist:linux       # AppImage, .deb, .rpm in release/
npm run dist:win         # Windows installer in release/
npm run dist:mac         # .dmg and .zip for Apple Silicon and Intel in release/ (on a Mac)
```

Set `MOON_BROWSER_PROFILE=/some/folder` to start with a separate profile.

```
src/
  main/       the browser: windows, tabs, the request pipeline (HTTPS first, Luma Shield,
              cookies), permissions, downloads, import, extensions, updates, the moon://
              protocol, IPC
    ai/       Luma AI's "Claude (API key)": the agent loop, its tools in the tabs, the key,
              and the MCP server that hands those tools to Claude Code and the Claude app
  preload/    the small APIs the browser UI and the internal pages get — nothing else
  renderer/
    ui/       the browser UI: tab strip, toolbar, address bar, menus (moon://ui)
    pages/    new tab, settings, history, bookmarks, downloads, extensions, about, the AI
              chat (moon://…)
    theme/    the night-sky design tokens, icons and the moon
  shared/     pure logic, unit-tested: address bar input, bangs, search engines,
              settings, suggestions, sites, HTTPS rules, security helpers, import,
              extension manifests, the AI assistants and their tools' rules
installer/    Luma Setup for Windows (Rust, egui): the moon window for installing and updating
build/        icons, the Windows installer (theme, artwork, browser registration), the Mac
              entitlements and the packaging hooks (fuses, VMP signing)
native/shield Luma Shield's engine: Brave's adblock-rust as a Node-API module (Rust)
scripts/      build, end-to-end test (with a test extension in fixtures/), artwork rendering
```

## Credits

[Chromium](https://www.chromium.org) and [Electron](https://www.electronjs.org);
[Helium](https://github.com/imputnet/helium) for the inspiration;
Brave's [adblock-rust](https://github.com/brave/adblock-rust) engine (MPL-2.0) with the filter
lists of [uBlock Origin](https://github.com/uBlockOrigin/uAssets),
[EasyList](https://easylist.to), [Peter Lowe](https://pgl.yoyo.org/adservers/) and
[HaGeZi](https://github.com/hagezi/dns-blocklists) (GPL-3.0);
[tldts](https://github.com/remusao/tldts) for the Public Suffix List;
[electron-chrome-extensions](https://github.com/samuelmaddock/electron-browser-shell) (GPL-3.0)
and electron-chrome-web-store (MIT) for Chrome extensions;
[electron-updater](https://www.electron.build/auto-update) (MIT) for updates.

## License

Luma is free software: you can redistribute it and/or modify it under the terms of the
[GNU General Public License](LICENSE), version 3 or (at your option) any later version.
Copyright © 2026 Luna. The filter lists Luma downloads keep their own licenses.
