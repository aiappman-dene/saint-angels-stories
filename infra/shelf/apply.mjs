import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { assertCloudSpendingAuthorized } from '../../scripts/assert-cloud-spend-authorized.mjs';
import { assertApprovals, fingerprint, gcloudPlan, schedulerJobs, validateConfig, validateCommerce, verifyProof } from './config.mjs';
import { monitoringResources } from './monitoring.mjs';
import { storyQueueIds } from '../../services/queue-routing.js';

// This module never authenticates at import time. The CLI must pass strict source
// preflight first. Every external entry point repeats actual-date/budget gating.
export function guardedCloud(config) {
  assertCloudSpendingAuthorized(); validateConfig(config); assertApprovals(config);
  const run = args => { assertCloudSpendingAuthorized(); return execFileSync('gcloud', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); };
  return {
    run,
    async request(method, url, body) {
      assertCloudSpendingAuthorized();
      const target = new URL(url);
      if (target.protocol !== 'https:' || !/^(?:cloudtasks|cloudscheduler|monitoring|logging|firebase|firebaseappcheck|apikeys|pubsub)\.googleapis\.com$/.test(target.hostname)) throw new Error('SHELF_CLOUD_TARGET_REJECTED');
      const token = run(['auth', 'print-access-token']);
      const response = await fetch(target, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Goog-User-Project': config.projectId }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(60000) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) { const error = new Error(`SHELF_CLOUD_HTTP_${response.status}: ${method} ${target.hostname}${target.pathname}`); error.status = response.status; throw error; }
      return result;
    },
  };
}
const query = (url, key, value) => `${url}${url.includes('?') ? '&' : '?'}${key}=${encodeURIComponent(value)}`;
export async function getOrMissing(cloud, url) {
  try { return await cloud.request('GET', url); } catch (error) { if (error.status === 404) return null; throw error; }
}
async function upsertOneQueue(cloud, config, environment, queueId) {
  const c = config.environments[environment]; const q = c.queueBounds;
  const parent = `projects/${config.projectId}/locations/${config.region}`;
  const name = `${parent}/queues/${queueId}`;
  const url = `https://cloudtasks.googleapis.com/v2/${name}`;
  const body = { name, rateLimits: { maxDispatchesPerSecond: q.maxDispatchesPerSecond, maxConcurrentDispatches: q.maxConcurrentDispatches }, retryConfig: { maxAttempts: q.maxAttempts, maxRetryDuration: `${q.maxRetrySeconds}s`, minBackoff: `${q.minBackoffSeconds}s`, maxBackoff: `${q.maxBackoffSeconds}s`, maxDoublings: q.maxDoublings } };
  const old = await getOrMissing(cloud, url);
  // Do not resume a deliberately paused queue silently.
  if (old && old.state !== 'RUNNING') throw new Error('SHELF_QUEUE_NOT_RUNNING: owner must investigate paused/disabled queue');
  if (old?.httpTarget && Object.keys(old.httpTarget).length) throw new Error('SHELF_QUEUE_ROUTING_OVERRIDE: owner must review existing queue-level override; application task-level worker URL/OIDC must not be silently superseded');
  if (old?.appEngineRoutingOverride && Object.keys(old.appEngineRoutingOverride).length) throw new Error('SHELF_QUEUE_ROUTING_OVERRIDE: App Engine queue is not an approved application HTTP task queue');
  if (old) return cloud.request('PATCH', query(url, 'updateMask', 'rateLimits.maxDispatchesPerSecond,rateLimits.maxConcurrentDispatches,retryConfig'), body);
  return cloud.request('POST', `https://cloudtasks.googleapis.com/v2/${parent}/queues`, body);
}
export async function upsertQueue(cloud, config, environment) {
  const c = config.environments[environment];
  let result;
  for (const queueId of storyQueueIds(environment, c.queueShardCount ?? 1)) result = await upsertOneQueue(cloud, config, environment, queueId);
  return result;
}
export async function upsertSchedulers(cloud, config, environment) {
  const parent = `projects/${config.projectId}/locations/${config.region}`;
  for (const item of schedulerJobs(config, environment)) {
    const { id, ...properties } = item;
    const name = `${parent}/jobs/${id}`; const url = `https://cloudscheduler.googleapis.com/v1/${name}`;
    const old = await getOrMissing(cloud, url);
    if (old && old.state !== 'ENABLED') throw new Error('SHELF_SCHEDULER_PAUSED: owner must inspect existing job');
    if (old) await cloud.request('PATCH', query(url, 'updateMask', 'schedule,timeZone,httpTarget,attemptDeadline,retryConfig'), { name, ...properties });
    else await cloud.request('POST', `https://cloudscheduler.googleapis.com/v1/${parent}/jobs`, { name, ...properties });
  }
}
async function pages(cloud, url, property) {
  const all = []; let token;
  do { const data = await cloud.request('GET', token ? query(url, 'pageToken', token) : url); all.push(...(data[property] || [])); token = data.nextPageToken; } while (token);
  return all;
}
export async function applyMonitoring(cloud, config, environment) {
  const root = `projects/${config.projectId}`;
  const resources = monitoringResources(config, environment);
  const channel = await cloud.request('GET', `https://monitoring.googleapis.com/v3/${config.notificationChannel}`);
  if (channel.type !== 'email' || channel.enabled !== true || channel.verificationStatus === 'UNVERIFIED' || channel.labels?.email_address?.toLowerCase() !== config.monitoringOwnerEmail.toLowerCase()) throw new Error('SHELF_MONITORING_OWNER_CHANNEL_INVALID');
  for (const metric of resources.metrics) {
    const url = `https://logging.googleapis.com/v2/${root}/metrics/${metric.name}`;
    if (await getOrMissing(cloud, url)) await cloud.request('PUT', url, metric);
    else await cloud.request('POST', `https://logging.googleapis.com/v2/${root}/metrics`, metric);
  }
  const existing = await pages(cloud, `https://monitoring.googleapis.com/v3/${root}/alertPolicies`, 'alertPolicies');
  const plan = resources.policies.map(policy => {
    const matches = existing.filter(old => ['managed_by', 'environment', 'policy_id'].every(key => old.userLabels?.[key] === policy.userLabels[key]));
    if (matches.length > 1) throw new Error('SHELF_AMBIGUOUS_ALERT_POLICY');
    return { policy, name: matches[0]?.name };
  });
  for (const { policy, name } of plan) {
    if (name) await cloud.request('PATCH', query(`https://monitoring.googleapis.com/v3/${name}`, 'updateMask', 'displayName,enabled,combiner,severity,userLabels,notificationChannels,documentation,conditions,alertStrategy'), { name, ...policy });
    else await cloud.request('POST', `https://monitoring.googleapis.com/v3/${root}/alertPolicies`, policy);
  }
}
async function waitOperation(cloud, host, operation) {
  if (!/^operations\/[A-Za-z0-9._-]+$/.test(operation.name || '')) throw new Error('SHELF_OPERATION_NAME_INVALID');
  for (let index = 0; index < 90; index++) {
    if (operation.done) { if (operation.error) throw new Error('SHELF_OPERATION_FAILED'); return operation.response; }
    await new Promise(resolve => setTimeout(resolve, 10000));
    operation = await cloud.request('GET', `https://${host}/v2/${operation.name}`);
  }
  throw new Error('SHELF_OPERATION_TIMEOUT');
}
export async function applySecurity(cloud, config) {
  const s = config.security;
  const appPath = `projects/${config.projectId}/androidApps/${s.firebaseAndroidAppId}`;
  const app = await cloud.request('GET', `https://firebase.googleapis.com/v1beta1/${appPath}`);
  if (app.packageName !== s.androidPackage || app.appId !== s.firebaseAndroidAppId || String(app.projectId) !== config.projectId) throw new Error('SHELF_ANDROID_REGISTRATION_MISMATCH');
  const certificates = await pages(cloud, `https://firebase.googleapis.com/v1beta1/${appPath}/sha`, 'certificates');
  for (const [field, hashType, bytes] of [['playAppSigningSha1', 'SHA_1', 20], ['playAppSigningSha256', 'SHA_256', 32]]) for (const value of s[field]) {
    if (!certificates.some(cert => cert.certType === hashType && fingerprint(cert.shaHash, bytes) === fingerprint(value, bytes))) throw new Error('SHELF_PLAY_CERT_NOT_REGISTERED: register owner-verified Play app-signing certificate first; upload certificate alone is insufficient');
  }
  // Do not lower stricter existing integrity requirements or alter licensing.
  const integrityName = `projects/${config.projectNumber}/apps/${s.firebaseAndroidAppId}/playIntegrityConfig`;
  const integrityUrl = `https://firebaseappcheck.googleapis.com/v1/${integrityName}`;
  const integrity = await cloud.request('GET', integrityUrl);
  const level = integrity.deviceIntegrity?.minDeviceRecognitionLevel === 'MEETS_STRONG_INTEGRITY' ? 'MEETS_STRONG_INTEGRITY' : 'MEETS_DEVICE_INTEGRITY';
  await cloud.request('PATCH', query(integrityUrl, 'updateMask', 'appIntegrity.allowUnrecognizedVersion,deviceIntegrity.minDeviceRecognitionLevel'), { name: integrityName, appIntegrity: { allowUnrecognizedVersion: false }, deviceIntegrity: { minDeviceRecognitionLevel: level } });
  for (const [key, field, restrictions] of [
    ['androidApiKeyResource', 'androidKeyRestrictions', { allowedApplications: s.playAppSigningSha1.map(sha => ({ packageName: s.androidPackage, sha1Fingerprint: fingerprint(sha, 20) })) }],
    ['webApiKeyResource', 'browserKeyRestrictions', { allowedReferrers: s.webAllowedReferrers }],
  ]) {
    const url = `https://apikeys.googleapis.com/v2/${s[key]}`;
    const old = await cloud.request('GET', url);
    const other = field === 'androidKeyRestrictions' ? ['browserKeyRestrictions', 'serverKeyRestrictions', 'iosKeyRestrictions'] : ['androidKeyRestrictions', 'serverKeyRestrictions', 'iosKeyRestrictions'];
    if (other.some(k => old.restrictions?.[k])) throw new Error('SHELF_KEY_PLATFORM_MISMATCH: never silently replace another platform restriction');
    const body = { name: s[key], etag: old.etag, restrictions: { ...old.restrictions, [field]: restrictions, apiTargets: s.apiTargets.map(service => ({ service })) } };
    await waitOperation(cloud, 'apikeys.googleapis.com', await cloud.request('PATCH', query(url, 'updateMask', 'restrictions'), body));
  }
  for (const service of ['identitytoolkit.googleapis.com', 'firestore.googleapis.com']) {
    const name = `projects/${config.projectNumber}/services/${service}`;
    await cloud.request('PATCH', `https://firebaseappcheck.googleapis.com/v1/${name}?updateMask=enforcementMode`, { name, enforcementMode: 'ENFORCED' });
  }
}
export async function deployEnvironment(cloud, config, environment, output) {
  // API creation happens after private worker deployment. Every Run setting is
  // explicit; no Cloud Build invocation, no backup/PITR or billing changes.
  await upsertQueue(cloud, config, environment);
  for (const args of gcloudPlan(config, environment, output)) cloud.run(args);
  const c = config.environments[environment];
  for (const role of ['worker', 'api']) {
    const observed = cloud.run(['run', 'services', 'describe', c[role], `--project=${config.projectId}`, `--region=${config.region}`, '--format=value(status.url)']);
    if (observed !== c[`${role}Url`]) throw new Error('SHELF_DEPLOYED_URL_MISMATCH');
  }
  const iam = JSON.parse(cloud.run(['run', 'services', 'get-iam-policy', c.worker, `--project=${config.projectId}`, `--region=${config.region}`, '--format=json']));
  const allowed = new Set([c.taskServiceAccount, c.schedulerServiceAccount, c.replayServiceAccount].map(value => `serviceAccount:${value}`));
  const invokers = (iam.bindings || []).filter(b => b.role === 'roles/run.invoker').flatMap(b => b.members || []);
  if (!invokers.length || invokers.some(member => !allowed.has(member))) throw new Error('SHELF_WORKER_IAM_REVIEW_REQUIRED: unexpected invoker; no automatic removal');
  await applyMonitoring(cloud, config, environment);
  await upsertSchedulers(cloud, config, environment);
}
export async function enableCommerce(cloud, config) {
  validateCommerce(config);
  for (const environment of ['staging', 'production']) verifyProof(config.environments[environment].proofFile, { commit: config.approvedCommit, environment });
  const c = config.commerce; const production = config.environments.production;
  const subscriptionUrl = `https://pubsub.googleapis.com/v1/${c.rtdnSubscription}`;
  const subscription = await cloud.request('GET', subscriptionUrl);
  if (subscription.topic !== c.rtdnTopic || subscription.pushConfig?.pushEndpoint !== `${production.apiUrl}/internal/google-play/rtdn` || subscription.pushConfig?.oidcToken?.serviceAccountEmail !== c.rtdnServiceAccount || subscription.pushConfig?.oidcToken?.audience !== c.rtdnAudience) throw new Error('SHELF_RTDN_PROVIDER_CONFIGURATION_MISMATCH');
  const variables = { GOOGLE_PLAY_BILLING_ENABLED: 'true', GOOGLE_PLAY_RTDN_ENABLED: 'true', GOOGLE_PLAY_ACCOUNT_BINDING_REQUIRED: 'true', GOOGLE_PLAY_RTDN_AUDIENCE: c.rtdnAudience, GOOGLE_PLAY_RTDN_SERVICE_ACCOUNT: c.rtdnServiceAccount };
  const file = path.join(process.env.TMPDIR || '/tmp', `shelf-commerce-${process.pid}.json`);
  // update-env-vars preserves strict security, queue routing and other settings.
  try {
    fs.writeFileSync(file, JSON.stringify(variables) + '\n', { mode: 0o600 });
    const args = Object.entries(variables).map(([key, value]) => `${key}=${value}`).join(',');
    for (const role of ['worker', 'api']) cloud.run(['run', 'services', 'update', production[role], `--project=${config.projectId}`, `--region=${config.region}`, `--update-env-vars=${args}`, '--min=0', '--min-instances=0', '--quiet']);
  } finally { fs.rmSync(file, { force: true }); }
}
