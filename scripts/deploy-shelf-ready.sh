#!/usr/bin/env bash
# Local plan by default. No auth, builds, cloud reads/writes, billing or deploy now.
# Future apply requires actual UTC>=2027-01-26 and explicit owner budget approval.
set -euo pipefail
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
exec node infra/shelf/cutover.mjs "$@"
