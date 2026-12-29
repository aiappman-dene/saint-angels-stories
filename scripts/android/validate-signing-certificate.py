#!/usr/bin/env python3
"""Validate the existing upload certificate; never generate or replace a key.

keytool receives the keystore password by environment variable, not command
line. Only public SHA256 and validity metadata may be emitted. Default validity
headroom is 30 days and cannot be reduced below one day.
"""
import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile


def invoke(args):
    result = subprocess.run(args, text=True, capture_output=True)
    if result.returncode:
        # Never echo tool errors: a malformed keystore path/alias may be sensitive.
        raise ValueError("Certificate tool failed (keystore, alias, password, format or validity)")
    return result.stdout


def validate(keystore, minimum_days):
    for name in ("KEYSTORE_PASSWORD", "KEY_ALIAS", "PLAY_UPLOAD_CERT_SHA256"):
        if not os.environ.get(name):
            raise ValueError(f"{name} is required")
    supplied = os.environ["PLAY_UPLOAD_CERT_SHA256"]
    if not re.fullmatch(r"[0-9a-fA-F:\s]+", supplied):
        raise ValueError("Expected signing fingerprint must contain only hexadecimal, colons or whitespace")
    expected = re.sub(r"[:\s]", "", supplied).upper()
    if len(expected) != 64:
        raise ValueError("Expected signing SHA256 must have exactly 64 hexadecimal digits")
    with tempfile.TemporaryDirectory(prefix="android-public-cert-") as temp:
        cert = Path(temp) / "upload.pem"
        invoke(["keytool", "-exportcert", "-rfc", "-keystore", str(keystore),
                "-storepass:env", "KEYSTORE_PASSWORD", "-alias", os.environ["KEY_ALIAS"],
                "-file", str(cert)])
        details = invoke(["openssl", "x509", "-in", str(cert), "-noout", "-sha256",
                          "-fingerprint", "-startdate", "-enddate"])
        fields = dict(line.split("=", 1) for line in details.splitlines())
        actual = fields["sha256 Fingerprint"].replace(":", "").upper()
        if actual != expected:
            raise ValueError("Release certificate does not match PLAY_UPLOAD_CERT_SHA256")
        def date(value):
            return datetime.strptime(value, "%b %d %H:%M:%S %Y %Z").replace(tzinfo=timezone.utc)
        before, after = date(fields["notBefore"]), date(fields["notAfter"])
        now = datetime.now(timezone.utc)
        if before > now:
            raise ValueError("Signing certificate is not yet valid")
        if after <= now:
            raise ValueError("Signing certificate expired (notAfter)")
        invoke(["openssl", "x509", "-in", str(cert), "-noout", "-checkend",
                str(minimum_days * 86400)])
        return {"status": "PASS", "sha256": actual,
                "not_before": before.isoformat(), "not_after": after.isoformat(),
                "checked_at": now.isoformat(), "minimum_remaining_days": minimum_days}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--keystore", required=True, type=Path)
    parser.add_argument("--minimum-days", type=int, default=30)
    parser.add_argument("--evidence", type=Path)
    args = parser.parse_args()
    if args.minimum_days < 1:
        parser.error("minimum-days cannot be less than 1")
    try:
        result = validate(args.keystore, args.minimum_days)
        text = json.dumps(result, indent=2, sort_keys=True) + "\n"
        if args.evidence:
            args.evidence.parent.mkdir(parents=True, exist_ok=True)
            args.evidence.write_text(text, encoding="utf-8")
        print(text, end="")
    except (ValueError, KeyError, OSError) as error:
        print(f"Signing certificate gate failed: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
