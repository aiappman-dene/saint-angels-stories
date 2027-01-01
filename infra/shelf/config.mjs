import fs from 'node:fs';
import { storyQueueIds } from '../../services/queue-routing.js';
import { STORY_BUDGET_ENV } from '../../config/story-budget.js';

export const ENVIRONMENTS = Object.freeze(['staging', 'production']);
export const RECOVERY_SHARDS = 64;
export const PROOF_CHECKS = Object.freeze(['authAppCheck', 'workerOidc', 'terminalArchiveReplay', 'recoveryExecutors', 'queueSnapshotFreshness', 'monitoringDelivery', 'restoreIntegrity', 'quality8Critic7', 'twelveLocales', 'measuredCapacity', 'modelCapacityApproved']);
const fail = message => { throw new Error(`SHELF_CONFIG: ${message}`); };
const requireMatch = (value, regex, field) => { if (typeof value !== 'string' || !regex.test(value)) fail(field); };
const nonPlaceholder = value => typeof value === 'string' && value.trim().length >= 3 && !/example|placeholder|replace|todo|unknown|\.invalid/i.test(value);
export function fingerprint(value, bytes) {
// nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- bounded and escaped internal vocabulary/configuration; no executable user regex.
  requireMatch(value, new RegExp(`^(?:[0-9a-fA-F]{${bytes * 2}}|(?:[0-9a-fA-F]{2}:){${bytes - 1}}[0-9a-fA-F]{2})$`), `invalid SHA-${bytes === 20 ? '1' : '256'} certificate fingerprint`);
  const hex = value.replaceAll(':', '').toUpperCase();
  if (/^(.)\1+$/.test(hex)) fail('placeholder certificate fingerprint');
  return hex.match(/../g).join(':');
}
export function readConfig(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
export function validateConfig(config, { complete = true } = {}) {
  if (config?.schemaVersion !== 1) fail('schemaVersion must be 1');
  requireMatch(config.projectId, /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/, 'projectId');
  requireMatch(config.projectNumber, /^[1-9][0-9]{5,20}$/, 'projectNumber');
  requireMatch(config.region, /^[a-z]+-[a-z]+[0-9]+$/, 'region');
  if (complete) {
    requireMatch(config.approvedCommit, /^[a-f0-9]{40}$/, 'approvedCommit must be an immutable full SHA');
// nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- bounded and escaped internal vocabulary/configuration; no executable user regex.
    requireMatch(config.image, new RegExp(`^${config.region}-docker\\.pkg\\.dev/${config.projectId}/[a-z0-9-]+/[a-z0-9-]+@sha256:[a-f0-9]{64}$`), 'image must be an Artifact Registry immutable digest in this project/region');
// nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- bounded and escaped internal vocabulary/configuration; no executable user regex.
    requireMatch(config.notificationChannel, new RegExp(`^projects/${config.projectId}/notificationChannels/[0-9]+$`), 'notificationChannel');
    if (!nonPlaceholder(config.monitoringOwnerEmail) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(config.monitoringOwnerEmail)) fail('monitoringOwnerEmail');
  }
  const names = new Set(); const urls = new Set(); const schedulerAccounts = new Set();
  for (const environment of ENVIRONMENTS) {
    const c = config.environments?.[environment];
    if (!c) fail(`missing ${environment}`);
    for (const role of ['api', 'worker']) {
      requireMatch(c[role], /^[a-z][a-z0-9-]{0,61}[a-z0-9]$/, `${environment}.${role}`);
      if (names.has(c[role])) fail('API and worker services must be distinct across environments');
      names.add(c[role]);
      const b = c[`${role}Bounds`];
      if (!b || b.minInstances !== 0 || !Number.isInteger(b.maxInstances) || b.maxInstances < 1 || b.maxInstances > 10000) fail('minInstances must be 0 and explicit maxInstances 1..10000 (administrative bound, not granted quota or throughput)');
      if (!Number.isInteger(b.concurrency) || b.concurrency < 1 || b.concurrency > (role === 'worker' ? 3 : 80)) fail(`${role} concurrency exceeds reviewed bound`);
      if (b.timeoutSeconds !== (role === 'worker' ? 180 : 195) || b.cpu !== '1' || !['512Mi', '1Gi', '2Gi'].includes(b.memory)) fail(`${role} timeout/CPU/memory outside reviewed bounds`);
      if (complete) {
        requireMatch(c[`${role}Url`], /^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.run\.app$/, `${environment}.${role}Url must be exact HTTPS Cloud Run origin`);
        if (urls.has(c[`${role}Url`])) fail('service URLs must be distinct');
        urls.add(c[`${role}Url`]);
      }
    }
    if (c.queue !== `story-generation-${environment}`) fail('queue must match the application environment contract');
    const queues = storyQueueIds(environment, c.queueShardCount ?? 1);
    for (const account of ['runtimeServiceAccount', 'taskServiceAccount', ...(complete ? ['schedulerServiceAccount'] : [])]) {
// nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- bounded and escaped internal vocabulary/configuration; no executable user regex.
      requireMatch(c[account], new RegExp(`^[a-z][a-z0-9-]{4,28}[a-z0-9]@${config.projectId}\\.iam\\.gserviceaccount\\.com$`), `${environment}.${account}`);
    }
    if (complete) {
      if (c.schedulerServiceAccount === c.runtimeServiceAccount || c.schedulerServiceAccount === c.taskServiceAccount || schedulerAccounts.has(c.schedulerServiceAccount)) fail('use a dedicated environment-specific scheduler invoker account');
      schedulerAccounts.add(c.schedulerServiceAccount);
      if (environment === 'production' && /staging/.test(c.apiUrl + c.workerUrl + c.runtimeServiceAccount + c.taskServiceAccount + c.schedulerServiceAccount)) fail('production cannot route through staging');
    }
    if (complete) {
// nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- bounded and escaped internal vocabulary/configuration; no executable user regex.
      requireMatch(c.replayServiceAccount, new RegExp(`^[a-z][a-z0-9-]{4,28}[a-z0-9]@${config.projectId}\\.iam\\.gserviceaccount\\.com$`), `${environment}.replayServiceAccount`);
      if ([c.schedulerServiceAccount, c.taskServiceAccount, c.runtimeServiceAccount].includes(c.replayServiceAccount)) fail('replay requires a separate owner-operated service account');
    }
    const q = c.queueBounds;
    if (!q || !Number.isFinite(q.maxDispatchesPerSecond) || q.maxDispatchesPerSecond <= 0 || q.maxDispatchesPerSecond > 500) fail('queue dispatch rate must be >0 and <=500 per queue; multiple queues do not grant provider capacity');
    if (!Number.isInteger(q.maxConcurrentDispatches) || q.maxConcurrentDispatches < 1 || q.maxConcurrentDispatches > 5000 || q.maxConcurrentDispatches * queues.length > c.workerBounds.maxInstances * c.workerBounds.concurrency) fail('total queue concurrency exceeds worker configured slots or per-queue administrative bound');
    if (q.maxAttempts !== 5 || q.maxRetrySeconds !== 1800 || q.minBackoffSeconds !== 1 || q.maxBackoffSeconds !== 300 || q.maxDoublings !== 8) fail('retry policy must match reviewed bounded policy');
  }
  if (complete) validateSecurity(config);
  return config;
}
export function validateSecurity(config) {
  const s = config.security || {};
  if (s.androidPackage !== 'com.saintangelsstories.app') fail('wrong Android package');
// nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- bounded and escaped internal vocabulary/configuration; no executable user regex.
  requireMatch(s.firebaseAndroidAppId, new RegExp(`^1:${config.projectNumber}:android:[a-f0-9]+$`), 'firebaseAndroidAppId');
  for (const [key, bytes] of [['playAppSigningSha1', 20], ['playAppSigningSha256', 32]]) {
    if (!Array.isArray(s[key]) || !s[key].length) fail(`${key} must contain Play app-signing fingerprints, NOT merely the upload certificate`);
    s[key].forEach(value => fingerprint(value, bytes));
  }
// nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- bounded and escaped internal vocabulary/configuration; no executable user regex.
  for (const key of ['androidApiKeyResource', 'webApiKeyResource']) requireMatch(s[key], new RegExp(`^projects/${config.projectNumber}/locations/global/keys/[A-Za-z0-9_-]+$`), key);
  if (s.androidApiKeyResource === s.webApiKeyResource) fail('native Android and WebView/browser require separate restricted keys');
  if (!Array.isArray(s.webAllowedReferrers) || !s.webAllowedReferrers.length || s.webAllowedReferrers.some(v => !/^https:\/\/(?:localhost|[a-z0-9.-]+)(?::[0-9]+)?(?:\/\*)?$/.test(v) || /example|\.invalid/.test(v))) fail('explicit WebView/browser HTTPS referrers required; never *');
  const allowedApis = ['identitytoolkit.googleapis.com', 'securetoken.googleapis.com', 'firebaseappcheck.googleapis.com', 'firestore.googleapis.com', 'firebaseinstallations.googleapis.com'];
  if (!Array.isArray(s.apiTargets) || !s.apiTargets.length || s.apiTargets.some(v => !allowedApis.includes(v)) || !allowedApis.every(v => s.apiTargets.includes(v))) fail('reviewed Firebase-only API restrictions required; no Gemini/Generative Language client APIs');
  if (!nonPlaceholder(s.registrationProof) || !nonPlaceholder(s.webCompatibilityProof)) fail('owner registration and restricted-key WebView compatibility proof references required');
}
export function assertApprovals(config) {
  for (const key of ['budget', 'iamReviewed', 'securityEnforcement', 'registryStorageCosts', 'schedulerCosts', 'monitoringCosts']) if (config.approvals?.[key] !== true) fail(`explicit ${key} approval required`);
}
export function verifyProof(file, { commit, environment, checks = PROOF_CHECKS, now = Date.now() }) {
  if (!file) fail(`missing ${environment} proofFile`);
  const proof = readConfig(file);
  if (proof.commit !== commit || proof.environment !== environment || proof.synthetic !== false) fail('proof must be non-synthetic, environment-scoped and source-bound');
  const age = now - Date.parse(proof.observedAt);
  if (!Number.isFinite(age) || age < 0 || age > 24 * 60 * 60 * 1000) fail('proof must be observed in the previous 24 hours');
  for (const check of checks) if (proof.checks?.[check]?.passed !== true || !nonPlaceholder(proof.checks?.[check]?.evidence)) fail(`missing substantive ${check} proof reference`);
  return proof;
}
export function validateCommerce(config) {
  const c = config.commerce || {};
  if (c.enabled !== true || c.ownerApproved !== true) fail('commerce requires explicit owner approval and enabled=true');
  for (const key of ['companyName', 'legalPublicationProof', 'playDeveloperAccountId', 'playAppSigningProof', 'providerAccessProof']) if (!nonPlaceholder(c[key])) fail(`commerce.${key}`);
  requireMatch(c.companiesHouseNumber, /^(?:[0-9]{8}|[A-Z]{2}[0-9]{6})$/, 'Companies House number');
  if (!nonPlaceholder(c.supportEmail) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.supportEmail)) fail('supportEmail');
  if (JSON.stringify(c.products) !== JSON.stringify({ monthly_subscription_599: 30, starter_3_stories_099: 3 })) fail('exact Play products/credit grants required');
// nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- bounded and escaped internal vocabulary/configuration; no executable user regex.
  requireMatch(c.rtdnTopic, new RegExp(`^projects/${config.projectId}/topics/[A-Za-z0-9._~-]+$`), 'RTDN topic');
// nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- bounded and escaped internal vocabulary/configuration; no executable user regex.
  requireMatch(c.rtdnSubscription, new RegExp(`^projects/${config.projectId}/subscriptions/[A-Za-z0-9._~-]+$`), 'RTDN subscription');
// nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- bounded and escaped internal vocabulary/configuration; no executable user regex.
  requireMatch(c.rtdnServiceAccount, new RegExp(`^[a-z][a-z0-9-]{4,28}[a-z0-9]@${config.projectId}\\.iam\\.gserviceaccount\\.com$`), 'RTDN service account');
  if (c.rtdnAudience !== config.environments.production.apiUrl) fail('RTDN audience must exactly equal production API origin');
  verifyProof(c.proofFile, { commit: config.approvedCommit, environment: 'commerce', checks: ['legalPublished', 'playProductsActive', 'playIntegrity', 'purchaseRenewCancelRestore', 'providerCrashRecovery', 'rtdnOidc', 'accountDeletionRetention', 'commerceOnSignedBuild'] });
}
export function serviceEnvironment(config, environment, role) {
  const c = config.environments[environment];
  return {
    NODE_ENV: 'production', APP_ENV: environment, STORY_ENVIRONMENT: environment,
    SERVICE_ROLE: role === 'worker' ? 'worker' : environment === 'staging' ? 'staging' : 'api',
    FIREBASE_PROJECT_ID: config.projectId, GCP_PROJECT_ID: config.projectId, GOOGLE_CLOUD_PROJECT: config.projectId,
    GOOGLE_CLOUD_LOCATION: 'global', ...STORY_BUDGET_ENV,
    REQUIRE_AUTH_FOR_AI_ROUTES: 'true', REQUIRE_APP_CHECK: 'true', ADMIN_DIAGNOSTICS_ENABLED: 'false',
    GOOGLE_PLAY_PACKAGE_NAME: 'com.saintangelsstories.app', GOOGLE_PLAY_BILLING_ENABLED: 'false', GOOGLE_PLAY_RTDN_ENABLED: 'false', GOOGLE_PLAY_ACCOUNT_BINDING_REQUIRED: 'true',
    STORY_QUEUE_ENABLED: 'true', CLOUD_TASKS_LOCATION: config.region, STORY_WORKER_URL: c.workerUrl,
    STORY_QUEUE_SHARD_COUNT: String(c.queueShardCount ?? 1),
    STORY_WORKER_SERVICE_ACCOUNT: c.taskServiceAccount, WORKER_OIDC_AUDIENCE: c.workerUrl, WORKER_OIDC_SERVICE_ACCOUNT: c.taskServiceAccount,
    RECOVERY_OIDC_AUDIENCE: c.workerUrl, RECOVERY_OIDC_SERVICE_ACCOUNT: c.schedulerServiceAccount,
    RECOVERY_REPLAY_SERVICE_ACCOUNT: c.replayServiceAccount || '',
    RECOVERY_SHARD_COUNT: '64', RECOVERY_EXECUTION_ENABLED: 'true',
    BASE_URL: role === 'api' ? c.apiUrl : c.workerUrl,
    ALLOWED_ORIGINS: 'https://localhost,capacitor://localhost',
  };
}
export function schedulerJobs(config, environment) {
  const c = config.environments[environment]; const jobs = [];
  const make = (id, body) => ({ id: `shelf-${environment}-${id}`, schedule: '*/5 * * * *', timeZone: 'Etc/UTC', httpTarget: { uri: `${c.workerUrl}/internal/recovery/run`, httpMethod: 'POST', headers: { 'Content-Type': 'application/json' }, body: Buffer.from(JSON.stringify({ environment, ...body })).toString('base64'), oidcToken: { serviceAccountEmail: c.schedulerServiceAccount, audience: c.workerUrl } }, attemptDeadline: '180s', retryConfig: { retryCount: 3, minBackoffDuration: '10s', maxBackoffDuration: '60s', maxDoublings: 2 } });
  for (const executor of ['story-recovery', 'billing-outbox']) for (let recoveryShard = 0; recoveryShard < RECOVERY_SHARDS; recoveryShard++) jobs.push(make(`${executor}-${recoveryShard}`, { executor, recoveryShard, limit: 20 }));
  jobs.push(make('queue-snapshot', { executor: 'queue-snapshot', limit: 20 }));
  jobs.push(make('billing-voided', { executor: 'billing-voided', limit: 100 }));
  for (const job of jobs) {
    const body = JSON.parse(Buffer.from(job.httpTarget.body, 'base64').toString('utf8'));
    if (Number.isInteger(body.recoveryShard)) job.schedule = `${(body.recoveryShard + (body.executor === 'billing-outbox' ? 2 : 0)) % 5}-59/5 * * * *`;
  }
  return jobs;
}
export function gcloudPlan(config, environment, directory) {
  const c = config.environments[environment];
  const scope = [`--project=${config.projectId}`, `--region=${config.region}`, '--quiet'];
  const plan = [];
  for (const role of ['worker', 'api']) {
    const b = c[`${role}Bounds`];
    plan.push(['run', 'deploy', c[role], ...scope, `--image=${config.image}`, `--service-account=${c.runtimeServiceAccount}`, '--platform=managed', '--execution-environment=gen2', '--scaling=auto', '--cpu-throttling', '--min=0', '--min-instances=0', `--max=${b.maxInstances}`, `--max-instances=${b.maxInstances}`, `--concurrency=${b.concurrency}`, `--timeout=${b.timeoutSeconds}s`, `--cpu=${b.cpu}`, `--memory=${b.memory}`, role === 'worker' ? '--no-allow-unauthenticated' : '--allow-unauthenticated', role === 'worker' ? '--invoker-iam-check' : '--no-invoker-iam-check', `--env-vars-file=${directory}/${environment}-${role}-env.json`]);
  }
  for (const account of [c.taskServiceAccount, c.schedulerServiceAccount]) plan.push(['run', 'services', 'add-iam-policy-binding', c.worker, ...scope, `--member=serviceAccount:${account}`, '--role=roles/run.invoker']);
  if (c.replayServiceAccount) plan.push(['run', 'services', 'add-iam-policy-binding', c.worker, ...scope, `--member=serviceAccount:${c.replayServiceAccount}`, '--role=roles/run.invoker']);
  for (const queue of storyQueueIds(environment, c.queueShardCount ?? 1)) plan.push(['tasks', 'queues', 'add-iam-policy-binding', queue, `--project=${config.projectId}`, `--location=${config.region}`, `--member=serviceAccount:${c.runtimeServiceAccount}`, '--role=roles/cloudtasks.enqueuer', '--quiet']);
  if (c.taskServiceAccount !== c.runtimeServiceAccount) plan.push(['iam', 'service-accounts', 'add-iam-policy-binding', c.taskServiceAccount, `--project=${config.projectId}`, `--member=serviceAccount:${c.runtimeServiceAccount}`, '--role=roles/iam.serviceAccountUser', '--quiet']);
  plan.push(['iam', 'service-accounts', 'add-iam-policy-binding', c.taskServiceAccount, `--project=${config.projectId}`, `--member=serviceAccount:service-${config.projectNumber}@gcp-sa-cloudtasks.iam.gserviceaccount.com`, '--role=roles/iam.serviceAccountUser', '--quiet']);
  return plan;
}
