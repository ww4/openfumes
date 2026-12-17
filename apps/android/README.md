# OpenFumes for Android

A [Trusted Web Activity](https://developer.chrome.com/docs/android/trusted-web-activity): a small Android app that opens
the web app full screen in the phone's browser. It has no code of its own, only Google's
[android-browser-helper](https://github.com/GoogleChrome/android-browser-helper) and a manifest. Because the page is the
same, it shares the browser's storage and login on that address, and a change to the web app reaches it without a new
release. A new release is needed only for a new name, icon, address or way of opening.

On a phone with no browser that can open it full screen, such as one without Chrome, it opens in a browser tab with a
thin address bar (`FALLBACK_STRATEGY` in the manifest). A web view of the app's own was left out on purpose: it would
have its own storage, so a person would find a different account in the app than in their browser.

## The address and the site

The app opens the address in `appHost`, in `app/build.gradle.kts`. The site at that address has to say the app belongs to
it, at `/.well-known/assetlinks.json`, naming the package and the SHA-256 fingerprint of the signing certificate. Without
it the app still works, but with the browser's address bar showing.

- On the NixOS server, set `services.openfumes.android.certFingerprints` (`infra/nixos/module.nix`). The fingerprint is
  public.
- If a login such as Cloudflare Access is in front of the app, that one path has to bypass it. Android and Google fetch
  the file without logging in.

## Building

```sh
nix develop .#android -c bash -c 'cd apps/android && gradle --no-daemon assembleRelease'
```

The shell accepts the Android SDK license for you. The result is unsigned:
`apps/android/app/build/outputs/apk/release/app-release-unsigned.apk`. The APK has no native code, so it runs on every
phone. Raise `versionCode` in `app/build.gradle.kts` for every release, and add the release to `CHANGELOG.md`.

The icons come from the web app's logo: `nix develop -c node apps/android/icons.mjs`. The listing's screenshots:
`apps/android/zapstore/screens.sh`.

## Signing

The signing key never comes near this repository or a server, and `.gitignore` here refuses key files. Whoever holds it
signs on their own machine. An app signed with another key is a different app to Android, and an update must be signed
with the same key, so keep the keystore and its password in a password manager, with a copy offline.

Make the key once:

```sh
keytool -genkeypair -v -keystore openfumes-release.jks -alias openfumes -keyalg RSA -keysize 4096 -validity 10000
```

Print its fingerprint, for `assetlinks.json`:

```sh
keytool -list -v -keystore openfumes-release.jks -alias openfumes | grep SHA256
```

Sign a build (`apksigner` is in the Android build tools; `nix shell nixpkgs#apksigner` has it):

```sh
apksigner sign --ks openfumes-release.jks --ks-key-alias openfumes --out openfumes.apk app-release-unsigned.apk
apksigner verify --print-certs openfumes.apk
```

## Publishing on Zapstore

[Zapstore](https://zapstore.dev) is an app store for Android on Nostr. Its publishing tool is
[`zsp`](https://github.com/zapstore/zsp), and the listing is `zapstore.yaml` in this folder. Put the signed APK here as
`openfumes.apk`, then run `zsp` from this folder.

- The first time, run `zsp` with no arguments. Its wizard signs a claim with the signing key that names the Nostr
  account the app is published under. A claim lasts about two years, and the wizard renews it.
- After that, `zsp publish` publishes a release, and `zsp check openfumes.apk` says what Zapstore thinks of an APK.
- Both sign with the Nostr account in `SIGN_WITH`, in the environment or a `.env` file in this folder that only you can
  read. A `bunker://` link from a signer app is best, so the secret key stays in the signer app. Never commit the `.env`.
