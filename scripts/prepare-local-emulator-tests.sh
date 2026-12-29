#!/usr/bin/env bash
# Download public test tooling only. No Firebase login, project access, or cloud
# requests: the setup command downloads the standalone Firestore emulator JAR.
set -euo pipefail
base="${RUNNER_TEMP:-${TMPDIR:-/tmp}}/saint-angels-emulator-tests"
mkdir -p "$base/tools" "$base/config/configstore"
printf '{"usage":false}\n' > "$base/config/configstore/firebase-tools.json"
npm install --prefix "$base/tools" --no-audit --no-fund --save-exact \
  @firebase/rules-unit-testing@5.0.2 firebase@12.19.0 firebase-tools@15.0.0
export OPERATIONS_EMULATOR_TOOLS="$base/tools/node_modules"
export XDG_CONFIG_HOME="$base/config"
unset GOOGLE_APPLICATION_CREDENTIALS FIREBASE_TOKEN GOOGLE_OAUTH_ACCESS_TOKEN
unset CLOUDSDK_AUTH_ACCESS_TOKEN CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE
node "$OPERATIONS_EMULATOR_TOOLS/firebase-tools/lib/bin/firebase.js" setup:emulators:firestore --non-interactive
if test -n "${GITHUB_ENV:-}"; then
  printf 'OPERATIONS_EMULATOR_TOOLS=%s\nXDG_CONFIG_HOME=%s\nJAVA_TOOL_OPTIONS=-Xmx1536m\n' \
    "$OPERATIONS_EMULATOR_TOOLS" "$XDG_CONFIG_HOME" >> "$GITHUB_ENV"
else
  printf 'Local tests prepared. Set OPERATIONS_EMULATOR_TOOLS=%s and XDG_CONFIG_HOME=%s before npm test.\n' \
    "$OPERATIONS_EMULATOR_TOOLS" "$XDG_CONFIG_HOME"
fi
