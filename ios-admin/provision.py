"""Prepare a PIN verifier for local device provisioning. Never embed it in the build."""
import base64
import getpass
import hashlib
import os
import re
import subprocess
import sys

service = "online.alisterbank.admin.install-pin.v1"
args = ["-s", service, "-a", "Alister Admin"]
saved = subprocess.run(["/usr/bin/security", "find-generic-password", *args, "-w"],
                       stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
if saved.returncode == 44:
    if not sys.stdin.isatty():
        sys.exit("Set the installer PIN once in Terminal.")
    pin = getpass.getpass("Choose a four-digit Alister Admin PIN for this Mac's installs: ")
    if not re.fullmatch("[0-9]{4}", pin) or pin != getpass.getpass("Repeat PIN: "):
        sys.exit("PIN must be four digits and both entries must match.")
    salt = os.urandom(24)
    data = salt + hashlib.pbkdf2_hmac("sha256", pin.encode(), salt, 600000)
    del pin
    subprocess.run(["/usr/bin/security", "add-generic-password", *args, "-w",
                    base64.b64encode(data).decode()], check=True)
elif saved.returncode == 0:
    data = base64.b64decode(saved.stdout.strip(), validate=True)
else:
    sys.exit("Unlock the Mac login keychain and allow access to the Alister Admin installer.")
if len(data) != 56:
    sys.exit("Invalid installer record. No changes made.")
if len(sys.argv) == 2:
    with os.fdopen(os.open(sys.argv[1], os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as out:
        out.write(data)
