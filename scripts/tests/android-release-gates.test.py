#!/usr/bin/env python3
"""Real subprocess tests; no network/GitHub mutation, mocks, skips or production keys."""
from concurrent.futures import ThreadPoolExecutor
import base64
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
ALLOCATOR = ROOT / "scripts/android/allocate-version-code.py"
CERTIFICATE = ROOT / "scripts/android/validate-signing-certificate.py"
FLOOR = 2026122901
MAXIMUM = 2100000000
PREFIX = "refs/tags/android-version-code/"


def run(args, *, cwd=None, env=None, check=True):
    # Forbid Git transport except a local filesystem even if CI has credentials.
    environ = {**os.environ, "GIT_ALLOW_PROTOCOL": "file", "GIT_TERMINAL_PROMPT": "0"}
    for key in ("GITHUB_OUTPUT", "GITHUB_ENV", "GITHUB_STEP_SUMMARY"):
        environ.pop(key, None)
    environ.update(env or {})
    result = subprocess.run([str(arg) for arg in args], cwd=cwd, env=environ,
                            capture_output=True, text=True, timeout=90)
    if check and result.returncode:
        raise AssertionError(f"Fixture subprocess failed: {result.stdout} {result.stderr}")
    return result


class AllocatorTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="android-local-git-")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.remote = self.root / "remote.git"
        self.work = self.root / "work"
        run(["git", "init", "--bare", self.remote])
        run(["git", "init", self.work])
        run(["git", "config", "user.name", "Local fixture"], cwd=self.work)
        run(["git", "config", "user.email", "local-fixture@invalid.example"], cwd=self.work)
        (self.work / "fixture.txt").write_text("disposable local test only\n")
        run(["git", "add", "fixture.txt"], cwd=self.work)
        run(["git", "commit", "-m", "Local fixture, never pushed outside temporary bare repository"], cwd=self.work)
        self.head = run(["git", "rev-parse", "HEAD"], cwd=self.work).stdout.strip()
        run(["git", "remote", "add", "origin", self.remote], cwd=self.work)
        run(["git", "push", "origin", "HEAD:refs/heads/main"], cwd=self.work)

    def allocate(self, env=None, check=True, cwd=None):
        return run(["python3", ALLOCATOR], cwd=cwd or self.work, env=env, check=check)

    def refs(self):
        output = run(["git", "ls-remote", "--refs", self.remote, PREFIX + "*"], cwd=self.work).stdout
        return {int(line.split("\t")[1].removeprefix(PREFIX)): line.split("\t")[0]
                for line in output.splitlines()}

    def seed(self, suffix):
        run(["git", "push", "origin", f"HEAD:{PREFIX}{suffix}"], cwd=self.work)

    def test_first_allocation_above_delivered_floor(self):
        value = json.loads(self.allocate().stdout)
        self.assertEqual(value["version_code"], FLOOR + 1)
        self.assertEqual(value["reservation_ref"], PREFIX + str(FLOOR + 1))
        self.assertEqual(self.refs()[FLOOR + 1], value["reservation_oid"])

    def test_all_three_workflows_and_reruns_consume_fresh_codes(self):
        codes = []
        for workflow in ("android-release", "build-android-aab", "android-debug"):
            for attempt in ("1", "2", "3"):
                data = json.loads(self.allocate({"GITHUB_WORKFLOW": workflow,
                    "GITHUB_RUN_ATTEMPT": attempt, "GITHUB_RUN_NUMBER": "1"}).stdout)
                self.assertEqual(data["run_attempt"], attempt)
                codes.append(data["version_code"])
        self.assertEqual(codes, list(range(FLOOR + 1, FLOOR + 10)))

    def test_concurrent_same_commit_cross_checkout_reservations_are_unique(self):
        checkouts = []
        for i in range(12):
            checkout = self.root / f"checkout-{i}"
            run(["git", "clone", "--no-checkout", self.remote, checkout])
            run(["git", "checkout", "--detach", self.head], cwd=checkout)
            checkouts.append(checkout)
        def allocate(checkout):
            return json.loads(self.allocate(cwd=checkout).stdout)
        with ThreadPoolExecutor(max_workers=12) as executor:
            values = list(executor.map(allocate, checkouts))
        self.assertEqual(sorted(item["version_code"] for item in values), list(range(FLOOR + 1, FLOOR + 13)))
        self.assertEqual(len({item["reservation_oid"] for item in values}), 12)
        self.assertEqual(len(self.refs()), 12)

    def test_existing_high_water_mark_and_gaps_are_not_reused(self):
        self.seed(FLOOR + 93)
        self.assertEqual(json.loads(self.allocate().stdout)["version_code"], FLOOR + 94)

    def test_allocates_maximum_once_then_fails_closed(self):
        self.seed(MAXIMUM - 1)
        self.assertEqual(json.loads(self.allocate().stdout)["version_code"], MAXIMUM)
        failed = self.allocate(check=False)
        self.assertNotEqual(failed.returncode, 0)
        self.assertIn("space exhausted", failed.stderr)
        self.assertEqual(max(self.refs()), MAXIMUM)

    def test_malformed_reservation_fails_closed(self):
        self.seed("not-a-number")
        failed = self.allocate(check=False)
        self.assertNotEqual(failed.returncode, 0)
        self.assertIn("Malformed", failed.stderr)

    def test_out_of_range_reservation_fails_closed(self):
        self.seed(MAXIMUM + 1)
        failed = self.allocate(check=False)
        self.assertNotEqual(failed.returncode, 0)
        self.assertIn("outside permitted range", failed.stderr)

    def test_rejected_write_is_not_reported_as_a_reserved_code(self):
        hook = self.remote / "hooks" / "pre-receive"
        hook.write_text("#!/bin/sh\nexit 1\n")
        hook.chmod(0o700)
        failed = self.allocate(check=False)
        self.assertNotEqual(failed.returncode, 0)
        self.assertIn("rejected without a collision", failed.stderr)
        self.assertEqual(self.refs(), {})

    def test_github_output_is_written_only_after_reservation(self):
        output = self.root / "github-output"
        data = json.loads(self.allocate({"GITHUB_OUTPUT": str(output), "GITHUB_RUN_ATTEMPT": "7"}).stdout)
        self.assertIn(f"version_code={FLOOR + 1}\n", output.read_text())
        self.assertIn("run_attempt=7\n", output.read_text())
        self.assertIn(data["reservation_oid"], output.read_text())


class SigningTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory(prefix="android-test-only-certificates-")
        cls.root = Path(cls.temp.name)
        cls.password = "LOCAL-TEST-ONLY-password-not-a-production-secret"
        cls.base_env = {"CERT_FIXTURE_PASSWORD": cls.password}
        cls.fixtures = {}
        for name, start, days in (("valid", None, 365), ("expired", "2020/01/01 00:00:00", 1),
                                  ("future", "2099/01/01 00:00:00", 365), ("short", None, 2)):
            path = cls.root / (name + ".p12")
            args = ["keytool", "-genkeypair", "-keystore", path, "-storetype", "PKCS12",
                    "-storepass:env", "CERT_FIXTURE_PASSWORD", "-keypass:env", "CERT_FIXTURE_PASSWORD",
                    "-alias", "local-fixture", "-keyalg", "EC", "-groupname", "secp256r1",
                    "-dname", "CN=LOCAL TEST ONLY, O=Never production", "-validity", str(days)]
            if start:
                args.extend(["-startdate", start])
            run(args, env=cls.base_env)
            cert = cls.root / (name + ".pem")
            run(["keytool", "-exportcert", "-rfc", "-keystore", path,
                 "-storepass:env", "CERT_FIXTURE_PASSWORD", "-alias", "local-fixture", "-file", cert], env=cls.base_env)
            fingerprint = run(["openssl", "x509", "-in", cert, "-noout", "-sha256", "-fingerprint"]).stdout.strip().split("=", 1)[1]
            cls.fixtures[name] = (path, fingerprint)

    @classmethod
    def tearDownClass(cls):
        cls.temp.cleanup()

    def validate(self, fixture="valid", overrides=None, *extra):
        path, fingerprint = self.fixtures[fixture]
        env = {"KEYSTORE_PASSWORD": self.password, "KEY_ALIAS": "local-fixture",
               "PLAY_UPLOAD_CERT_SHA256": fingerprint, **(overrides or {})}
        result = run(["python3", CERTIFICATE, "--keystore", path, *extra], env=env, check=False)
        self.assertNotIn(self.password, result.stdout + result.stderr)
        return result

    def test_actual_keytool_export_openssl_sha_and_validity_pass(self):
        evidence = self.root / "public-evidence.json"
        result = self.validate("valid", None, "--evidence", evidence)
        self.assertEqual(result.returncode, 0, result.stderr)
        value = json.loads(result.stdout)
        self.assertEqual(value["status"], "PASS")
        self.assertEqual(value["minimum_remaining_days"], 30)
        self.assertEqual(json.loads(evidence.read_text()), value)
        self.assertEqual(value["sha256"], self.fixtures["valid"][1].replace(":", ""))
        self.assertIn("not_after", value)

    def test_fingerprint_mismatch_rejected(self):
        result = self.validate(overrides={"PLAY_UPLOAD_CERT_SHA256": "A" * 64})
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("does not match", result.stderr)

    def test_malformed_and_missing_fingerprints_rejected(self):
        for value in ("", "A" * 63, "SHA256: " + "A" * 64, "X" * 64):
            with self.subTest(value=value):
                self.assertNotEqual(self.validate(overrides={"PLAY_UPLOAD_CERT_SHA256": value}).returncode, 0)

    def test_expired_certificate_rejected_even_with_correct_sha(self):
        result = self.validate("expired")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("expired", result.stderr)

    def test_future_not_before_rejected_even_with_correct_sha(self):
        result = self.validate("future")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("not yet valid", result.stderr)

    def test_near_expiry_not_after_headroom_rejected(self):
        self.assertNotEqual(self.validate("short").returncode, 0)
        self.assertEqual(self.validate("short", None, "--minimum-days", "1").returncode, 0)

    def test_invalid_alias_password_and_absent_env_fail_without_secret_output(self):
        for override in ({"KEY_ALIAS": "missing"}, {"KEYSTORE_PASSWORD": "incorrect"},
                         {"KEYSTORE_PASSWORD": ""}, {"KEY_ALIAS": ""}):
            with self.subTest(override=override):
                self.assertNotEqual(self.validate(overrides=override).returncode, 0)

    def test_minimum_validity_cannot_be_disabled(self):
        self.assertNotEqual(self.validate("valid", None, "--minimum-days", "0").returncode, 0)


