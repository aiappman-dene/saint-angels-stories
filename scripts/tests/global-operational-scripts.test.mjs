import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { assertCloudSpendingAuthorized } from '../assert-cloud-spend-authorized.mjs';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const monitor = path.join(repo, 'scripts/stage-production-monitoring.sh');
const backup = path.join(repo, 'scripts/backup-firestore-daily.sh');
const source = readFileSync(monitor, 'utf8');
const sharedGate = path.join(repo, 'scripts/assert-cloud-spend-authorized.mjs');
const project = 'saint-angels-stories';
const channelName = `projects/${project}/notificationChannels/123456`;
const ownerEmail = 'synthetic-owner@example.invalid';

function sandbox(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'saint-angels-ops-test-'));
  const bin = path.join(root, 'bin');
  mkdirSync(bin);
  const recorder = path.join(root, 'gcloud-record.jsonl');
  const state = path.join(root, 'state.json');
  const channel = path.join(root, 'channel.json');
  writeFileSync(state, '[]\n');
  writeFileSync(channel, JSON.stringify({ name: channelName, type: 'email', enabled: true, verificationStatus: 'VERIFIED', labels: { email_address: ownerEmail } }));
  writeFileSync(path.join(bin, 'gcloud'), `#!${process.execPath}
import fs from 'node:fs';
const args = process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_GCLOUD_RECORD, JSON.stringify(args) + '\\n');
const stateFile = process.env.FAKE_GCLOUD_STATE;
if (args.slice(0, 3).join(' ') === 'monitoring channels describe') {
  console.log(fs.readFileSync(process.env.FAKE_GCLOUD_CHANNEL, 'utf8'));
} else if (args.slice(0, 3).join(' ') === 'monitoring policies list') {
  console.log(fs.readFileSync(stateFile, 'utf8'));
} else if (args[0] === 'monitoring' && args[1] === 'policies' && ['create', 'update'].includes(args[2])) {
  const policies = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  const file = args.find(a => a.startsWith('--policy-from-file=')).split('=').slice(1).join('=');
  const policy = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (args[2] === 'create') {
    policy.name = 'projects/${project}/alertPolicies/' + (10000 + policies.length);
    policies.push(policy);
  } else {
    const index = policies.findIndex(p => p.name === args[3]);
    if (index < 0) throw new Error('Unknown synthetic policy');
    policies[index] = { ...policy, name: args[3] };
  }
  fs.writeFileSync(stateFile, JSON.stringify(policies));
  console.log(JSON.stringify(policy));
} else {
  console.error('Fake gcloud refuses unsupported operation');
  process.exitCode = 91;
}
`, { mode: 0o755 });
  // Fixed PATH clock bait must not unlock either production script.
  writeFileSync(path.join(bin, 'date'), '#!/bin/sh\nprintf "2099-01-01\\n"\n', { mode: 0o755 });
  const env = {
    PATH: `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin`,
    HOME: root, TMPDIR: root, LANG: 'C.UTF-8',
    FAKE_GCLOUD_RECORD: recorder, FAKE_GCLOUD_STATE: state, FAKE_GCLOUD_CHANNEL: channel,
  };
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return {
    root, env, state, channel,
    calls: () => existsSync(recorder) ? readFileSync(recorder, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [],
    run: (script, extra = {}, args = []) => spawnSync('/bin/bash', [script, ...args], { cwd: repo, env: { ...env, ...extra }, encoding: 'utf8', timeout: 15000 }),
  };
}
function succeeded(result) {
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
}
function refused(result, calls) {
  assert.equal(result.error, undefined);
  assert.notEqual(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.deepEqual(calls(), [], 'No gcloud command (including reads) may run before authorization.');
}
function generate(h, extra = {}) {
  const output = path.join(h.root, 'prepared');
  succeeded(h.run(monitor, { MONITORING_OUTPUT_DIR: output, ...extra }));
  const manifest = JSON.parse(readFileSync(path.join(output, 'manifest.json'), 'utf8'));
  const policies = Object.fromEntries(manifest.policies.map(entry => [entry.id, JSON.parse(readFileSync(path.join(output, entry.file), 'utf8'))]));
  assert.deepEqual(h.calls(), []);
  return { output, manifest, policies };
}

// Strict schema for the subset emitted by these scripts, transcribed from the
// official AlertPolicy/MetricThreshold/Aggregation/LogMatch reference. This is
// local schema validation, not a claim of server-side acceptance or delivery.
function schema(value, s, where = '$') {
  if (s.enum) assert.ok(s.enum.includes(value), `${where}: enum`);
  if (s.type === 'object') {
    assert.ok(value && typeof value === 'object' && !Array.isArray(value), `${where}: object`);
    for (const key of s.required || []) assert.ok(Object.hasOwn(value, key), `${where}.${key}: required`);
    for (const [key, item] of Object.entries(value)) {
      assert.ok(Object.hasOwn(s.properties, key), `${where}.${key}: unknown field`);
      schema(item, s.properties[key], `${where}.${key}`);
    }
  } else if (s.type === 'array') {
    assert.ok(Array.isArray(value), `${where}: array`);
    if (s.minItems !== undefined) assert.ok(value.length >= s.minItems, `${where}: minItems`);
    value.forEach((item, i) => schema(item, s.items, `${where}[${i}]`));
  } else if (s.type) {
    assert.equal(typeof value, s.type, `${where}: type`);
    if (s.type === 'number') assert.ok(Number.isFinite(value));
    if (s.pattern) assert.match(value, s.pattern, `${where}: pattern`);
  }
}
const str = { type: 'string' };
const duration = { type: 'string', pattern: /^\d+s$/ };
const obj = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required });
const array = (items, minItems = 0) => ({ type: 'array', items, minItems });
const aggregation = obj({ alignmentPeriod: duration, perSeriesAligner: { enum: ['ALIGN_RATE', 'ALIGN_MAX', 'ALIGN_PERCENTILE_99'] }, crossSeriesReducer: { enum: ['REDUCE_SUM', 'REDUCE_MAX'] }, groupByFields: array(str) }, ['alignmentPeriod', 'perSeriesAligner', 'crossSeriesReducer']);
const threshold = obj({
  filter: str, comparison: { enum: ['COMPARISON_GT'] }, thresholdValue: { type: 'number' }, duration,
  aggregations: array(aggregation, 1), denominatorFilter: str, denominatorAggregations: array(aggregation, 1),
  trigger: obj({ count: { type: 'number' } }), evaluationMissingData: { enum: ['EVALUATION_MISSING_DATA_INACTIVE'] },
}, ['filter', 'comparison', 'thresholdValue', 'duration', 'aggregations', 'trigger', 'evaluationMissingData']);
const condition = obj({ displayName: str, conditionThreshold: threshold, conditionMatchedLog: obj({ filter: str }) }, ['displayName']);
const policySchema = obj({
  displayName: str, combiner: { enum: ['OR'] }, enabled: { type: 'boolean' }, severity: { enum: ['ERROR', 'WARNING'] },
  userLabels: obj({ managed_by: str, policy_id: str, scope_id: str }), conditions: array(condition, 1),
  notificationChannels: array(str), documentation: obj({ mimeType: { enum: ['text/markdown'] }, content: str }),
  alertStrategy: obj({ notificationRateLimit: obj({ period: duration }), autoClose: duration, notificationPrompts: array({ enum: ['OPENED'] }, 1) }),
}, ['displayName', 'combiner', 'enabled', 'severity', 'userLabels', 'conditions', 'notificationChannels', 'documentation']);

