#!/usr/bin/env bash
# Local plan only by default. This script does not schedule, delete, restore,
# modify PITR, or change retention/IAM. An export can incur Firestore/storage cost.
set -euo pipefail

fail() { echo "ERROR: $*" >&2; exit 2; }
PROJECT_ID="${GCP_PROJECT_ID:-saint-angels-stories}"
DATABASE="${FIRESTORE_DATABASE:-(default)}"
BACKUP_BUCKET="${FIRESTORE_BACKUP_BUCKET:-}"
APPLY="${FIRESTORE_BACKUP_APPLY:-false}"
# EXPORT_DATE names the destination only. It never controls spending authorization.
EXPORT_DATE="${EXPORT_DATE:-$(/bin/date -u +%Y-%m-%d)}"
[[ $# -eq 0 ]] || fail "Configure via environment variables; positional arguments are not supported."
[[ "$APPLY" == true || "$APPLY" == false ]] || fail "FIRESTORE_BACKUP_APPLY must be true or false."
[[ "$PROJECT_ID" =~ ^[a-z][a-z0-9-]{4,28}[a-z0-9]$ ]] || fail "Invalid GCP_PROJECT_ID."
[[ "$DATABASE" == '(default)' || "$DATABASE" =~ ^[a-z]([a-z0-9-]{2,61}[a-z0-9])$ ]] || fail "Invalid FIRESTORE_DATABASE."
[[ "$EXPORT_DATE" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] || fail "EXPORT_DATE must be YYYY-MM-DD."
VALIDATED_DATE="$(/bin/date -u -d "$EXPORT_DATE" +%Y-%m-%d 2>/dev/null)" || fail "Invalid EXPORT_DATE calendar date."
[[ "$VALIDATED_DATE" == "$EXPORT_DATE" ]] || fail "Invalid EXPORT_DATE calendar date."

# Require a dedicated bucket root, not a prefix, query, wildcard, or URL authority.
# Deliberately restrict operational backup names to non-dotted 3–63 char buckets;
# this is a safe subset of GCS naming rules, not a claim to accept every GCS name.
if [[ -n "$BACKUP_BUCKET" ]]; then
  [[ "$BACKUP_BUCKET" =~ ^gs://([a-z0-9][a-z0-9-]{1,61}[a-z0-9])/?$ ]] || fail "FIRESTORE_BACKUP_BUCKET must be a gs:// bucket root (3–63 lowercase alphanumeric/hyphen characters; no object prefix)."
  BUCKET_NAME="${BASH_REMATCH[1]}"
  [[ ! "$BUCKET_NAME" =~ ^goog && "$BUCKET_NAME" != *google* && "$BUCKET_NAME" != *g00gle* ]] || fail "Reserved bucket name."
else
  [[ "$APPLY" == false ]] || fail "Set FIRESTORE_BACKUP_BUCKET to a dedicated access-controlled gs:// bucket root."
fi

if [[ "$APPLY" == true ]]; then
  SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
  # Shared CLI reads actual UTC; no user-controlled clock override. Both the
  # shared budget approval and backup-specific approval must be explicit true.
  node "$SCRIPT_DIR/assert-cloud-spend-authorized.mjs"
  [[ "${FIRESTORE_BACKUP_BUDGET_APPROVED:-false}" == true ]] || fail "Set FIRESTORE_BACKUP_BUDGET_APPROVED=true only after explicit owner approval of export/storage cost."
fi

if [[ -z "$BACKUP_BUCKET" ]]; then
  echo "DRY RUN: no export and no gcloud command. Set FIRESTORE_BACKUP_BUCKET to preview an export destination."
  exit 0
fi
DESTINATION="${BACKUP_BUCKET%/}/firestore/${PROJECT_ID}/${DATABASE}/${EXPORT_DATE}"
echo "Export plan: project=$PROJECT_ID database=$DATABASE destination=$DESTINATION"
if [[ "$APPLY" == false ]]; then
  echo "DRY RUN: no export and no gcloud command. Apply requires FIRESTORE_BACKUP_APPLY=true, actual UTC >= 2027-01-26, ALLOW_BILLABLE_CLOUD_OPERATIONS=true, and FIRESTORE_BACKUP_BUDGET_APPROVED=true."
  exit 0
fi

gcloud firestore export "$DESTINATION" \
  --project="$PROJECT_ID" \
  --database="$DATABASE" \
  --async \
  --quiet

echo "Export submitted asynchronously; completion and recoverability are NOT proven. No delete, retention, IAM, schedule, or PITR changes were made. Obtain separately authorized export-completion, restore/integrity, and measured RTO/RPO evidence."