class WorkflowContractTests(unittest.TestCase):
    def test_downloadable_debug_uses_registered_identity_without_integrity_bypass(self):
        workflow = (ROOT / ".github/workflows/android-debug.yml").read_text()
        gradle = (ROOT / "android/app/build.gradle").read_text()
        self.assertIn('REGISTERED_DEBUG_SIGNING: "true"', workflow)
        self.assertIn("System.getenv('REGISTERED_DEBUG_SIGNING') ?: 'false'", gradle)
        self.assertIn("registeredDebugSigning && (!isCustomerBuild || !keystorePropertiesFile.exists())", gradle)
        self.assertRegex(gradle, r"debug \{\s+if \(registeredDebugSigning\) \{\s+signingConfig signingConfigs.release")
        self.assertLess(workflow.index("name: Prepare registered signing identity"), workflow.index("run: ./gradlew"))
        self.assertIn("rm -f android/app/google-services.json android/keystore.properties release.jks", workflow)
        self.assertIn('debugImplementation "com.google.firebase:firebase-appcheck-debug:', gradle)
        self.assertNotRegex(gradle, r'(?m)^\s*implementation\s+["\']com\.google\.firebase:firebase-appcheck-debug')
        application = (ROOT / "android/app/src/main/java/com/saintangelsstories/app/SaintAngelsApplication.java").read_text()
        self.assertIn("AppCheckProviderInstaller.install", application)
        self.assertNotIn("DebugAppCheckProviderFactory", application)
        release = (ROOT / "android/app/src/release/java/com/saintangelsstories/app/AppCheckProviderInstaller.java").read_text()
        self.assertIn("PlayIntegrityAppCheckProviderFactory", release)
        self.assertNotRegex(release, r"DebugAppCheck|debug_token|SAINT_ANGELS_APP_CHECK_DEBUG_TOKEN")
        self.assertIn("path: private-debug-artifacts/app-customer-debug.apk.enc", workflow)
        self.assertIn("path: private-native-artifacts/native-diagnostics.zip.enc", workflow)

    def test_actual_debug_signing_step_rejects_missing_or_wrong_certificate(self):
        workflow = (ROOT / ".github/workflows/android-debug.yml").read_text()
        block = workflow.split("      - name: Prepare registered signing identity for the private Debug APK\n", 1)[1].split("      - name:", 1)[0]
        code = "\n".join(line[10:] for line in block.split("        run: |\n", 1)[1].splitlines() if line.startswith("          "))
        with tempfile.TemporaryDirectory(prefix="debug-signing-local-fixture-") as temporary:
            root = Path(temporary)
            (root / "android").mkdir()
            (root / "scripts/android").mkdir(parents=True)
            shutil.copy2(CERTIFICATE, root / "scripts/android/validate-signing-certificate.py")
            password = "LOCAL-FIXTURE-ONLY-not-an-app-secret"
            key = root / "fixture.p12"
            environment = {"KEYSTORE_PASSWORD": password, "KEY_PASSWORD": password, "KEY_ALIAS": "local-fixture"}
            run(["keytool", "-genkeypair", "-keystore", key, "-storetype", "PKCS12", "-storepass:env", "KEYSTORE_PASSWORD",
                 "-keypass:env", "KEY_PASSWORD", "-alias", "local-fixture", "-keyalg", "EC", "-groupname", "secp256r1",
                 "-dname", "CN=LOCAL DEBUG FIXTURE, O=Never production", "-validity", "365"], env=environment)
            certificate = root / "fixture.pem"
            run(["keytool", "-exportcert", "-rfc", "-keystore", key, "-storepass:env", "KEYSTORE_PASSWORD",
                 "-alias", "local-fixture", "-file", certificate], env=environment)
            fingerprint = run(["openssl", "x509", "-in", certificate, "-noout", "-sha256", "-fingerprint"]).stdout.strip().split("=", 1)[1]
            environment.update({"KEYSTORE_BASE64": base64.b64encode(key.read_bytes()).decode(), "PLAY_UPLOAD_CERT_SHA256": fingerprint})
            for overrides, expected in (({}, 0), ({"PLAY_UPLOAD_CERT_SHA256": "A" * 64}, 1), ({"KEYSTORE_BASE64": ""}, 1)):
                result = run(["bash", "-c", code], cwd=root, env={**environment, **overrides}, check=False)
                self.assertEqual(result.returncode == 0, expected == 0, result.stderr)
                self.assertNotIn(password, result.stdout + result.stderr)
                self.assertNotIn(environment["KEYSTORE_BASE64"], result.stdout + result.stderr)
            self.assertEqual((root / "release.jks").read_bytes(), key.read_bytes())
            self.assertEqual((root / "android/keystore.properties").stat().st_mode & 0o777, 0o600)

    def test_shared_allocator_permission_scope_rerun_gate_and_billing_defaults(self):
        for workflow in ("android-release.yml", "build-android-aab.yml", "android-debug.yml"):
            text = (ROOT / ".github/workflows" / workflow).read_text()
            self.assertEqual(text.count("contents: write"), 1)
            self.assertIn("python3 scripts/android/allocate-version-code.py", text)
            self.assertIn("needs: allocate-version", text)
            self.assertIn("ANDROID_VERSION_CODE: ${{ needs.allocate-version.outputs.version_code }}", text)
            self.assertNotRegex(text, r"ANDROID_VERSION_CODE:.*run_number")
            self.assertIn('test "$RESERVED_ATTEMPT" = "$GITHUB_RUN_ATTEMPT"', text)
            if workflow == "android-release.yml":
                self.assertIn("GOOGLE_PLAY_BILLING_ENABLED: ${{ github.event_name == 'workflow_dispatch' && inputs.enable_billing && 'true' || 'false' }}", text)
                self.assertRegex(text, r"enable_billing:[\s\S]*?default: false")
            else:
                self.assertIn('GOOGLE_PLAY_BILLING_ENABLED: "false"', text)
            self.assertIn('GOOGLE_PLAY_RTDN_ENABLED: "false"', text)
            self.assertIn("run: python3 scripts/tests/android-release-gates.test.py", text)
            # Execute the actual partial-rerun guard, not just a regex assertion.
            code = re.search(r'          (test "\$RESERVED_ATTEMPT" = "\$GITHUB_RUN_ATTEMPT"[^\n]+)', text).group(1)
            self.assertEqual(run(["bash", "-c", code], env={"RESERVED_ATTEMPT": "3", "GITHUB_RUN_ATTEMPT": "3"}, check=False).returncode, 0)
            self.assertNotEqual(run(["bash", "-c", code], env={"RESERVED_ATTEMPT": "2", "GITHUB_RUN_ATTEMPT": "3"}, check=False).returncode, 0)

    def test_both_release_workflows_gate_signing_before_build_and_disable_runtime_billing(self):
        for name in ("android-release.yml", "build-android-aab.yml"):
            text = (ROOT / ".github/workflows" / name).read_text()
            self.assertIn("PLAY_UPLOAD_CERT_SHA256: ${{ secrets.PLAY_UPLOAD_CERT_SHA256 }}", text)
            if name == "android-release.yml":
                self.assertIn('window.SAINT_ANGELS_GOOGLE_PLAY_BILLING_ENABLED = ${process.env.GOOGLE_PLAY_BILLING_ENABLED === "true"};', text)
            else:
                self.assertIn("window.SAINT_ANGELS_GOOGLE_PLAY_BILLING_ENABLED = false;", text)
            self.assertIn("python3 scripts/android/validate-signing-certificate.py --keystore release.jks", text)
            self.assertLess(text.index("validate-signing-certificate.py"), text.index("run: ./gradlew"))

    def test_actual_commerce_source_guard_and_native_date_budget_guards_fail_closed(self):
        text = (ROOT / ".github/workflows/android-release.yml").read_text()
        block = text.split("      - name: Assert exact source and optional commerce authorization\n", 1)[1].split("      - name:", 1)[0]
        code = "\n".join(line[10:] for line in block.split("        run: |\n", 1)[1].splitlines() if line.startswith("          "))
        head = run(["git", "rev-parse", "HEAD"], cwd=ROOT).stdout.strip()
        common = {"EXPECTED_COMMIT": head, "GOOGLE_PLAY_BILLING_ENABLED": "false", "ALLOW_BILLABLE_CLOUD_OPERATIONS": "false"}
        self.assertEqual(run(["bash", "-c", code], cwd=ROOT, env=common, check=False).returncode, 0)
        for overrides in ({"EXPECTED_COMMIT": "0" * 40}, {"EXPECTED_COMMIT": "not-a-sha"},
                          {"GOOGLE_PLAY_BILLING_ENABLED": "true"}, {"GOOGLE_PLAY_BILLING_ENABLED": "true", "EXPECTED_COMMIT": ""}):
            self.assertNotEqual(run(["bash", "-c", code], cwd=ROOT, env={**common, **overrides}, check=False).returncode, 0)
        gradle = (ROOT / "android/app/build.gradle").read_text()
        self.assertIn("System.getenv('GOOGLE_PLAY_BILLING_ENABLED') ?: 'false'", gradle)
        for guard in ("!isReleaseTask", "System.getenv('ALLOW_BILLABLE_CLOUD_OPERATIONS') != 'true'",
                      "System.getenv('SHELF_COMMERCE_APPROVED') != 'true'", "2027-01-26T00:00:00Z"):
            self.assertIn(guard, gradle)

    def test_actual_runtime_writers_stamp_version_disable_billing_and_preserve_firebase(self):
        def node_step(text, name):
            block = text.split(f"      - name: {name}\n", 1)[1].split("      - name:", 1)[0]
            return block.split("          node <<'NODE'\n", 1)[1].split("          NODE", 1)[0].replace("          ", "")
        for name in ("android-release.yml", "build-android-aab.yml", "android-debug.yml"):
            with self.subTest(workflow=name), tempfile.TemporaryDirectory(prefix="android-runtime-fixture-") as temporary:
                root = Path(temporary)
                (root / "android/app").mkdir(parents=True)
                (root / "public").mkdir()
                config = {"appId": "local-fixture-app", "apiKey": "not-a-real-key", "projectId": "local-fixture"}
                runtime = root / "public/runtime-config.js"
                runtime.write_text("window.__FIREBASE_CONFIG__ = " + json.dumps(config) + ";\n"
                    "window.SAINT_ANGELS_GOOGLE_PLAY_BILLING_ENABLED = false;\nwindow.SAINT_ANGELS_OTA_ENABLED = false;\n"
                    "window.SAINT_ANGELS_APP_VERSION = 'old-version';\n")
                services = {"project_info": {"project_id": "local-fixture", "project_number": "123", "storage_bucket": "local-fixture-bucket"},
                    "client": [{"client_info": {"mobilesdk_app_id": "local-fixture-app", "android_client_info": {"package_name": "com.saintangelsstories.app"}},
                                "api_key": [{"current_key": "not-a-real-key"}]}]}
                (root / "android/app/google-services.json").write_text(json.dumps(services))
                text = (ROOT / ".github/workflows" / name).read_text()
                step = "Stamp allocated app display version without changing Firebase or safety defaults" if name == "android-debug.yml" else "Write Firebase configuration"
                script = node_step(text, step)
                env = {"ANDROID_VERSION_NAME": "1.0.2026122999", "CLOUD_RUN_URL": "https://fixture.invalid", "OTA_ENABLED": "false", "OTA_MANIFEST_URL": ""}
                run(["node", "-e", script], cwd=root, env=env)
                check = ("const fs=require('fs'),vm=require('vm'),assert=require('assert/strict'); const c={window:{}}; "
                    "vm.runInNewContext(fs.readFileSync('public/runtime-config.js','utf8'),c); "
                    "assert.equal(c.window.SAINT_ANGELS_APP_VERSION,'1.0.2026122999'); "
                    "assert.equal(c.window.SAINT_ANGELS_GOOGLE_PLAY_BILLING_ENABLED,false); "
                    "assert.equal(c.window.SAINT_ANGELS_OTA_ENABLED,false); "
                    "assert.equal(c.window.__FIREBASE_CONFIG__.appId,'local-fixture-app');")
                run(["node", "-e", check], cwd=root)
                if name == "android-debug.yml":
                    run(["node", "-e", script], cwd=root, env=env)
                    self.assertEqual(runtime.read_text().count("window.SAINT_ANGELS_APP_VERSION ="), 1)
                    runtime.write_text(runtime.read_text().replace("BILLING_ENABLED = false", "BILLING_ENABLED = true"))
                    self.assertNotEqual(run(["node", "-e", script], cwd=root, env=env, check=False).returncode, 0)

    def test_ota_spend_gate_precedes_credentials_and_checks_actual_parent_function(self):
        text = (ROOT / ".github/workflows/android-release.yml").read_text()
        self.assertIn("ALLOW_BILLABLE_CLOUD_OPERATIONS: ${{ vars.ALLOW_BILLABLE_CLOUD_OPERATIONS || 'false' }}", text)
        self.assertIn("if: env.OTA_ENABLED == 'true'\n        run: node scripts/assert-cloud-spend-authorized.mjs", text)
        # GitHub actions are deliberately pinned to immutable SHAs. Keep the
        # ordering assertion independent of whether an older fixture shows a
        # floating v2 tag or the production SHA pin.
        spend_gate = text.index("run: node scripts/assert-cloud-spend-authorized.mjs")
        auth_action = text.find("uses: google-github-actions/auth@")
        self.assertNotEqual(auth_action, -1, "OTA auth action must remain present")
        self.assertLess(spend_gate, auth_action)
        module = (ROOT / "scripts/assert-cloud-spend-authorized.mjs").as_uri()
        code = (f"import {{ assertCloudSpendingAuthorized as check }} from {json.dumps(module)}; "
                "import assert from 'node:assert/strict'; "
                "assert.throws(() => check({now: '2027-01-25T23:59:59Z', approved: 'true'}), /LOCKED/); "
                "assert.throws(() => check({now: '2027-01-26T00:00:00Z', approved: 'false'}), /APPROVAL_REQUIRED/); "
                "assert.equal(check({now: '2027-01-26T00:00:00Z', approved: 'true'}), true);")
        self.assertEqual(run(["node", "--input-type=module", "-e", code]).returncode, 0)

    def test_offline_runner_has_no_online_bootstrap_or_auth_mock_and_upload_precedes_test_setup(self):
        workflow = (ROOT / ".github/workflows/android-debug.yml").read_text()
        marker = "contains(github.event.head_commit.message, '[native-offline]')"
        self.assertEqual(workflow.count(marker), 6)
        for step in ["Require free public Linux x86_64 KVM for offline test", "Assemble opt-in instrumentation APK only",
                     "Run only actual native offline checks", "Encrypt private native diagnostics even on failure", "Upload opt-in emulator diagnostics even on failure"]:
            block = workflow.split(f"      - name: {step}\n", 1)[1].split("      - name:", 1)[0]
            self.assertIn(marker, block)
            self.assertIn("github.event_name == 'workflow_dispatch' && inputs.run_ui_tests == true", block)
        self.assertIn("runs-on: ubuntu-latest", workflow)
        self.assertIn("arch: x86_64", workflow)
        self.assertIn("target: default", workflow)
        self.assertIn('test "$REPOSITORY_IS_PRIVATE" = false', workflow)
        self.assertIn("test -c /dev/kvm", workflow)
        self.assertLess(workflow.index("name: Upload debug APK"), workflow.index("name: Require free public"))
        self.assertNotIn("SettingsWebViewTest", workflow)
        script = (ROOT / "scripts/android/run-native-offline-check.sh").read_text()
        self.assertLess(script.index('bash scripts/android/deny-device-egress.sh'), script.index('adb install -r "$apk"'))
        self.assertIn("sha256sum \"$apk\"", script)
        self.assertIn("NativeOfflineBootTest", script)
        self.assertNotIn("curl ", script)
        device = (ROOT / "scripts/android/deny-device-egress.sh").read_text()
        self.assertIn("for tool in iptables ip6tables", device)
        self.assertIn('"$tool" -w -I OUTPUT 1 -j SA_OFFLINE', device)
        self.assertIn('"$tool" -w -A SA_OFFLINE -j REJECT', device)
        native = (ROOT / "android/app/src/androidTest/java/com/saintangelsstories/app/NativeOfflineBootTest.java").read_text()
        self.assertNotRegex(native, r"assumeTrue|@Ignore|setWebViewClient|window\.fetch\s*=|XMLHttpRequest\.prototype")
        self.assertLess(native.index('requireFirewall("before-launch")'), native.index("ActivityScenario.launch"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