// Test the future-only upsert program as an isolated unit with synthetic JSON and
// a fake gcloud. The actual shell authorization gate is NEVER bypassed to apply.
function upsertUnit(h, output) {
  const marker = 'python3 - "$OUTPUT_DIR" "$PROJECT_ID" "$NOTIFICATION_CHANNEL" "$MONITORING_OWNER_EMAIL" <<\'PY\'\n';
  assert.equal(source.split(marker).length, 2);
  const program = source.split(marker)[1].split('\nPY\n')[0];
  return spawnSync('/usr/bin/python3', ['-c', program, output, project, channelName, ownerEmail], { cwd: repo, env: h.env, encoding: 'utf8', timeout: 15000 });
}

test('fake gcloud recorder is first in PATH and cannot contact Google', t => {
  const h = sandbox(t);
  const result = spawnSync('gcloud', ['monitoring', 'policies', 'list'], { env: h.env, encoding: 'utf8' });
  succeeded(result);
  assert.deepEqual(JSON.parse(result.stdout), []);
  assert.deepEqual(h.calls(), [['monitoring', 'policies', 'list']]);
});

test('both scripts pass bash -n', t => {
  const h = sandbox(t);
  succeeded(spawnSync('/bin/bash', ['-n', monitor, backup], { env: h.env, encoding: 'utf8' }));
  assert.deepEqual(h.calls(), []);
});

