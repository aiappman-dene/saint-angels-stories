#!/usr/bin/env bash
set -euo pipefail

OUT="$(cd "$(dirname "$0")" && pwd)/aapt2"

if [[ -n "${AAPT2_ARM64_NATIVE_PATH:-}" && -x "$AAPT2_ARM64_NATIVE_PATH" ]]; then
  cp "$AAPT2_ARM64_NATIVE_PATH" "$OUT"
  chmod +x "$OUT"
  exit 0
fi

command -v cc >/dev/null 2>&1 || { echo "An ARM64 C compiler is required to build the AAPT2 launcher." >&2; exit 1; }
command -v qemu-x86_64-static >/dev/null 2>&1 || { echo "qemu-x86_64-static is required when native ARM64 AAPT2 is unavailable." >&2; exit 1; }

SRC="$(mktemp --suffix=.c)"
trap 'rm -f "$SRC"' EXIT
cat >"$SRC" <<'C'
#define _GNU_SOURCE
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

static const char *find_aapt2(void) {
    const char *explicit_path = getenv("AAPT2_X86_64_PATH");
    if (explicit_path && access(explicit_path, X_OK) == 0) return explicit_path;
    const char *sdk = getenv("ANDROID_HOME");
    if (!sdk || !*sdk) sdk = getenv("ANDROID_SDK_ROOT");
    static char candidate[4096];
    if (sdk && *sdk) {
        snprintf(candidate, sizeof(candidate), "%s/build-tools/36.0.0/aapt2", sdk);
        if (access(candidate, X_OK) == 0) return candidate;
        snprintf(candidate, sizeof(candidate), "%s/build-tools/35.0.0/aapt2", sdk);
        if (access(candidate, X_OK) == 0) return candidate;
    }
    return NULL;
}

int main(int argc, char **argv) {
    const char *aapt2 = find_aapt2();
    if (!aapt2) {
        fprintf(stderr, "No x86-64 AAPT2 found; set AAPT2_ARM64_NATIVE_PATH or AAPT2_X86_64_PATH.\n");
        return 2;
    }
    char **child = calloc((size_t)argc + 4, sizeof(char *));
    if (!child) return 3;
    child[0] = "/usr/bin/qemu-x86_64-static";
    child[1] = "-L";
    child[2] = "/usr/x86_64-linux-gnu";
    child[3] = (char *)aapt2;
    for (int i = 1; i < argc; i++) child[i + 3] = argv[i];
    child[argc + 3] = NULL;
    execv(child[0], child);
    fprintf(stderr, "Failed to launch AAPT2 through QEMU: %s\n", strerror(errno));
    return 4;
}
C
cc -O2 -Wall -Wextra -o "$OUT" "$SRC"
chmod +x "$OUT"
