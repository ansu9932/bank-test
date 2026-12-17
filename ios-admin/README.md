# Alister Admin on iPhone

Connect one unlocked iPhone to the Mac. Run from this checkout.

```sh
bash ios-admin/install.sh
```

The installer starts pairing over USB even if Developer Mode is missing. Unlock the phone and tap **Trust** if asked. Reopen **Settings → Privacy & Security → Developer Mode**, turn it on, restart, then confirm on the iPhone. Run the same installer again. For pairing alone, use `bash ios-admin/install.sh --pair-only`.

Xcode needs a signed-in Apple development account. Trust the developer profile on the iPhone if prompted. Keep the signing team and bundle ID the same for in-place updates. The installer uses the current local native code. Published changes to the web panel load on the next unlock. To also publish a reviewed local web build to everyone on the production Worker, append `--publish-web`. This does not deploy backend changes or push Git commits.

On the first install from a new Mac, choose the PIN at the hidden Terminal prompt. The Mac login Keychain stores a salted PIN verifier for future installs. The installer transfers it separately from the app. An existing phone keeps its original PIN and retry counter. Keep your Mac and its backups secure. A four-digit PIN has only 10,000 possible values.

1. Enter the PIN on the iPhone. Allow Face ID and complete a one-time key check.
2. On your trusted Mac, open Admin → Devices. Compare the phone reference on both screens and select **Link account and approve** for your own iPhone. This grants access as the approving super-admin across networks. Never approve an unfamiliar request.
3. Open the app with your PIN. Returning from the background locks it again. Use **Menu → Lock app** to lock immediately. Each server change requires Face ID. Cancel sends nothing. Retry starts a fresh scan. Multi-step actions like batch email may need several scans.

The iPhone uses separate Secure Enclave keys for sign-in and Face ID approvals. The server verifies signatures, the linked account, the device approval, a 90-second time window and a one-use timestamp. Keep automatic time enabled. Phone sessions expire after 15 minutes. The web browser keeps its existing login. Revoke lost phones in Admin → Devices. If Face ID enrollment changes, revoke the old device and enroll new keys before relying on approvals. The server verifies the paired public keys and signatures. There is no Apple hardware attestation of arbitrary third-party builds.