test('monitoring defaults run locally and temporary files are cleaned', t => {
  const h = sandbox(t);
  const before = readdirSync(h.root).sort();
  const result = h.run(monitor);
  succeeded(result);
  assert.match(result.stdout, /DRY RUN/);
  assert.deepEqual(readdirSync(h.root).sort(), before);
  assert.deepEqual(h.calls(), []);
});

test('monitoring persists eight valid AlertPolicy JSON documents and explicit proof blocks', t => {
  const h = sandbox(t);
  const { manifest, policies } = generate(h, { MONITORING_NOTIFICATION_CHANNEL: channelName });
  assert.equal(Object.keys(policies).length, 8);
  assert.equal(manifest.deliveryProven, false);
  assert.equal(manifest.recoveryProven, false);
  assert.equal(manifest.applyNotBeforeUtc, '2027-01-26');
  assert.ok(manifest.blockedUntilVerified.length >= 4);
  for (const [key, policy] of Object.entries(policies)) {
    schema(policy, policySchema);
    assert.deepEqual(policy.notificationChannels, [channelName]);
    assert.equal(policy.userLabels.policy_id, key);
    assert.equal(policy.conditions.length, 1);
    const condition = policy.conditions[0];
    assert.equal(['conditionThreshold', 'conditionMatchedLog'].filter(k => Object.hasOwn(condition, k)).length, 1);
    if (condition.conditionMatchedLog) assert.equal(policy.alertStrategy.notificationRateLimit.period, '300s');
    assert.match(policy.documentation.content, /Owner-only/);
    assert.match(policy.documentation.content, /No automatic shutoff/);
    assert.equal(Object.hasOwn(policy, 'name'), false, 'create payload must omit server-assigned name');
  }
});

test('API and worker 5xx use matching numerator/denominator rates yielding fractions', t => {
  const { policies } = generate(sandbox(t));
  for (const key of ['api', 'worker']) {
    const p = policies[`${key}-5xx`];
    const c = p.conditions[0].conditionThreshold;
    assert.equal(c.thresholdValue, 0.05);
    assert.equal(c.duration, '300s');
    assert.equal(c.comparison, 'COMPARISON_GT');
    assert.equal(c.filter, `${c.denominatorFilter} AND metric.labels.response_code_class="5xx"`);
    assert.ok(!c.denominatorFilter.includes('response_code'));
    assert.match(c.denominatorFilter, /metric.type="run.googleapis.com\/request_count"/);
    assert.ok(c.denominatorFilter.includes(`resource.labels.service_name="saint-angels-stories-${key}"`));
    assert.deepEqual(c.aggregations, c.denominatorAggregations);
    assert.equal(c.aggregations[0].perSeriesAligner, 'ALIGN_RATE');
    assert.equal(c.aggregations[0].crossSeriesReducer, 'REDUCE_SUM');
    assert.deepEqual(c.aggregations[0].groupByFields, ['resource.labels.project_id', 'resource.labels.location', 'resource.labels.service_name']);
    assert.match(p.displayName, /error fraction > 5%/);
  }
});

test('all metric/log filters include exact project and source region; depth uses documented queue labels', t => {
  const { policies } = generate(sandbox(t));
  for (const p of Object.values(policies)) {
    const c = p.conditions[0];
    const filter = c.conditionThreshold?.filter || c.conditionMatchedLog.filter;
    assert.ok(filter.includes('resource.labels.project_id="saint-angels-stories"'));
    assert.ok(filter.includes('resource.labels.location="europe-west2"'));
  }
  const c = policies['tasks-depth'].conditions[0].conditionThreshold;
  assert.equal(c.filter, 'resource.type="cloud_tasks_queue" AND resource.labels.project_id="saint-angels-stories" AND resource.labels.location="europe-west2" AND resource.labels.queue_id="story-generation-production" AND metric.type="cloudtasks.googleapis.com/queue/depth"');
  assert.equal(c.thresholdValue, 100);
});

test('latency explicitly uses milliseconds and accurately describes max-of-series p99', t => {
  const { policies } = generate(sandbox(t));
  const p = policies['api-latency'];
  const c = p.conditions[0].conditionThreshold;
  assert.match(c.filter, /run.googleapis.com\/request_latencies/);
  assert.equal(c.thresholdValue, 3000);
  assert.equal(c.aggregations[0].perSeriesAligner, 'ALIGN_PERCENTILE_99');
  assert.equal(c.aggregations[0].crossSeriesReducer, 'REDUCE_MAX');
  assert.match(p.displayName, /worst-series p99 container latency > 3000 ms/);
  assert.match(p.documentation.content, /not end-to-end latency/);
});

