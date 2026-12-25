#!/usr/bin/env bash
# Stage Cloud Monitoring policies for Phase 3. This script is intentionally dry-run
# unless APPLY_PRODUCTION_MONITORING=true is supplied by the owner.
set -euo pipefail

PROJECT_ID="${GCP_PROJECT_ID:-saint-angels-stories}"
REGION="${GCP_REGION:-europe-west2}"
SERVICE="${CLOUD_RUN_SERVICE:-saint-angels-stories-api}"
WORKER_SERVICE="${CLOUD_RUN_WORKER_SERVICE:-saint-angels-stories-worker}"
NOTIFICATION_CHANNEL="${MONITORING_NOTIFICATION_CHANNEL:-}"
APPLY="${APPLY_PRODUCTION_MONITORING:-false}"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

cat > "$TMP_DIR/api-5xx.json" <<EOF
{
  "displayName": "Saint Angels Stories API — 5xx rate",
  "combiner": "OR",
  "conditions": [{
    "displayName": "Cloud Run 5xx responses",
    "conditionThreshold": {
      "filter": "resource.type=\\\"cloud_run_revision\\\" AND resource.labels.service_name=\\\"$SERVICE\\\" AND metric.type=\\\"run.googleapis.com/request_count\\\" AND metric.labels.response_code_class=\\\"5xx\\\"",
      "comparison": "COMPARISON_GT",
      "thresholdValue": 0.05,
      "duration": "300s",
      "aggregations": [{"alignmentPeriod":"300s","perSeriesAligner":"ALIGN_RATE","crossSeriesReducer":"REDUCE_SUM","groupByFields":["resource.labels.service_name"]}]
    }
  }],
  "alertStrategy": {"autoClose": "1800s"},
  "documentation": {"content": "Owner action: inspect Cloud Run, Firebase, Vertex AI, and task logs. This alert does not shut services off."}
}
EOF

cat > "$TMP_DIR/api-latency.json" <<EOF
{
  "displayName": "Saint Angels Stories API — p99 latency",
  "combiner": "OR",
  "conditions": [{
    "displayName": "Cloud Run p99 request latency",
    "conditionThreshold": {
      "filter": "resource.type=\\\"cloud_run_revision\\\" AND resource.labels.service_name=\\\"$SERVICE\\\" AND metric.type=\\\"run.googleapis.com/request_latencies\\\"",
      "comparison": "COMPARISON_GT",
      "thresholdValue": 3000,
      "duration": "600s",
      "aggregations": [{"alignmentPeriod":"300s","perSeriesAligner":"ALIGN_PERCENTILE_99","crossSeriesReducer":"REDUCE_MAX","groupByFields":["resource.labels.service_name"]}]
    }
  }],
  "alertStrategy": {"autoClose": "1800s"},
  "documentation": {"content": "Owner action: inspect latency traces and Cloud Tasks backlog. This alert does not shut services off."}
}
EOF

cat > "$TMP_DIR/tasks-depth.json" <<EOF
{
  "displayName": "Saint Angels Stories — Cloud Tasks backlog",
  "combiner": "OR",
  "conditions": [{
    "displayName": "Cloud Tasks queue depth",
    "conditionThreshold": {
      "filter": "resource.type=\\\"cloud_tasks_queue\\\" AND metric.type=\\\"cloudtasks.googleapis.com/queue/depth\\\"",
      "comparison": "COMPARISON_GT",
      "thresholdValue": 100,
      "duration": "900s",
      "aggregations": [{"alignmentPeriod":"300s","perSeriesAligner":"ALIGN_MAX","crossSeriesReducer":"REDUCE_MAX"}]
    }
  }],
  "alertStrategy": {"autoClose": "1800s"},
  "documentation": {"content": "Owner action: inspect worker health, retries, and queue age. This alert does not delete tasks or stop billing."}
}
EOF

cat > "$TMP_DIR/billing-owner-only.json" <<EOF
{
  "displayName": "Saint Angels Stories — billing verification errors",
  "combiner": "OR",
  "conditions": [{
    "displayName": "Billing verification error log",
    "conditionMatchedLog": {
      "filter": "resource.type=\\\"cloud_run_revision\\\" AND resource.labels.service_name=\\\"$SERVICE\\\" AND severity>=ERROR AND (textPayload:\\\"billing verification\\\" OR jsonPayload.message:\\\"billing verification\\\")"
    }
  }],
  "documentation": {"content": "Owner-only notification. Investigate payment verification and Google Play Developer API errors. No automatic shutoff or entitlement change is performed by this policy."}
}
EOF

for policy in "$TMP_DIR"/*.json; do
  echo "Prepared $(basename "$policy")"
  if [[ "$APPLY" == "true" ]]; then
    gcloud monitoring policies create --project="$PROJECT_ID" --policy-from-file="$policy" \
      ${NOTIFICATION_CHANNEL:+--notification-channels="$NOTIFICATION_CHANNEL"}
  fi
done

if [[ "$APPLY" != "true" ]]; then
  echo "DRY RUN: no production monitoring policy was created. Set APPLY_PRODUCTION_MONITORING=true after owner approval."
fi
