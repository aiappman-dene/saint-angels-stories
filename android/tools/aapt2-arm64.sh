#!/usr/bin/env bash
set -euo pipefail

# Prefer a real native ARM64 AAPT2 supplied by the build machine.
if [[ -n "${AAPT2_ARM64_NATIVE_PATH:-}" && -x "$AAPT2_ARM64_NATIVE_PATH" ]]; then
  exec "$AAPT2_ARM64_NATIVE_PATH" "$@"
fi

if [[ "$(uname -m)" != "aarch64" && "$(uname -m)" != "arm64" ]]; then
  echo "aapt2-arm64.sh is only an ARM64 fallback; use the Android SDK AAPT2 on this host." >&2
  exit 2
fi

SDK_ROOT="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
if [[ -z "$SDK_ROOT" ]]; then
  for candidate in "$HOME/android-sdk" "$HOME/Android/Sdk"; do
    if [[ -d "$candidate" ]]; then SDK_ROOT="$candidate"; break; fi
  done
fi

if [[ -z "$SDK_ROOT" ]]; then
  echo "ANDROID_HOME or ANDROID_SDK_ROOT is required to locate AAPT2." >&2
  exit 3
fi

AAPT2_PATH="${AAPT2_X86_64_PATH:-}"
if [[ -z "$AAPT2_PATH" ]]; then
  AAPT2_PATH="$(find "$SDK_ROOT/build-tools" -type f -name aapt2 2>/dev/null | sort -V | tail -n 1)"
fi
if [[ -z "$AAPT2_PATH" || ! -x "$AAPT2_PATH" ]]; then
  echo "No Android SDK AAPT2 binary was found under $SDK_ROOT/build-tools." >&2
  exit 4
fi

if command -v qemu-x86_64-static >/dev/null 2>&1; then
  exec qemu-x86_64-static -L /usr/x86_64-linux-gnu "$AAPT2_PATH" "$@"
fi
if command -v qemu-x86_64 >/dev/null 2>&1; then
  exec qemu-x86_64 -L /usr/x86_64-linux-gnu "$AAPT2_PATH" "$@"
fi

echo "No native ARM64 AAPT2 or QEMU x86_64 fallback is available." >&2
exit 5