test('oldest age is a scoped structured snapshot alert, never a fictional native metric or attempt-delay proxy', t => {
  const { manifest, policies } = generate(sandbox(t));
  const p = policies['tasks-oldest-age'];
  assert.equal(p.conditions[0].conditionThreshold, undefined);
  const filter = p.conditions[0].conditionMatchedLog.filter;
  for (const expected of ['jsonPayload.event="queue.snapshot"', 'jsonPayload.queueProjectId="saint-angels-stories"', 'jsonPayload.queueLocation="europe-west2"', 'jsonPayload.queueId="story-generation-production"', 'jsonPayload.oldestTaskAgeSeconds>900']) assert.ok(filter.includes(expected));
  assert.match(p.documentation.content, /BLOCKED until a reviewed queue.snapshot producer/);
  assert.match(p.documentation.content, /including queues with no dispatches/);
  assert.ok(!JSON.stringify(policies).includes('cloudtasks.googleapis.com/queue/oldest'));
  assert.ok(!JSON.stringify(policies).includes('queue/task_attempt_delays'));
  assert.equal(manifest.requiredLogSchema.queueSnapshot['jsonPayload.queueId'], 'story-generation-production');
});

test('worker severity and refundPending policies use explicit safe structured fields on both roles', t => {
  const { policies } = generate(sandbox(t));
  const worker = policies['worker-errors'].conditions[0].conditionMatchedLog.filter;
  assert.match(worker, /service_name="saint-angels-stories-worker"/);
  assert.match(worker, /severity>=ERROR AND jsonPayload.event:\*/);
  const refund = policies['refund-pending'].conditions[0].conditionMatchedLog.filter;
  assert.match(refund, /jsonPayload.event="refund.pending" AND jsonPayload.status="refundPending"/);
  assert.match(refund, /service_name="saint-angels-stories-api" OR resource.labels.service_name="saint-angels-stories-worker"/);
  assert.ok(!refund.includes('textPayload'));
});

test('custom region, service and queue scope is escaped by strict input validation and changes stable scope ID', t => {
  const h = sandbox(t);
  const original = generate(h).manifest;
  const { manifest, policies } = generate(h, { GCP_PROJECT_ID: 'synthetic-project-123', GCP_REGION: 'us-central1', CLOUD_RUN_SERVICE: 'custom-api', CLOUD_RUN_WORKER_SERVICE: 'custom-worker', CLOUD_TASKS_LOCATION: 'europe-west1', CLOUD_TASKS_QUEUE_ID: 'custom-production' });
  assert.notEqual(manifest.scopeId, original.scopeId);
  assert.match(policies['tasks-depth'].conditions[0].conditionThreshold.filter, /location="europe-west1" AND resource.labels.queue_id="custom-production"/);
  assert.match(policies['tasks-oldest-age'].conditions[0].conditionMatchedLog.filter, /jsonPayload.queueLocation="europe-west1"/);
  assert.match(policies['worker-errors'].conditions[0].conditionMatchedLog.filter, /service_name="custom-worker"/);
});

test('repeat dry-run has identical policy identities and no cloud calls', t => {
  const h = sandbox(t);
  const first = generate(h);
  const second = generate(h);
  assert.deepEqual(first.manifest, second.manifest);
  assert.deepEqual(first.policies, second.policies);
});

test('monitoring invalid inputs refuse all cloud commands', t => {
  const h = sandbox(t);
  for (const extra of [
    { GCP_PROJECT_ID: 'bad" OR true' }, { GCP_REGION: 'europe-west2"' },
    { CLOUD_RUN_SERVICE: 'bad/name' }, { CLOUD_RUN_WORKER_SERVICE: 'saint-angels-stories-api' },
    { CLOUD_TASKS_QUEUE_ID: 'queue" OR true' }, { CLOUD_TASKS_LOCATION: 'global' },
    { MONITORING_NOTIFICATION_CHANNEL: 'projects/other-project/notificationChannels/123' },
    { MONITORING_NOTIFICATION_CHANNEL: `${channelName},projects/${project}/notificationChannels/2` },
    { APPLY_PRODUCTION_MONITORING: 'TRUE' },
  ]) refused(h.run(monitor, extra), h.calls);
  refused(h.run(monitor, {}, ['--apply']), h.calls);
});

