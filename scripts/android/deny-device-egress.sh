#!/usr/bin/env bash
# Disposable rooted emulator only. Fail closed; never probe a public endpoint.
set -euo pipefail
out="${1:-ui-test-results}"
mkdir -p "$out"
adb root > "$out/adb-root.txt" 2>&1
adb wait-for-device
adb shell id > "$out/device-root.txt"
grep -Eq 'uid=0\(root\)' "$out/device-root.txt" || { echo 'BLOCKED: adb root not established' >&2; exit 1; }
adb shell getprop ro.kernel.qemu > "$out/emulator-property.txt"
grep -q '^1' "$out/emulator-property.txt" || { echo 'BLOCKED: disposable emulator required' >&2; exit 1; }
adb shell su 0 id > "$out/instrumentation-root.txt"
grep -Eq 'uid=0\(root\)' "$out/instrumentation-root.txt" || { echo 'BLOCKED: instrumentation cannot inspect firewall as root' >&2; exit 1; }
adb shell sh -s > "$out/firewall-install.txt" 2>&1 <<'DEVICE'
set -eu
# Block every non-loopback OUTPUT packet, including DNS, IPv6, LAN and host
# gateway traffic. Local Capacitor https://localhost remains usable. No UID
# exemptions, Wi-Fi-only toggle, JS mocks or public connectivity probes.
for tool in iptables ip6tables; do
  "$tool" -w -N SA_OFFLINE
  "$tool" -w -A SA_OFFLINE -o lo -j RETURN
  "$tool" -w -A SA_OFFLINE -j REJECT
  "$tool" -w -I OUTPUT 1 -j SA_OFFLINE
  "$tool" -w -C OUTPUT -j SA_OFFLINE
  "$tool" -w -C SA_OFFLINE -o lo -j RETURN
  "$tool" -w -C SA_OFFLINE -j REJECT
  test "$("$tool" -w -S OUTPUT | sed -n '2p')" = '-A OUTPUT -j SA_OFFLINE'
  test "$("$tool" -w -S SA_OFFLINE | wc -l)" -eq 3
  "$tool" -w -S OUTPUT
  "$tool" -w -S SA_OFFLINE
  "$tool" -w -L SA_OFFLINE -n -v -x
 done
printf 'OFFLINE_FIREWALL_READY ipv4=deny ipv6=deny root=verified before_app_launch=true\n'
DEVICE
grep -q 'OFFLINE_FIREWALL_READY ipv4=deny ipv6=deny root=verified before_app_launch=true' "$out/firewall-install.txt"
cat "$out/firewall-install.txt"
