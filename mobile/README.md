# Linkly for Android

The team's inbox as an Android app (Flutter). It uses the same API and the same accounts as the dashboard; the server code
for its notifications is in `lib/fcm.ts` at the root of the repository.

## Run and check

    flutter pub get
    flutter analyze
    flutter test
    flutter run --dart-define=API_BASE=http://10.0.2.2:3000   # an emulator against a local server; without it: linklysa.io

`test/local_server_test.dart` runs the app's API client against a real local copy of Linkly. Start `node e2e/server.mjs` at the
root, add the conversation `a1` it reads to that database, then:

    flutter test --run-skipped --dart-define=API_BASE=http://localhost:3217 test/local_server_test.dart

## Notifications

1. Create a Firebase project on the Google Cloud project that runs Linkly, and add an Android app named `com.linklysa.app`.
2. Save its `google-services.json` in `android/app/` (not in the repository). Without it the app builds with no notifications.
3. Give the Cloud Run service account the "Firebase Cloud Messaging API Admin" role, and set `FIREBASE_PROJECT_ID` on the service.

## Release to Google Play

Make the upload key once, and keep the file and its password in a safe place outside the repository:

    keytool -genkeypair -v -keystore linkly-upload.jks -alias upload -keyalg RSA -keysize 4096 -validity 10000

Then write `android/key.properties` (never committed):

    storeFile=C:/path/to/linkly-upload.jks
    storePassword=...
    keyAlias=upload
    keyPassword=...

Raise `version` in `pubspec.yaml` (the number after `+` must grow with every upload), then:

    flutter build appbundle --release

Upload `build/app/outputs/bundle/release/app-release.aab`. Without `key.properties` the file is signed for testing only and
Google Play refuses it.