test('backup defaults and configured bucket remain dry-run, including future EXPORT_DATE', t => {
  const h = sandbox(t);
  const empty = h.run(backup);
  succeeded(empty);
  assert.match(empty.stdout, /DRY RUN/);
  const plan = h.run(backup, { FIRESTORE_BACKUP_BUCKET: 'gs://synthetic-sas-backup/', EXPORT_DATE: '2099-01-01' });
  succeeded(plan);
  assert.match(plan.stdout, /database=\(default\)/);
  assert.match(plan.stdout, /gs:\/\/synthetic-sas-backup\/firestore\/saint-angels-stories\/\(default\)\/2099-01-01/);
  assert.match(plan.stdout, /DRY RUN/);
  assert.deepEqual(h.calls(), []);
});

test('backup validates bucket root, calendar date, project, database, and exact apply boolean', t => {
  const h = sandbox(t);
  for (const bucket of ['s3://bad-bucket', 'gs://ab', 'gs://UPPERCASE', 'gs://valid-bucket/path', 'gs://valid-bucket?x', 'gs://valid-bucket#x', 'gs://valid-bucket/*', 'gs://valid-bucket;echo hi', 'gs://127.0.0.1', 'gs://goog-reserved', 'gs://my-google-backup', 'gs://my-g00gle-backup']) refused(h.run(backup, { FIRESTORE_BACKUP_BUCKET: bucket }), h.calls);
  for (const extra of [
    { EXPORT_DATE: '2027-02-29' }, { EXPORT_DATE: '../../future' },
    { FIRESTORE_DATABASE: 'bad/db' }, { GCP_PROJECT_ID: 'invalid project' },
    { FIRESTORE_BACKUP_APPLY: 'TRUE' }, { FIRESTORE_BACKUP_APPLY: 'true' },
  ]) refused(h.run(backup, extra), h.calls);
  refused(h.run(backup, {}, ['--apply']), h.calls);
});

test('shared spending gate enforces the exact UTC boundary and explicit budget, with no cloud', () => {
  for (const now of ['2026-12-29T00:00:00Z', '2027-01-25T23:59:59.999Z', 'invalid']) assert.throws(() => assertCloudSpendingAuthorized({ now, approved: 'true' }), /CLOUD_SPEND_LOCKED/);
  for (const approved of [undefined, false, true, '', 'TRUE', 'yes', 'false']) assert.throws(() => assertCloudSpendingAuthorized({ now: '2027-01-26T00:00:00Z', approved }), /CLOUD_BUDGET_APPROVAL_REQUIRED/);
  assert.equal(assertCloudSpendingAuthorized({ now: '2027-01-26T00:00:00.000Z', approved: 'true' }), true);
});

test('real shell apply before unlock refuses fake cloud even with all approvals and future date inputs', t => {
  const h = sandbox(t);
  // This run intentionally uses actual UTC, not an override. The audit executes
  // under the active lock; a future run must continue to provide explicit approval.
  const underLock = Date.now() < Date.parse('2027-01-26T00:00:00Z');
  const approval = underLock ? 'true' : 'false';
  const common = { ALLOW_BILLABLE_CLOUD_OPERATIONS: approval, EXPORT_DATE: '2099-01-01', TODAY: '2099-01-01', CURRENT_DATE: '2099-01-01', NOW: '2099-01-01', TZ: 'Pacific/Kiritimati' };
  const m = h.run(monitor, { ...common, APPLY_PRODUCTION_MONITORING: 'true', PRODUCTION_MONITORING_BUDGET_APPROVED: 'true', MONITORING_NOTIFICATION_CHANNEL: channelName, MONITORING_OWNER_EMAIL: ownerEmail, MONITORING_LOG_SCHEMA_APPROVED: 'true' });
  refused(m, h.calls);
  assert.match(m.stderr, underLock ? /CLOUD_SPEND_LOCKED/ : /CLOUD_BUDGET_APPROVAL_REQUIRED/);
  const b = h.run(backup, { ...common, FIRESTORE_BACKUP_APPLY: 'true', FIRESTORE_BACKUP_BUDGET_APPROVED: 'true', FIRESTORE_BACKUP_BUCKET: 'gs://synthetic-sas-backup' });
  refused(b, h.calls);
  assert.match(b.stderr, underLock ? /CLOUD_SPEND_LOCKED/ : /CLOUD_BUDGET_APPROVAL_REQUIRED/);
});

