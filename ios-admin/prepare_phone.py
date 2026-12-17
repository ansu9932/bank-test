"""Pair only the USB iPhone, including before it appears in Xcode's device list."""
import json
import os
import plistlib
import re
import subprocess
import sys
import time


def serial(value):
    return (value or "").replace("-", "").upper()


def usb_phones(nodes):
    for node in ([nodes] if isinstance(nodes, dict) else nodes):
        if node.get("USB Product Name") == "iPhone":
            yield serial(node.get("USB Serial Number"))
        yield from usb_phones(node.get("IORegistryEntryChildren", []))


def select_phone(tree, requested):
    phones = list(usb_phones(tree))
    if requested:
        phones = [v for v in phones if v == serial(requested)]
    if not phones:
        sys.exit("Connect and unlock the iPhone with a USB data cable, then run this again.")
    if len(phones) != 1:
        sys.exit("Connect just one iPhone, or set ADMIN_IOS_DEVICE to the target UDID.")
    value = phones[0]
    if re.fullmatch("[0-9A-F]{24}", value):
        return value[:8] + "-" + value[8:]
    if re.fullmatch("[0-9A-F]{40}", value):
        return value.lower()
    sys.exit("Cannot identify the connected iPhone. Unlock it and reconnect the cable.")


def wired_device(udid):
    output = subprocess.check_output(
        ["/usr/bin/xcrun", "devicectl", "list", "devices", "--quiet", "--json-output", "-"]
    )
    for device in json.loads(output)["result"]["devices"]:
        hw = device.get("hardwareProperties", {})
        link = device.get("connectionProperties", {})
        if (hw.get("deviceType") == "iPhone" and hw.get("reality") == "physical"
                and serial(hw.get("udid")) == serial(udid)
                and link.get("transportType") == "wired" and link.get("pairingState") == "paired"):
            return device
    return None


def prepare(udid, pair_only):
    phone = wired_device(udid)
    if not phone:
        print("Keep the iPhone unlocked. Tap Trust and enter your iPhone passcode if asked.", file=sys.stderr)
        paired = subprocess.run(
            ["/usr/bin/xcrun", "devicectl", "manage", "pair", "--device", udid, "--timeout", "60"],
            stdout=sys.stderr
        )
        for _ in range(8):
            phone = wired_device(udid)
            if phone or paired.returncode:
                break
            time.sleep(1)
    if not phone:
        sys.exit("In Xcode Device Hub, select your iPhone and click Pair if shown. Then run this again.")
    name = phone["hardwareProperties"].get("marketingName", "iPhone")
    print(f"{name} paired with this Mac.", file=sys.stderr)
    if phone.get("deviceProperties", {}).get("developerModeStatus") != "enabled":
        print("Reopen Settings > Privacy & Security > Developer Mode on the iPhone.\n"
              "Switch it on, tap Restart, unlock, then tap Enable and enter your passcode.\n"
              "Keep the cable connected and rerun the installer after restarting.", file=sys.stderr)
        return
    print("Developer Mode is enabled.", file=sys.stderr)
    if not pair_only:
        print(phone["hardwareProperties"]["udid"])


if __name__ == "__main__":
    usb = subprocess.check_output(["/usr/sbin/ioreg", "-p", "IOUSB", "-l", "-w", "0", "-a"])
    target = select_phone(plistlib.loads(usb), os.environ.get("ADMIN_IOS_DEVICE"))
    prepare(target, "--pair-only" in sys.argv)
