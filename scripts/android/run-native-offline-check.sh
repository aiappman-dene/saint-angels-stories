#!/usr/bin/env bash
set -euo pipefail
out=ui-test-results
apk=ui-test-apk/app-customer-debug.apk
test_apk=android/app/build/outputs/apk/androidTest/customer/debug/app-customer-debug-androidTest.apk
package=com.saintangelsstories.app
mkdir -p "$out"
round=0
phase=setup
phase_out=
# Capture diagnostics on every exit, including firewall failure. Never remove
# egress rules during this job. Only the ephemeral emulator is terminated.
collect_phase() {
  timeout 15s adb logcat -d -v threadtime > "$phase_out/logcat-round-$round-$phase.txt" 2>&1
  timeout 15s adb exec-out screencap -p > "$phase_out/screen-round-$round-$phase.png"
  mkdir -p "$phase_out/native"
  timeout 30s adb pull /sdcard/Android/data/com.saintangelsstories.app/files/offline-evidence "$phase_out/native" > "$phase_out/pull-evidence-round-$round-$phase.txt" 2>&1
}
collect() {
  set +e
  if test -n "$phase_out"; then collect_phase; fi
  timeout 15s adb logcat -d -v threadtime > "$out/logcat.txt" 2>&1
  timeout 15s adb exec-out screencap -p > "$out/final-screen.png"
  timeout 15s adb shell su 0 iptables -L SA_OFFLINE -n -v -x > "$out/ipv4-final.txt" 2>&1
  timeout 15s adb shell su 0 ip6tables -L SA_OFFLINE -n -v -x > "$out/ipv6-final.txt" 2>&1
  timeout 30s adb pull /sdcard/Android/data/com.saintangelsstories.app/files/offline-evidence "$out/native" > "$out/pull-evidence.txt" 2>&1
}
trap collect EXIT
# Validate the complete deny rules, not only a jump that could point at an empty
# chain. The native test independently checks these same rules before each boot.
require_firewall() {
  local label="$1" tool
  for tool in iptables ip6tables; do
    adb shell su 0 "$tool" -w -S OUTPUT | tr -d '\r' > "$out/$label-$tool-output.txt"
    adb shell su 0 "$tool" -w -S SA_OFFLINE | tr -d '\r' > "$out/$label-$tool-chain.txt"
    test "$(sed -n '2p' "$out/$label-$tool-output.txt")" = '-A OUTPUT -j SA_OFFLINE'
    test "$(wc -l < "$out/$label-$tool-chain.txt")" -eq 3
    test "$(sed -n '1p' "$out/$label-$tool-chain.txt")" = '-N SA_OFFLINE'
    test "$(sed -n '2p' "$out/$label-$tool-chain.txt")" = '-A SA_OFFLINE -o lo -j RETURN'
    tail -n 1 "$out/$label-$tool-chain.txt" | grep -Eq '^-A SA_OFFLINE -j REJECT( --reject-with (icmp-port-unreachable|icmp6-port-unreachable))?$'
  done
}
sha256sum "$apk" > "$out/tested-apk.sha256"
sha256sum "$test_apk" > "$out/test-apk.sha256"
adb shell dumpsys webviewupdate > "$out/webview.txt"
bash scripts/android/deny-device-egress.sh "$out"
require_firewall before-install
# IPv4 AND IPv6 denial must succeed before any target app install or launch.
adb install -r "$apk"
adb install -r "$test_apk"
for round in 1 2 3; do
  round_out="$out/round-$round"
  mkdir -p "$round_out"
  phase=baseline
  phase_out="$round_out"
  require_firewall "round-$round-before-clear"
  # Every round has an independent baseline; never clear between its two phases.
  adb shell pm clear com.saintangelsstories.app | tr -d '\r' | tee "$round_out/pm-clear-round-$round.txt"
  grep -qx 'Success' "$round_out/pm-clear-round-$round.txt"
  for phase in cold-start process-restart; do
    phase_out="$round_out/$phase"
    mkdir -p "$phase_out"
    require_firewall "round-$round-$phase-before"
    adb logcat -c
    if test "$phase" = process-restart; then
      # Instrumentation may terminate its own process on completion. Launch the
      # actual installed Activity (no altered app/auth state) so a real live PID
      # is proven before force-stop. The native restart test verifies the marker
      # written by this round's cold-start survived in the real WebView storage.
      adb shell am start -W -n "$package/.MainActivity" > "$phase_out/start-before-stop-round-$round.txt" 2>&1
      grep -Eq '^Status: ok\r?$' "$phase_out/start-before-stop-round-$round.txt"
      adb shell pidof "$package" | tr -d '\r' > "$phase_out/pid-before-stop-round-$round.txt"
      grep -Eq '^[0-9]+( [0-9]+)*$' "$phase_out/pid-before-stop-round-$round.txt"
      adb shell am force-stop "$package"
      set +e
      adb shell pidof "$package" > "$phase_out/pid-after-stop-round-$round.txt" 2> "$phase_out/pid-after-stop-error-round-$round.txt"
      stopped=$?
      set -e
      # Only pidof's explicit no-process status with no output proves a stop.
      # An adb disconnect/permission error must never count as a successful stop.
      if test "$stopped" -ne 1 || test -s "$phase_out/pid-after-stop-round-$round.txt" || test -s "$phase_out/pid-after-stop-error-round-$round.txt"; then
        echo 'BLOCKED: target process stop was not strictly verified' >&2
        exit 1
      fi
    fi
    log="$phase_out/instrumentation-round-$round-$phase.txt"
    set +e
    timeout 480s adb shell am instrument -w -r -e class com.saintangelsstories.app.NativeOfflineBootTest -e runNativeOfflineTest true -e offlinePhase "$phase" com.saintangelsstories.app.test/androidx.test.runner.AndroidJUnitRunner > "$log" 2>&1
    result=$?
    set -e
    cat "$log"
    if test "$result" -ne 0 || ! grep -Eq '^OK \(1 test\)\r?$' "$log" || grep -Eiq 'FAILURES!!!|INSTRUMENTATION_FAILED|Process crashed|shortMsg=|ignored|skipped|TODO' "$log"; then
      echo "FAIL/BLOCKED: native offline round $round $phase did not prove readiness; inspect raw evidence" >&2
      exit 1
    fi
    require_firewall "round-$round-$phase-after"
    # Pull before the next pm clear destroys on-device phase directories.
    collect_phase
  done
done
# Independent post-run check ensures neither boot nor test removed firewall.
require_firewall after-all-rounds
printf 'PASS: three independent native offline assets/cold-start/process-restart rounds; no authenticated service proof\n' > "$out/scope.txt"
