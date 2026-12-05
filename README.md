# Flashbox for Android

This Android Studio project wraps the supplied Flashbox web app in an Android WebView while keeping the original HTML, CSS, JavaScript, and bundled SWF library intact.

## Build an APK

1. Open this folder (`Flashbox-Android`) in Android Studio.
2. Allow Gradle to sync and install the Android SDK Platform 35 if prompted.
3. Select **Build → Build Bundle(s) / APK(s) → Build APK(s)**.
4. Android Studio writes the debug APK under `app/build/outputs/apk/debug/`.

## Important notes

- Ruffle currently loads from `https://unpkg.com/@ruffle-rs/ruffle`, as in the original project. The first launch and Flash playback therefore need an internet connection. For a fully offline APK, vendor a compatible Ruffle web release into `app/src/main/assets/www` and change the script reference in `index.html` to that local file.
- The project includes the original SWF files and touch controls. The Android file picker is wired for the app's **Open a game** and **Add a SWF** inputs.
- The project has not been compiled in this environment because the Android SDK and Gradle executable are not installed here. Treat this as the Android Studio source project, not a verified APK yet.
