# Luma for Android

A native Android app (Kotlin, Jetpack Compose and Android's WebView) with the same night-sky look, search
engines, bangs and privacy defaults as the desktop and iOS versions.

- Tabs and private tabs. Private tabs use a separate WebView profile, so their cookies and storage are
  deleted when the last one closes.
- **Luma Shield** blocks ads and trackers with the same filter lists as iOS, refreshed every few days. You
  can turn it off per site.
- HTTPS first, Global Privacy Control, tracking parameters stripped from links, pop-ups blocked.
- Search engines, a custom search URL and `!bangs`.
- Bookmarks, history and search history. The new tab page shows today's moon and your most visited sites.
- Downloads go to Android's download manager. Also included: find in page, desktop site, fullscreen
  video, and camera, microphone and location permissions per site.
- **Default browser:** Luma registers as a browser. On first start it offers to become the default
  (through Android's own dialog), and *Settings → Default browser* asks again.

Android 10 (API 29) or newer.

## Install

Every [release](https://github.com/Luna-OS/Moon-Browser/releases) that carries Android has
`Luma-Android-<version>.apk`:

1. Open the APK on your phone. Android asks once whether your browser or file app may install apps;
   allow it.
2. Start Luma and tap *Make default*. Later: *Settings → Default browser*, or Android's
   *Settings → Apps → Default apps → Browser app*.

Updates install over the old version as long as they are signed with the same key.

## Build

You need JDK 17 or newer and the Android SDK (platform 36). Point `local.properties` at the SDK with
`sdk.dir=…`, or set `ANDROID_HOME`.

```sh
cd android
./gradlew :app:testDebugUnitTest   # unit tests: address bar, bangs, tracking parameters, the moon, stores, filter engine
./gradlew :app:lintDebug
./gradlew :app:assembleDebug       # app/build/outputs/apk/debug/app-debug.apk
./gradlew :app:assembleRelease     # minified; signed with the debug key unless the variables below are set
```

## Release signing

The release workflow signs the APK with the release key. It reads four repository secrets:

| Secret                      | What                                       |
| --------------------------- | ------------------------------------------ |
| `ANDROID_KEYSTORE_BASE64`   | the keystore (`.jks`), base64-encoded      |
| `ANDROID_KEYSTORE_PASSWORD` | the keystore's password                    |
| `ANDROID_KEY_ALIAS`         | the key's alias                            |
| `ANDROID_KEY_PASSWORD`      | the key's password                         |

Without them, a release goes out without an APK. To add the APK to an existing release, start the
**Android release** workflow under *Actions* with its tag. Keep the keystore safe: Android only installs an
update signed with the same key as the installed app.

The version is `lumaVersion` in `app/build.gradle.kts`. The version code follows from it.

```
app/src/main/java/io/lunaos/luma/
  core/      pure logic: address bar input, search engines, bangs, tracking parameters, the moon
  data/      settings, bookmarks, history, search history
  shield/    the filter list engine and the list downloads
  browser/   tabs, their WebViews, sessions
  ui/        Compose screens: browser, new tab page, tab switcher, bookmarks, history, settings
```
