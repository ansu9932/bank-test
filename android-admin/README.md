# Alister Admin for Android

This is an independent Android 11+ application. It opens the hosted admin panel and uses a native PIN, Android Keystore, biometric signing and Android sharing. The customer Capacitor app and the iPhone installer are separate.

## Enroll a phone

1. Set up a strong fingerprint or supported strong face unlock and update Android System WebView. Install the signed APK. Leave automatic time enabled.
2. Choose and confirm a private four-digit PIN on the phone and complete the biometric prompt. The PIN stays on that phone. An APK never contains a shared PIN or a linked account.
3. On a trusted super-admin device, open **Admin → Devices**. Compare the Android reference on both screens before choosing **Link account and approve**. This grants the phone your account privileges on any network. Never approve an unfamiliar reference.
4. After linking, unlock with the local PIN. Use **Menu → Devices → Test biometrics** to check signing without changing customer data. Changes and transaction image sharing each require a strong biometric. Cancel stops the action. Retry starts a fresh check.

Revoke lost or retired phones in Devices. Clearing app data or reinstalling after uninstall creates a new identity and requires fresh approval. Revoke the old reference first. Biometric enrollment changes can invalidate the signing key. Installing a signed update in place preserves the registration.

## Release on the signing Mac

Use Android SDK platform 36, Build Tools 36.0.0 and Android Studio's JDK. Increase versionCode for new releases and run the following from this folder.

```sh
bash release.sh
```

The script checks unit tests, lint, alignment and signature. Distribute only `build/Alister-Admin.apk` privately. Back up the original signing key from Library/Application Support/Alister Admin/Android and its Mac login Keychain entry separately. Never generate a replacement key for an update.

## Trust boundaries

The hosted page receives public keys and signatures through an origin-restricted top-frame message listener. Per-use biometric authorization protects the change key. The server verifies the proof against the paired keys, the exact payload, the session and the time. This protocol does not perform remote Android hardware attestation. Protect the approving account and device. A PIN is a local lock and does not authorize enrollment.

## Publish updates

On the signing Mac, commit the release changes, build the signed APK, and run
`node frontend/scripts/stage-admin-release.mjs --apk android-admin/build/Alister-Admin.apk` from the repo root before deploying the frontend.
For a web-only release, use `--web-only` to carry forward the published APK.
Android 1.0 users install 1.1 over the existing app once. Later releases can be
installed from **Update now**, with Android's install confirmation.
On iPhone, the button refreshes the hosted admin panel. Native iOS builds still
use the Mac installer.
