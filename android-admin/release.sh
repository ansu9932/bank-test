#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
export JAVA_HOME="${JAVA_HOME:-/Applications/Android Studio.app/Contents/jbr/Contents/Home}"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/build-tools/36.0.0:$PATH"
./gradlew test lintRelease assembleRelease
dir="$HOME/Library/Application Support/Alister Admin/Android"
aliasName=alister-admin
key="$dir/release.p12"
service=online.alisterbank.admin.android.signing.v1
mkdir -p "$dir"
chmod 700 "$dir"
if [[ ! -f "$key" ]]; then
  if [[ "${1:-}" != "--create-key" ]]; then
    echo "Restore the original Android signing key before building an update." >&2
    exit 1
  fi
  if ! /usr/bin/security find-generic-password -s "$service" -a "$aliasName" >/dev/null 2>&1; then
    password="$(openssl rand -hex 32)"
    printf 'add-generic-password -s %s -a %s -w %s\n' "$service" "$aliasName" "$password" | /usr/bin/security -i >/dev/null 2>&1
    unset password
  fi
fi
ALISTER_STORE_PASS="$(/usr/bin/security find-generic-password -s "$service" -a "$aliasName" -w)"
export ALISTER_STORE_PASS
if [[ ! -f "$key" ]]; then
  keytool -genkeypair -storetype PKCS12 -keystore "$key" -alias "$aliasName" -keyalg RSA -keysize 3072 -validity 12000 -dname 'CN=Alister Admin Android' -storepass:env ALISTER_STORE_PASS
fi
signed=build/Alister-Admin.apk
zipalign -f -p 4 build/outputs/apk/release/AlisterAdmin-release-unsigned.apk build/aligned.apk
apksigner sign --ks "$key" --ks-key-alias "$aliasName" --ks-pass env:ALISTER_STORE_PASS --out "$signed" build/aligned.apk
unset ALISTER_STORE_PASS
zipalign -c -p 4 "$signed"
apksigner verify --verbose --print-certs "$signed"
shasum -a 256 "$signed"
