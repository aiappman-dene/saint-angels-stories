#!/usr/bin/env bash
# Local policy generation only by default. Never schedules work or changes services.
# Apply is separately owner-authorized, budget-approved, and blocked through 2027-01-25 UTC.
set -euo pipefail
umask 077

# Full shelf manifests cover both environments, independent Scheduler failure,
# durable pending-job oldest age and complete-scan heartbeat absence. Default
# remains local generation; no existing policies, channels or backups deleted.
if [[ -n "${SHELF_READY_CONFIG:-}" ]]; then
  SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
  exec node "$SCRIPT_DIR/../infra/shelf/stage-monitoring.mjs" "$@"
fi

fail() { echo "ERROR: $*" >&2; exit 2; }
PROJECT_ID="${GCP_PROJECT_ID:-saint-angels-stories}"
REGION="${GCP_REGION:-europe-west2}"
SERVICE="${CLOUD_RUN_SERVICE:-saint-angels-stories-api}"
WORKER_SERVICE="${CLOUD_RUN_WORKER_SERVICE:-saint-angels-stories-worker}"
QUEUE_ID="${CLOUD_TASKS_QUEUE_ID:-story-generation-production}"
QUEUE_REGION="${CLOUD_TASKS_LOCATION:-$REGION}"
NOTIFICATION_CHANNEL="${MONITORING_NOTIFICATION_CHANNEL:-}"
APPLY="${APPLY_PRODUCTION_MONITORING:-false}"
[[ $# -eq 0 ]] || fail "Configure via environment variables; positional arguments are not supported."
[[ "$APPLY" == true || "$APPLY" == false ]] || fail "APPLY_PRODUCTION_MONITORING must be true or false."
[[ "$PROJECT_ID" =~ ^[a-z][a-z0-9-]{4,28}[a-z0-9]$ ]] || fail "Invalid GCP_PROJECT_ID."
[[ "$REGION" =~ ^[a-z]+-[a-z]+[0-9]+$ && "$QUEUE_REGION" =~ ^[a-z]+-[a-z]+[0-9]+$ ]] || fail "Invalid region."
[[ "$SERVICE" =~ ^[a-z]([a-z0-9-]{0,61}[a-z0-9])?$ && "$WORKER_SERVICE" =~ ^[a-z]([a-z0-9-]{0,61}[a-z0-9])?$ ]] || fail "Invalid Cloud Run service name."
[[ "$SERVICE" != "$WORKER_SERVICE" ]] || fail "API and worker services must be distinct."
[[ "$QUEUE_ID" =~ ^[A-Za-z0-9_-]{1,100}$ ]] || fail "Invalid CLOUD_TASKS_QUEUE_ID."
if [[ -n "$NOTIFICATION_CHANNEL" ]]; then
  [[ "$NOTIFICATION_CHANNEL" =~ ^projects/$PROJECT_ID/notificationChannels/[0-9]+$ ]] || fail "Channel must be one full notification-channel name in this project."
fi

# Use the real UTC clock, never EXPORT_DATE, a supplied future date, or a PATH shim.
# All local approval checks precede even read-only gcloud commands.
if [[ "$APPLY" == true ]]; then
  SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
  node "$SCRIPT_DIR/assert-cloud-spend-authorized.mjs"
  [[ "${PRODUCTION_MONITORING_BUDGET_APPROVED:-false}" == true ]] || fail "Set PRODUCTION_MONITORING_BUDGET_APPROVED=true only after explicit owner budget approval."
  [[ -n "$NOTIFICATION_CHANNEL" ]] || fail "MONITORING_NOTIFICATION_CHANNEL is required for apply."
  [[ "${MONITORING_OWNER_EMAIL:-}" =~ ^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$ ]] || fail "MONITORING_OWNER_EMAIL must identify the owner's approved individual mailbox."
  [[ "${MONITORING_LOG_SCHEMA_APPROVED:-false}" == true ]] || fail "Structured event schema and a scheduled queue.snapshot producer must be reviewed before apply; set MONITORING_LOG_SCHEMA_APPROVED=true only after verification."
fi

# Supply MONITORING_OUTPUT_DIR to persist reviewable JSON. Otherwise cleanup is local only.
if [[ -n "${MONITORING_OUTPUT_DIR:-}" ]]; then
  OUTPUT_DIR="$MONITORING_OUTPUT_DIR"
  mkdir -p -- "$OUTPUT_DIR/policies"
else
  OUTPUT_DIR="$(mktemp -d)"
  trap 'rm -rf -- "$OUTPUT_DIR"' EXIT
  mkdir -p -- "$OUTPUT_DIR/policies"
fi
python3 - "$OUTPUT_DIR" "$PROJECT_ID" "$REGION" "$SERVICE" "$WORKER_SERVICE" "$QUEUE_ID" "$QUEUE_REGION" "$NOTIFICATION_CHANNEL" <<'PY'
import hashlib
import json
import pathlib
import sys
out, project, region, api, worker, queue, queue_region, channel = sys.argv[1:]
root = pathlib.Path(out)
scope = hashlib.sha256(json.dumps([project, region, api, worker, queue, queue_region]).encode()).hexdigest()[:16]
policies = []
owner_action = 'Owner-only email notification. Investigate and acknowledge manually. No automatic shutoff, task deletion, entitlement change, billing action, or refund mutation is performed. '

def resource(kind, location, **labels):
    parts = [f'resource.type="{kind}"', f'resource.labels.project_id="{project}"', f'resource.labels.location="{location}"']
    return ' AND '.join(parts + [f'resource.labels.{key}="{value}"' for key, value in labels.items()])

def run(service):
    return resource('cloud_run_revision', region, service_name=service)

both = resource('cloud_run_revision', region) + f' AND (resource.labels.service_name="{api}" OR resource.labels.service_name="{worker}")'

def emit(key, title, condition, notes, severity='ERROR', legacy=None):
    policy = {
        'displayName': 'Saint Angels Stories — ' + title,
        'combiner': 'OR', 'enabled': True, 'severity': severity,
        'userLabels': {'managed_by': 'saint-angels-operational-scripts', 'policy_id': key, 'scope_id': scope},
        'conditions': [{'displayName': title, **condition}],
        'notificationChannels': [channel] if channel else [],
        'documentation': {'mimeType': 'text/markdown', 'content': owner_action + notes},
    }
    if 'conditionMatchedLog' in condition:
        policy['alertStrategy'] = {'notificationRateLimit': {'period': '300s'}, 'autoClose': '86400s', 'notificationPrompts': ['OPENED']}
    file = f'policies/{key}.json'
    (root / file).write_text(json.dumps(policy, indent=2) + '\n')
    policies.append({'id': key, 'file': file, 'displayName': policy['displayName'], 'legacyDisplayName': legacy})

def threshold(filter_, value, duration, aggregations, **extra):
    return {'conditionThreshold': {'filter': filter_, 'comparison': 'COMPARISON_GT', 'thresholdValue': value, 'duration': duration, 'aggregations': aggregations, 'trigger': {'count': 1}, 'evaluationMissingData': 'EVALUATION_MISSING_DATA_INACTIVE', **extra}}

# Match periodicity and output labels on both sides; sum across response codes/revisions.
ratio_aggregation = [{'alignmentPeriod': '300s', 'perSeriesAligner': 'ALIGN_RATE', 'crossSeriesReducer': 'REDUCE_SUM', 'groupByFields': ['resource.labels.project_id', 'resource.labels.location', 'resource.labels.service_name']}]
for key, service, label in [('api', api, 'API'), ('worker', worker, 'worker')]:
    denominator = run(service) + ' AND metric.type="run.googleapis.com/request_count"'
    emit(key + '-5xx', label + ' 5xx error fraction > 5%',
         threshold(denominator + ' AND metric.labels.response_code_class="5xx"', 0.05, '300s', ratio_aggregation,
                   denominatorFilter=denominator, denominatorAggregations=ratio_aggregation),
         '5xx request rate / all request rate over matching 300-second windows; dimensionless fraction, not errors/second. No traffic or absent series is not proof of health. Cloud Run request_count excludes requests that never reach instances.',
         legacy='Saint Angels Stories API — 5xx rate' if key == 'api' else None)

emit('api-latency', 'API worst-series p99 container latency > 3000 ms',
     threshold(run(api) + ' AND metric.type="run.googleapis.com/request_latencies"', 3000, '600s',
               [{'alignmentPeriod': '300s', 'perSeriesAligner': 'ALIGN_PERCENTILE_99', 'crossSeriesReducer': 'REDUCE_MAX', 'groupByFields': ['resource.labels.service_name']}]),
     'Unit: milliseconds (3000 ms = 3 s). Maximum of per-series p99 values across revisions/response codes; NOT a merged service-wide p99 and not end-to-end latency. Metric excludes container startup latency.',
     legacy='Saint Angels Stories API — p99 latency')

emit('tasks-depth', 'Cloud Tasks queue backlog > 100 tasks',
     threshold(resource('cloud_tasks_queue', queue_region, queue_id=queue) + ' AND metric.type="cloudtasks.googleapis.com/queue/depth"', 100, '900s',
               [{'alignmentPeriod': '300s', 'perSeriesAligner': 'ALIGN_MAX', 'crossSeriesReducer': 'REDUCE_MAX'}]),
     'Exact project, queue region, and queue ID scope. Unit: tasks. Threshold is strictly greater than 100.',
     severity='WARNING', legacy='Saint Angels Stories — Cloud Tasks backlog')

# Cloud Tasks has no documented native oldest-task-age metric. Do not invent one,
# or mislabel queue/task_attempt_delays (scheduled-attempt delay) as oldest age.
queue_snapshot = both + f' AND jsonPayload.event="queue.snapshot" AND jsonPayload.queueProjectId="{project}" AND jsonPayload.queueLocation="{queue_region}" AND jsonPayload.queueId="{queue}"'
emit('tasks-oldest-age', 'Cloud Tasks oldest observed task age > 900 seconds (structured snapshot)',
     {'conditionMatchedLog': {'filter': queue_snapshot + ' AND jsonPayload.oldestTaskAgeSeconds>900'}},
     'BLOCKED until a reviewed queue.snapshot producer observes the oldest task, including queues with no dispatches, and emits numeric oldestTaskAgeSeconds. This log alert is not a native Cloud Tasks metric or a freshness guarantee. Do not substitute attempt delay for age.', severity='WARNING')
emit('worker-errors', 'worker structured ERROR or higher',
     {'conditionMatchedLog': {'filter': run(worker) + ' AND severity>=ERROR AND jsonPayload.event:*'}},
     'Requires structured JSON logs with a Cloud Logging recognized severity and safe event name. Plain console strings do not establish coverage.')
emit('refund-pending', 'refundPending structured event',
     {'conditionMatchedLog': {'filter': both + ' AND jsonPayload.event="refund.pending" AND jsonPayload.status="refundPending"'}},
     'Requires event=refund.pending and status=refundPending on entry to durable refund retry and on failed retry. Covers API and private worker; this is event detection, not a bounded recovery-time guarantee.')
emit('billing-owner-only', 'billing verification errors (structured event)',
     {'conditionMatchedLog': {'filter': both + ' AND severity>=ERROR AND jsonPayload.event="billing.verification_failed"'}},
     'Requires safe structured billing.verification_failed events. Never log payment tokens or child content.',
     legacy='Saint Angels Stories — billing verification errors')

manifest = {
    'schemaVersion': 1, 'projectId': project, 'region': region, 'queueId': queue, 'queueRegion': queue_region,
    'scopeId': scope, 'policies': policies, 'applyNotBeforeUtc': '2027-01-26',
    'deliveryProven': False, 'recoveryProven': False,
    'blockedUntilVerified': ['Owner email channel delivery/acknowledgement drill', 'Structured severity/event schema in server logger', 'Independent queue.snapshot producer and freshness coverage, including stalled queues', 'Restore/integrity/RTO/RPO recovery drill'],
    'requiredLogSchema': {
        'workerError': {'resourceService': worker, 'severity': 'ERROR or higher', 'jsonPayload.event': 'safe bounded event name'},
        'refundPending': {'resourceServices': [api, worker], 'jsonPayload.event': 'refund.pending', 'jsonPayload.status': 'refundPending'},
        'billingFailure': {'resourceServices': [api, worker], 'severity': 'ERROR or higher', 'jsonPayload.event': 'billing.verification_failed'},
        'queueSnapshot': {'resourceServices': [api, worker], 'jsonPayload.event': 'queue.snapshot', 'jsonPayload.queueProjectId': project, 'jsonPayload.queueLocation': queue_region, 'jsonPayload.queueId': queue, 'jsonPayload.oldestTaskAgeSeconds': 'nonnegative number; oldest create time, not next scheduled attempt'},
    },
    'sources': [
        'https://docs.cloud.google.com/tasks/docs/monitor',
        'https://docs.cloud.google.com/monitoring/api/resources',
        'https://docs.cloud.google.com/monitoring/api/metrics_gcp_p_z',
        'https://docs.cloud.google.com/monitoring/api/ref_v3/rest/v3/projects.alertPolicies',
        'https://docs.cloud.google.com/monitoring/api/ref_v3/rest/v3/projects.notificationChannels',
        'https://docs.cloud.google.com/sdk/gcloud/reference/monitoring/policies/update',
    ],
}
(root / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
print(f'Prepared {len(policies)} policy JSON files in {root / "policies"}')
print('BLOCKED: structured-log producers, actual owner delivery, and recovery proof remain unverified; see manifest.json.')
PY

if [[ "$APPLY" == false ]]; then
  echo "DRY RUN: no gcloud command executed. Persist JSON with MONITORING_OUTPUT_DIR. Apply requires actual UTC >= 2027-01-26, explicit budget approval, owner email channel, and verified log schema."
  exit 0
fi

# Future authorized apply only. No channel creation, test messages, custom metrics,
# scheduler changes, deletion, or service/billing mutations are performed.
# Single-writer operation: do not run concurrent apply processes for this scope.
python3 - "$OUTPUT_DIR" "$PROJECT_ID" "$NOTIFICATION_CHANNEL" "$MONITORING_OWNER_EMAIL" <<'PY'
import json
import pathlib
import subprocess
import sys
root, project, channel_name, owner_email = sys.argv[1:]
root = pathlib.Path(root)
def gcloud(*args):
    return subprocess.run(['gcloud', *args, '--project=' + project, '--quiet', '--format=json'], check=True, capture_output=True, text=True).stdout
channel = json.loads(gcloud('monitoring', 'channels', 'describe', channel_name))
if not (channel.get('name') == channel_name and channel.get('type') == 'email' and channel.get('enabled') is True
        and channel.get('verificationStatus') != 'UNVERIFIED'
        and channel.get('labels', {}).get('email_address', '').casefold() == owner_email.casefold()):
    raise SystemExit('Refusing apply: channel must be enabled, usable, email-only, and exactly match the approved owner mailbox. No policy changed.')
manifest = json.loads((root / 'manifest.json').read_text())
existing = json.loads(gcloud('monitoring', 'policies', 'list'))
plan = []
for entry in manifest['policies']:
    policy = json.loads((root / entry['file']).read_text())
    matches = []
    for old in existing:
        labels = old.get('userLabels', {})
        managed = (labels.get('managed_by') == policy['userLabels']['managed_by'] and labels.get('policy_id') == entry['id'] and labels.get('scope_id') == manifest['scopeId'])
        # Legacy policies were unscoped. Adopt only in the original deployment,
        # never for a different project/service/queue override.
        original_scope = (project == 'saint-angels-stories' and manifest['region'] == 'europe-west2'
                          and manifest['queueRegion'] == 'europe-west2' and manifest['queueId'] == 'story-generation-production'
                          and manifest['requiredLogSchema']['workerError']['resourceService'] == 'saint-angels-stories-worker'
                          and manifest['requiredLogSchema']['refundPending']['resourceServices'][0] == 'saint-angels-stories-api')
        legacy = original_scope and entry.get('legacyDisplayName') and old.get('displayName') == entry['legacyDisplayName']
        if managed or legacy:
            matches.append(old)
    if len(matches) > 1:
        raise SystemExit('Ambiguous existing policy for ' + entry['id'] + '; owner must reconcile before apply. No policy changed.')
    name = matches[0].get('name') if matches else None
    if name and not name.startswith('projects/' + project + '/alertPolicies/'):
        raise SystemExit('Unexpected existing policy resource name. No policy changed.')
    plan.append((entry, name))
for entry, name in plan:
    action = ['update', name] if name else ['create']
    gcloud('monitoring', 'policies', *action, '--policy-from-file=' + str(root / entry['file']))
    print(('Updated ' if name else 'Created ') + entry['id'])
print('Policies applied to the approved owner channel. Delivery and recovery are NOT proven by apply.')
PY
