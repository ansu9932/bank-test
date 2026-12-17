#!/bin/bash
set -euo pipefail

app_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_dir="$(cd "$app_dir/.." && pwd)"
build_dir="$app_dir/.build"
bundle_id="online.alisterbank.admin"
publish_web=false

case "${1:-}" in
  '') ;;
  --publish-web) publish_web=true ;;
  -h|--help)
    printf 'Usage: bash ios-admin/install.sh [--publish-web]\n'
    printf 'Optional overrides: ADMIN_IOS_DEVICE (iPhone UDID), ADMIN_IOS_TEAM (Xcode team ID).\n'
    exit 0
    ;;
  *) printf 'Unknown argument: %s\n' "$1" >&2; exit 2 ;;
esac

umask 077
mkdir -p "$build_dir"
device_json="$(mktemp "$build_dir/devices.XXXXXX")"
private_dir="$(mktemp -d "$build_dir/provision.XXXXXX")"
trap 'rm -f "$device_json" "$private_dir/enrollment.bin"; rmdir "$private_dir"' EXIT
xcrun devicectl list devices --json-output "$device_json" >/dev/null

device_udid="$(/usr/bin/python3 - "$device_json" "${ADMIN_IOS_DEVICE:-}" <<'PY'
import json
import sys

with open(sys.argv[1]) as output:
    devices = json.load(output)["result"]["devices"]

requested = sys.argv[2]
iphones = [
    device for device in devices
    if device.get("hardwareProperties", {}).get("deviceType") == "iPhone"
    and device.get("hardwareProperties", {}).get("reality") == "physical"
    and device.get("connectionProperties", {}).get("pairingState") == "paired"
    and device.get("connectionProperties", {}).get("transportType") == "wired"
    and (not requested or device["hardwareProperties"].get("udid") == requested)
]

if len(iphones) != 1:
    if iphones:
        for device in iphones:
            print(device["deviceProperties"]["name"], device["hardwareProperties"]["udid"], file=sys.stderr)
        sys.exit("More than one iPhone is connected. Set ADMIN_IOS_DEVICE to the target UDID.")
    sys.exit("Connect and unlock your iPhone, then trust this Mac if prompted.")

iphone = iphones[0]
if iphone.get("deviceProperties", {}).get("developerModeStatus") == "disabled":
    sys.exit("Enable Developer Mode in Settings > Privacy & Security on the iPhone.")
print(iphone["hardwareProperties"]["udid"])
PY
)"

team_id="${ADMIN_IOS_TEAM:-}"
if [[ -z "$team_id" ]]; then
  team_id="$(security find-certificate -c 'Apple Development:' -p 2>/dev/null |
    openssl x509 -noout -subject -nameopt RFC2253 2>/dev/null |
    sed -nE 's/.*OU=([A-Z0-9]{10})(,.*|$)/\1/p')" || team_id=''
fi
if [[ ! "$team_id" =~ ^[A-Z0-9]{10}$ ]]; then
  printf 'Add your Apple Account in Xcode > Settings > Accounts, or set ADMIN_IOS_TEAM to your team ID.\n' >&2
  exit 1
fi

/usr/bin/python3 "$app_dir/provision.py" "$private_dir/enrollment.bin"
xcodebuild -project "$app_dir/AlisterAdmin.xcodeproj" -scheme AlisterAdmin -configuration Release \
  -destination "platform=iOS,id=$device_udid" -derivedDataPath "$build_dir/DerivedData" \
  -allowProvisioningUpdates -allowProvisioningDeviceRegistration \
  "DEVELOPMENT_TEAM=$team_id" build -quiet

if $publish_web; then
  (
    cd "$repo_dir/frontend"
    npm ci --no-audit --no-fund
    npm run build:verify
  )
  (
    cd "$repo_dir"
    version_log="$(mktemp "$build_dir/web-version.XXXXXX")"
    trap 'rm -f "$version_log"' EXIT
    export WRANGLER_HIDE_BANNER=true
    WRANGLER_OUTPUT_FILE_PATH="$version_log" npm exec --yes --package=wrangler@4.175.0 -- \
      wrangler versions upload --keep-vars
    version="$(/usr/bin/python3 - "$version_log" <<'PYCODE'
import json
import sys

with open(sys.argv[1]) as records:
    for line in records:
        record = json.loads(line)
        if record.get("type") == "version-upload" and record.get("worker_name") == "bank-test":
            print(record["version_id"])
            break
    else:
        sys.exit("Cloudflare did not return a version for bank-test.")
PYCODE
)"
    npm exec --yes --package=wrangler@4.175.0 -- wrangler versions deploy "$version@100%" -y
  )
fi

app="$build_dir/DerivedData/Build/Products/Release-iphoneos/AlisterAdmin.app"
xcrun devicectl device install app --device "$device_udid" "$app"
xcrun devicectl device copy to --device "$device_udid" --domain-type appDataContainer \
  --domain-identifier "$bundle_id" --source "$private_dir/enrollment.bin" --destination tmp/enrollment.bin
xcrun devicectl device process launch --terminate-existing --device "$device_udid" "$bundle_id"
printf 'Open Alister Admin with your PIN. For a new phone, match its reference in Admin > Devices on your Mac.\n'