test('actual-UTC CLI cannot be overridden with future date environment values', t => {
  const h = sandbox(t);
  const result = spawnSync(process.execPath, [sharedGate], { env: { ...h.env, ALLOW_BILLABLE_CLOUD_OPERATIONS: 'false', NOW: '2099-01-01', CURRENT_DATE: '2099-01-01' }, encoding: 'utf8' });
  refused(result, h.calls);
  assert.match(result.stderr, /CLOUD_SPEND_LOCKED|CLOUD_BUDGET_APPROVAL_REQUIRED/);
});

test('isolated future-only upsert creates once and updates rather than duplicates on rerun', t => {
  const h = sandbox(t);
  const { output, manifest } = generate(h, { MONITORING_NOTIFICATION_CHANNEL: channelName });
  succeeded(upsertUnit(h, output));
  assert.equal(JSON.parse(readFileSync(h.state, 'utf8')).length, 8);
  succeeded(upsertUnit(h, output));
  assert.equal(JSON.parse(readFileSync(h.state, 'utf8')).length, 8);
  assert.equal(h.calls().filter(a => a[2] === 'create').length, manifest.policies.length);
  assert.equal(h.calls().filter(a => a[2] === 'update').length, manifest.policies.length);
  assert.ok(h.calls().every(a => a[0] === 'monitoring'));
});

test('isolated channel check rejects non-owner, disabled, unverified, SMS and wrong-project channels before policies', t => {
  const h = sandbox(t);
  const { output } = generate(h, { MONITORING_NOTIFICATION_CHANNEL: channelName });
  const valid = JSON.parse(readFileSync(h.channel, 'utf8'));
  for (const change of [{ labels: { email_address: 'not-the-owner@example.invalid' } }, { enabled: false }, { verificationStatus: 'UNVERIFIED' }, { type: 'sms' }, { name: 'projects/other-project/notificationChannels/123456' }]) {
    writeFileSync(h.channel, JSON.stringify({ ...valid, ...change }));
    const result = upsertUnit(h, output);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Refusing apply/);
  }
  assert.ok(h.calls().every(a => a.slice(0, 3).join(' ') === 'monitoring channels describe'));
  assert.deepEqual(JSON.parse(readFileSync(h.state, 'utf8')), []);
});

test('isolated upsert adopts exact legacy policies for original scope without duplicates', t => {
  const h = sandbox(t);
  const { output, manifest } = generate(h, { MONITORING_NOTIFICATION_CHANNEL: channelName });
  const legacy = manifest.policies.filter(p => p.legacyDisplayName).map((p, i) => ({ displayName: p.legacyDisplayName, name: `projects/${project}/alertPolicies/${20000 + i}` }));
  assert.equal(legacy.length, 4);
  writeFileSync(h.state, JSON.stringify(legacy));
  succeeded(upsertUnit(h, output));
  assert.equal(JSON.parse(readFileSync(h.state, 'utf8')).length, 8);
  assert.equal(h.calls().filter(a => a[2] === 'update').length, 4);
  assert.equal(h.calls().filter(a => a[2] === 'create').length, 4);
});

test('isolated upsert refuses duplicate identities before any policy write', t => {
  const h = sandbox(t);
  const { output, manifest } = generate(h, { MONITORING_NOTIFICATION_CHANNEL: channelName });
  const p = manifest.policies.find(p => p.legacyDisplayName);
  writeFileSync(h.state, JSON.stringify([1, 2].map(i => ({ displayName: p.legacyDisplayName, name: `projects/${project}/alertPolicies/${i}` }))));
  const result = upsertUnit(h, output);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Ambiguous existing policy/);
  assert.ok(!h.calls().some(a => ['create', 'update'].includes(a[2])));
});

test('isolated upsert does not adopt unscoped legacy policies for custom queue', t => {
  const h = sandbox(t);
  const { output, manifest } = generate(h, { MONITORING_NOTIFICATION_CHANNEL: channelName, CLOUD_TASKS_QUEUE_ID: 'different-production-queue' });
  writeFileSync(h.state, JSON.stringify([{ displayName: manifest.policies.find(p => p.legacyDisplayName).legacyDisplayName, name: `projects/${project}/alertPolicies/99999` }]));
  succeeded(upsertUnit(h, output));
  assert.equal(h.calls().filter(a => a[2] === 'update').length, 0);
  assert.equal(JSON.parse(readFileSync(h.state, 'utf8')).length, 9);
});
