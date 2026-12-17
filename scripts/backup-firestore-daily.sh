#!/usr/bin/env bash
# Daily Firestore export for Phase 3. This script does not run automatically in staging.
# Schedule it with Cloud Scheduler/Cloud Run only after the owner selects a retention
# policy and an access-controlled backup bucket.
set -euo pipefail

PROJECT_ID="${GCP_PROJECT_ID:-saint-angels-stories}"
DATABASE="${FIRESTORE_DATABASE:-\(default\)}"
BACKUP_BUCKET="${FIRESTORE_BACKUP_BUCKET:-}"
EXPORT_DATE="${EXPORT_DATE:-$(date -u +%Y-%m-%d)}"

if [[ -z "$BACKUP_BUCKET" ]]; then
  echo "Set FIRESTORE_BACKUP_BUCKET to a dedicated, access-controlled gs:// bucket." >&2
  exit 2
fi

case "$BACKUP_BUCKET" in
  gs://*) ;;
  *) echo "FIRESTORE_BACKUP_BUCKET must start with gs://" >&2; exit 2;;
esac

DESTINATION="${BACKUP_BUCKET%/}/firestore/${PROJECT_ID}/${EXPORT_DATE}"
echo "Starting Firestore export: project=$PROJECT_ID database=$DATABASE destination=$DESTINATION"
gcloud firestore export "$DESTINATION" \
  --project="$PROJECT_ID" \
  --database="$DATABASE" \
  --async

echo "Export submitted. Configure bucket retention, CMEK/IAM, lifecycle deletion, and restore drills before Phase 3."
