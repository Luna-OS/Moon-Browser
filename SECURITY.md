# Security

Luma is a web browser, so it treats every web page as hostile. This file describes how it
is built to stay safe, and how to report a problem.

## Reporting a vulnerability

Please report security problems privately through GitHub's
[private vulnerability reporting](https://github.com/Luna-OS/Moon-Browser/security/advisories/new)
rather than in a public issue. Include the Luma version (*Settings → About*), your system
and the steps to reproduce.

Fixes for Chromium itself arrive with Electron updates; Luma follows them closely
(Dependabot watches Electron weekly), and a release ships soon after a Chromium security fix.

## The security model

### Processes and sandboxing

- Every renderer — web pages, Luma's own pages and the browser UI — runs in Chromium's
  **sandbox** with **context isolation** and **without Node.js**. The app-wide sandbox switch
  (`app.enableSandbox()`) is on; only an explicit `--no-sandbox` (needed for containers running
  as root) turns it off.
- Web pages get **no preload API at all**. Luma's own pages (`moon://settings`, …) get a
  small `window.moon` API; the browser UI (`moon://ui`) gets `window.moonUI`.
- The main process **checks every IPC message**: UI commands must come from the main frame of a
  window's own UI, internal page calls from the main frame of a tab showing that internal page,
  and each page may only call the methods listed for it (`PAGE_METHODS` in `src/shared/ipc.ts`).
  All arguments are validated.
- Web pages **can't navigate to `moon://` pages**, not by link, redirect or `window.open`, and
  `moon://ui` doesn't exist in their session at all. Internal pages are served with a strict
  Content-Security-Policy and `frame-ancestors 'none'`.
- The browser UI's own session may only load `moon://` resources and site icons; no cookies or
  referrers are sent with those.
- `<webview>` is disabled everywhere.

### The shipped binary

Electron fuses are flipped at package time (`build/fuses.cjs`) — in the Linux and macOS builds. The
Windows build keeps Electron's defaults: castLabs' EVS refuses to sign an executable with
flipped fuses for Verified Media Path, without which Netflix and other streaming services don't
play on Windows. There, Luma can be started as a Node.js runtime
(`ELECTRON_RUN_AS_NODE`), takes `NODE_OPTIONS` and `--inspect`, stores cookies unencrypted (in
the user's profile folder) and doesn't check `app.asar` against its hash.
A cookie store written encrypted by an earlier version is unreadable then: on the first start
without encryption it is put aside (`Network/Cookies.encrypted-…`) and a new one started
(`src/main/cookie-store.ts`), so sites ask to sign in again once.

| Fuse                                   | Setting | Why                                             |
|----------------------------------------|---------|-------------------------------------------------|
| RunAsNode                              | off     | the app can't be misused as a Node.js runtime   |
| EnableNodeOptionsEnvironmentVariable   | off     | no code injection through `NODE_OPTIONS`        |
| EnableNodeCliInspectArguments          | off     | no `--inspect` debugging of the main process    |
| EnableCookieEncryption                 | on      | cookies are encrypted with the OS key store     |
| OnlyLoadAppFromAsar                    | on      | only the packaged `app.asar` is loaded          |
| EnableEmbeddedAsarIntegrityValidation  | on      | … and it must match its embedded hash (macOS)   |
| GrantFileProtocolExtraPrivileges       | off     | `file://` has no more rights than in Chrome     |

On Windows, the installer registers links as `moon-browser.exe -- "%1"`: after `--`, an address
can never be read as a command-line switch. macOS hands links and files over as events, never
on the command line; only `http`, `https` and `file` addresses open (`src/shared/launch.ts`).

The Mac app runs under macOS' **hardened runtime**. Its entitlements
(`build/entitlements.mac.plist`) allow what Chromium needs — compiling JavaScript at run time
(JIT) — and loading libraries signed by someone else, which Google's Widevine module is (and,
in a build signed ad hoc, Electron's own frameworks). Camera, microphone and location are
allowed for the app so that it can ask the user for sites; macOS asks too, the first time.
Without an Apple Developer ID the app is signed ad hoc: it isn't notarized, and Gatekeeper asks
before its first start. Cookies are encrypted with a key kept in the macOS Keychain.

### Network

- **HTTPS first**: `http://` addresses (except local ones) are upgraded. If the secure connection
  fails, or the site redirects back to HTTP, a warning page asks before continuing insecurely.
- **Luma Shield** blocks ads and trackers by uBlock Origin–compatible filter lists. Pages whose
  whole host is on a list, or that match a `$document` rule (malware, scams, pure tracking
  hosts), are stopped before they load, with a warning page.
- **Third-party cookies** are removed from requests and responses; **tracking parameters** are
  removed from addresses; **Global Privacy Control** (`Sec-GPC: 1`) is sent.
- **WebRTC** only uses the public network interface, so pages can't learn local IP addresses.
- **Secure DNS**: DNS over HTTPS in automatic mode by default; Quad9, Mullvad or Cloudflare can
  be chosen for strict mode, and so can a DNS server of your own. A DNS-over-HTTPS server of
  yours is used as it is. A plain one (IP address and port) is reached through a DNS-over-HTTPS
  bridge Luma runs on `127.0.0.1` for Chromium, with a certificate made at every start
  and trusted for `127.0.0.1` only, by its fingerprint; every other certificate is checked as
  always. From the bridge, lookups go to your server unencrypted (UDP, TCP for long answers),
  as plain DNS does — best at home or inside a VPN such as Netbird, which encrypts them itself.
  If your server doesn't answer, names aren't looked up elsewhere: the error page says your DNS
  server didn't answer.
- The user agent is a plain, version-reduced Chrome user agent, and `Accept-Language` carries
  only the preferred language, so Luma doesn't stand out. Pages get Chrome's
  low-entropy client hints (`Sec-CH-UA`, `-Mobile`, `-Platform`, only over HTTPS) and Chrome's
  `window.chrome` (`loadTimes`, `csi`, `app`): the same Chromium in every header and to every
  script. Google's sign-in turns away browsers that don't add up. FedCM is switched off, as
  in Firefox and Safari, because Electron has no account chooser behind it.
- Luma itself only contacts the filter-list mirror (every few days), GitHub to look for a
  new release (every few hours; *Settings → Updates* switches it off) and, when extensions are
  installed, Google's extension update server for them. There is no telemetry or crash reporting,
  and sync goes from your phone to your computer directly, never through a server. *Check for
  leaks* asks Have I Been Pwned when clicked, with 5 of the 40 characters of a password's SHA-1. Spell-check dictionaries (downloaded from Google on Linux) are only fetched if spell
  checking is switched on.
- Protected content (DRM, which Netflix, Disney+ and Spotify need) uses Google's Widevine
  module, which is closed source. Luma is built on castLabs' Electron for Content
  Security (ECS): Electron with Widevine support, installed and kept up to date through
  Chromium's component updater from Google's servers. The module runs in its own sandboxed
  process, as in Chrome. *Settings → System → Protected content* switches it off: then the
  component updater doesn't run (nothing is downloaded) and sites are refused media keys.

### Updates

Installed copies look for a newer release of `Luna-OS/Moon-Browser` on GitHub (`latest.yml`,
`latest-linux.yml`, `latest-mac.yml`), download it over HTTPS and check it against the SHA-512
hash in that file before installing. Downgrades and pre-releases are never installed. On
Windows the new installer runs over the installed version (per user, no administrator rights);
an AppImage is replaced; `.deb` and `.rpm` packages are installed through `pkexec`/`sudo`,
which asks for the administrator password, and only when the user clicks *Update*. Because the
builds aren't code-signed yet, an update is as trustworthy as the GitHub release it comes from.

On macOS, the system's updater (Squirrel.Mac) only installs over an app signed with an Apple
Developer ID. A build signed with one (the release workflow does that when the repository has
one) uses it. The Mac builds are signed ad hoc for now, so Luma updates itself
(`src/main/mac-update.ts`):
- it downloads the zip for the Mac's architecture named in `latest-mac.yml` (only a plain file
  name in the release, never a path) and checks its SHA-512;
- it unpacks it with `ditto` into its temporary folder, then checks that the new app has a
  valid signature (`codesign --verify --deep --strict`), Luma's bundle ID and exactly
  the announced version;
- once Luma has quit, a script moves the old app aside, moves the new one into its
  place, and deletes the old one only after that has worked (otherwise it is put back).

It only does this when the app is in a folder the user may write to; started from the disk
image or a translocated path, *Update* opens the download page instead. As on Windows and
Linux, an update is as trustworthy as the GitHub release it comes from.

The Windows installer only removes the browser registration when Luma is really
uninstalled, not while an update replaces it; the profile is never deleted by the installer.

### Engine security updates

Luma's engine is Chromium, inside Electron — castLabs' Electron for Content Security,
which is Electron with Widevine support, released for each Electron version shortly after it.
Chromium's security fixes — the ones Chrome and Helium ship — reach Luma through
Electron's patch releases, which carry them to Electron's supported major versions (its latest
three), usually within days, and then through castLabs' release of them. The *Security
updates* workflow (`.github/workflows/security-updates.yml`, `scripts/security-update.mjs`)
looks for a newer castLabs release of Luma's Electron major version every six hours. It installs
it, runs all of CI with it (unit tests, the end-to-end test on Linux and Windows, packaging for
Windows, Linux and macOS, the installer test) and, only if everything passes, puts it on `main` and releases the next patch
version; installed copies then update themselves. A failed test or a new Electron major version
(which can change APIs) becomes an issue for a person instead. Each run's summary compares
Luma's Electron with the Chromium version Helium builds on.

### Extensions

- Extensions only come from the **Chrome Web Store** (Manifest V3 only). The package is
  downloaded over HTTPS from Google's update server and checked before anything in it is
  unpacked, as in Chrome (`src/main/crx-verify.ts`): all its signatures must be right, one made
  with the key the extension's ID comes from and one with the Web Store's own key. That goes for
  installs, updates and repairs. Nothing side-loaded into the profile's Extensions folder is loaded.
- **Developer mode** (off by default, a switch on `moon://extensions`) adds one exception: an
  extension loaded from a folder the user picks. It gets the same permission confirmation as a
  Web Store install, can't take the ID of an installed Web Store extension, and runs only while
  developer mode is on.
- When an extension's service worker script no longer compiles (a damaged file), the
  extensions page says so and offers *Repair*: the package is downloaded from the Web Store
  again, and the old copy is only replaced once the new one has arrived. The script is compiled
  for this check, never run.
- Before an extension is added, Luma shows what it may do (the permission warnings
  Chrome would show) and adds nothing without a click on *Add extension*. Optional permissions
  requested later are asked for the same way.
- Extensions run **only in normal windows**, never in private ones, and web pages get none of
  their APIs: the extension API preloads only act on `chrome-extension://` pages and the
  Chrome Web Store's own pages.
- Extension pages get only the web permissions their manifest declares (notifications,
  clipboard reading, location); everything else is refused.
- Links in extension pop-ups open as normal tabs. Extensions are updated from the Chrome Web
  Store; *Menu → Extensions* switches them off or removes them with their files.
- The toolbar's extension buttons live in the browser UI; the only thing they can reach is the
  extension system of the normal browsing session.
- **WebAuthn in extension pages** (Windows only; NordPass sets up Windows Hello with it):
  Electron refuses `navigator.credentials` in `chrome-extension://` pages, so Luma
  answers it through Windows' own WebAuthn API (`webauthn.dll`, the system dialog Chrome uses
  too), with Chrome's rules. The main process takes the extension from the calling frame's
  origin and writes the client data itself (origin `chrome-extension://<id>`); the relying
  party ID is the extension's own origin, or a web domain only if the extension has host
  permission for it. Only extension pages can call it, never web pages or service workers. The
  call goes through [koffi](https://koffi.dev/), whose native module ships with the Windows
  build (`resources/koffi`) and is loaded only when an extension asks.

### Perplexity's look and Axo

On `https://perplexity.ai` (and `www.`), Luma adds a stylesheet that recolours the site
and a script for Axo, the axolotl on the search box (`src/main/perplexity/`). The script runs in
an isolated world: the page's own scripts can't see or call it, and it draws into a closed
shadow root. It only reads the page's layout to place itself, sends nothing anywhere and keeps
one flag in the site's local storage (whether Axo introduced itself). *Settings → Search* switches
it off.

### Permissions

Fullscreen, pointer lock, writing to the clipboard and similar harmless capabilities are granted.
Camera, microphone, location, notifications, reading the clipboard, opening other apps and
pop-ups without a click are **asked for** in a bar above the page; decisions can be remembered
per site (in private windows only until they close) and reset in *Settings → Site permissions*.
Answers not remembered hold until Luma closes. Until a site's question is answered, the
site sees it as undecided — `Notification.permission` is `default`, `navigator.permissions` says
`prompt` — as in Chrome; Electron alone would say `denied`, and sites would show "blocked"
instead of asking.
USB, serial, HID, Bluetooth and screen capture are refused.

### Downloads

Files that run code (`.exe`, `.msi`, `.bat`, `.ps1`, `.js`, `.jar`, `.sh`, `.AppImage`, `.deb`,
…) are downloaded under a name nothing runs (`Unconfirmed <number>.crdownload`, as Chrome does)
and only get their own name once the user chooses *Keep anyway*; *Discard* deletes them, even
if they had already finished (up to 0.1.10, a small file could be complete before the question
was answered). On Windows, every download gets the **Mark of the Web** (`Zone.Identifier`), so
SmartScreen and Office treat it as coming from the internet. On macOS, every download gets the
**quarantine** mark (`com.apple.quarantine`; Electron doesn't set it itself), so Gatekeeper
checks an app or disk image from it before it first opens.

### Data at rest

History, bookmarks, the reading list, open tabs, downloads, site permissions and what you hid on
websites are sealed with the system's key store (Electron's `safeStorage`: DPAPI, the Keychain,
the Linux keyring); where a Linux system has none, they are plain files. Settings are plain JSON.
Cookies are encrypted (see fuses). Saved passwords are sealed the same way and never written
without a key store; showing, copying or exporting one asks Touch ID or the vault's passphrase
first (*Settings → Passwords*).

A file Luma can't read at start-up — held by a virus scanner, or damaged — is never written over:
a copy is put aside first. Bookmarks, the reading list and settings also keep one second copy, at
most a day old, sealed exactly like the first.

Two-factor secrets and Luma's own passkeys (macOS, Linux) are in a vault of their own
(`src/main/authenticator.ts`): AES-256-GCM under a key scrypt (N=2^17, r=8, p=1) makes from a
passphrase that is stored nowhere, the key store's seal on top. It locks after five minutes
without use, and with the screen. Web pages only ever get the one code they ask for, and only on
the site the account belongs to. On Android the secrets are under a Keystore key that needs the
fingerprint, face or screen lock; on the iPhone and iPad under a keychain key that needs Face ID,
Touch ID or the passcode and never leaves the device. Private windows use an
in-memory session that is wiped when the last private window closes. Optionally, cookies and
site data are deleted whenever Luma closes.

### Importing

The importer only reads bookmarks and history, from browser profile folders it detected itself
or that the user picked in a folder dialog; the settings page can't point it anywhere else. The
history database is read from a temporary copy, read-only. Passwords come only from Zen and
Firefox profiles or a CSV file the user picks; cookies and payment data are never imported.

## Known limitations

- Extensions run on Electron's extension support plus electron-chrome-extensions and
  Luma's own additions (side panel, identity, tab groups, search, debugger, proxy,
  `declarativeNetRequest` rules, `runtime.onInstalled` / `onStartup`, `chrome.permissions`,
  `chrome.commands`), which cover the common APIs but not all of Chrome's: `chrome.webRequest`
  listeners get no events (Luma Shield handles the requests itself). Optional site access an
  extension is given is recorded, but Electron still applies only the sites its manifest names.
