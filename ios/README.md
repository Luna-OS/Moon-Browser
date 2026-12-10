# Luma for iPhone and iPad

The desktop Luma is built on Electron and Chromium, which do not run on iOS. This is its sibling: a native
SwiftUI app on WebKit (`WKWebView`) with the same night-sky look, search engines, bangs and privacy defaults.

## Build

You need a Mac with Xcode 16 or newer.

```sh
brew install xcodegen
cd ios
xcodegen generate        # writes Luma.xcodeproj from project.yml
open Luma.xcodeproj
```

Pick the **Luma** scheme and a simulator, then Run. For a real iPhone or iPad, choose your team under
_Signing & Capabilities_ (a free Apple ID is enough for your own devices; TestFlight and the App Store need the
paid Apple Developer Program).

The project file is generated and not checked in — after adding or removing files, run `xcodegen generate` again.

## TestFlight

The **iOS TestFlight** workflow (started by hand under _Actions_) signs the app and uploads it to TestFlight
with fastlane (`fastlane/Fastfile`) — no Mac and no cable needed. Each run makes a distribution certificate for
itself and revokes it afterwards. It wants an app record for the bundle ID `io.lunaos.moonbrowser.ios` in App Store
Connect and four repository secrets:

| Secret          | What                                                                             |
| --------------- | -------------------------------------------------------------------------------- |
| `ASC_KEY_ID`    | Key ID of an App Store Connect API key (role Admin, so it may create certificates)  |
| `ASC_ISSUER_ID` | Issuer ID shown above the list of API keys                                       |
| `ASC_KEY_P8`    | The whole content of the downloaded `AuthKey_….p8` file                          |
| `APPLE_TEAM_ID` | The team ID from the developer account's membership page                         |

## What is where

| Folder               | What                                                                                  |
| -------------------- | ------------------------------------------------------------------------------------- |
| `Luma/App`           | The app's entry point                                                                 |
| `Luma/Core`          | Settings, theme, search engines, bangs, the address bar's logic, moon phase            |
| `Luma/Data`          | Bookmarks, history and saved passwords (iCloud Keychain)                              |
| `Luma/Shield`        | Luma Shield: turns the filter lists into WebKit content-blocker rules                  |
| `Luma/Browser`       | Tabs, the web view and its delegates, downloads, favicons                              |
| `Luma/UI`            | The browser itself: iPhone and iPad layouts, tab switcher with tab groups, new tab page |
| `Luma/Pages`         | Bookmarks, history (pages and searches), downloads, settings, per-site settings        |
| `Luma/Reader`        | The reader view: the article without the page around it                               |
| `LumaTests`          | Unit tests                                                                            |

## What differs from the desktop

- **WebKit instead of Chromium.** Apple requires it for browsers on iOS (outside the EU's alternative-engine
  program).
- **No Chrome extensions**, no Widevine build of its own — protected content plays through WebKit's FairPlay.
- **Luma Shield** uses WebKit's content-blocker rules: network and cosmetic filters from the same lists as the
  desktop, without the scriptlets uBlock Origin's lists also contain.
- **Default browser.** iOS only offers an app as default browser when it carries Apple's
  `com.apple.developer.web-browser` entitlement, which is
  [requested from Apple](https://developer.apple.com/documentation/xcode/preparing-your-app-to-be-the-default-browser)
  per developer account. Once granted, switch on *Default Web Browser* for the App ID
  (Certificates, Identifiers & Profiles → Identifiers → the app → Additional Capabilities), then run the
  *iOS TestFlight* workflow with *default browser* ticked, or set the repository variable
  `IOS_DEFAULT_BROWSER` to `true` so every build carries it. The URL schemes are already declared, and
  *Settings → Default browser* in the app leads to the system switch.
