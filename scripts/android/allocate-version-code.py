#!/usr/bin/env python3
"""Reserve monotonically increasing codes using remote compare-and-create tags.

All Android CI workflows share refs/tags/android-version-code/<code>. Never
remove/rewrite these reservations. Gaps are intentional; every invocation,
including reruns, consumes a fresh code. No date/run-number arithmetic is used.
Run only with an authorised remote; tests use disposable local bare repositories.
"""
import argparse
import json
import os
import re
import subprocess
import sys
import time
import uuid

FLOOR = 2026122901  # Highest previously delivered versionCode.
MAX_CODE = 2100000000
PREFIX = "refs/tags/android-version-code/"


def git(*args, input=None, check=True):
    result = subprocess.run(["git", *args], input=input, text=True, capture_output=True)
    if check and result.returncode:
        # Remote URLs may carry credentials; never echo git stderr or argv.
        raise RuntimeError("Git operation failed; check remote access and reservation permissions")
    return result


def reservations(remote):
    rows = git("ls-remote", "--refs", remote, PREFIX + "*").stdout.splitlines()
    result = {}
    for row in rows:
        oid, ref = row.split("\t", 1)
        suffix = ref.removeprefix(PREFIX)
        if not re.fullmatch(r"[1-9][0-9]*", suffix):
            raise RuntimeError("Malformed Android version reservation; refusing allocation")
        code = int(suffix)
        if code <= FLOOR or code > MAX_CODE:
            raise RuntimeError("Android reservation outside permitted range; refusing allocation")
        result[code] = oid
    return result


def allocate(remote, attempts):
    head = git("rev-parse", "HEAD^{commit}").stdout.strip()
    for _ in range(attempts):
        existing = reservations(remote)
        code = max([FLOOR, *existing]) + 1
        if code > MAX_CODE:
            raise RuntimeError("Android versionCode space exhausted")
        ref = PREFIX + str(code)
        # A unique annotated tag object is necessary: identical HEAD objects could
        # make concurrent pushes report 'up to date' instead of a lost race.
        tag = (f"object {head}\ntype commit\ntag android-version-code/{code}\n"
               f"tagger Android version allocator <android-ci@invalid.example> {int(time.time())} +0000\n\n"
               f"Immutable reservation {uuid.uuid4()}\n")
        oid = git("mktag", input=tag).stdout.strip()
        pushed = git("push", "--porcelain", f"--force-with-lease={ref}:",
                     remote, f"{oid}:{ref}", check=False)
        observed = reservations(remote)
        if pushed.returncode == 0 and observed.get(code) == oid:
            return {"version_code": code, "version_name": f"1.0.{code}",
                    "reservation_ref": ref, "reservation_oid": oid,
                    "run_attempt": os.environ.get("GITHUB_RUN_ATTEMPT", "local")}
        if code not in observed:
            raise RuntimeError("Reservation rejected without a collision; check write permission/tag rules")
        # A competing allocator won. Refresh the shared maximum and retry.
    raise RuntimeError("Android allocation contention limit exceeded; rerun the entire workflow")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--remote", default="origin")
    parser.add_argument("--attempts", type=int, default=100)
    args = parser.parse_args()
    if not 1 <= args.attempts <= 1000:
        parser.error("attempts must be between 1 and 1000")
    try:
        result = allocate(args.remote, args.attempts)
        if os.environ.get("GITHUB_OUTPUT"):
            with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
                for key, value in result.items():
                    output.write(f"{key}={value}\n")
        print(json.dumps(result, sort_keys=True))
    except (RuntimeError, ValueError, OSError) as error:
        print(f"Android allocation failed: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