- Extensions holding `clipboardWrite` / `clipboardRead` (also when allowed later) copy and paste
  with `document.execCommand`, as in Chrome — Electron refuses it, so Luma does it for them. In
  an offscreen document, pasting sees the clipboard as it was up to a second earlier, and only
  for ten minutes after the extension last copied there (password managers check whether their
  copied password is still there before clearing it).
- `declarativeNetRequest` rules (static rulesets, dynamic and session rules) apply to requests
  of web pages in normal windows, before Luma Shield: block, allow, allowAllRequests,
  upgradeScheme, redirect and modifyHeaders. Redirects and header changes need host access to
  the request's site, as in Chrome.
- `chrome.privacy` settings can be read but not changed: extensions
  (password managers turn password saving off) find it off already; *Settings → Passwords* has
  the switch for Luma's own.
- `chrome.proxy` sets the proxy of normal windows (the extension that set it last controls it,
  until it's switched off or removed); private windows always use the system's proxy. Native messaging starts the desktop apps registered for Google Chrome, only for the
  extensions those apps name, as Chrome does.
- `chrome.debugger` (for extensions that declare it, with the install warning "Access the page
  debugger") can attach to web pages only, never to Luma's own pages.
- Chromium's Safe Browsing service isn't part of Electron; the Luma Shield lists (including
  uBlock Origin's *Badware risks* list) and, optionally, Quad9 DNS cover part of it.
- The builds are not code-signed yet. The Mac app is signed ad hoc and not notarized (see *The
  shipped binary*), so macOS's own updater won't have it and Luma replaces the app itself.
- On Windows, Netflix and other streaming services only accept Widevine in a browser signed for
  Verified Media Path. The release workflow signs it with castLabs' EVS service when the
  repository has an EVS account (`EVS_ACCOUNT_NAME` and `EVS_PASSWD` secrets); without one,
  those services refuse to play there. For that signature, the Windows build has no Electron
  fuses (see *The shipped binary*). Linux has no Verified Media Path; Netflix plays there in
  lower resolution, as in Chrome on Linux. On macOS the same EVS account signs the app, after
  its fuses are flipped and before it is code-signed; without one, Netflix plays there in lower
  resolution or not at all.
