#!/usr/bin/env node
import { pathToFileURL, fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { assertCloudSpendingAuthorized } from './assert-cloud-spend-authorized.mjs';

// This entrypoint never enables billing, schedules work, calls Play, grants
// credits, or deletes evidence. One invocation processes ONE <=100-record page.
// Importing this file and its default dry plan do not load cloud/auth modules.
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SOURCES = ['provider-actions', 'legacy-rtdn', 'known-order-refunds'];
const safeId = value => typeof value === 'string' && value.length > 0 && value.length <= 1024 && !value.includes('/');
const fail = suffix => { throw new Error(`GOOGLE_PLAY_MIGRATION_${suffix}`); };

export function parseMigrationArgs(args = []) {
  const options = { apply: false, enable: false, source: null, environment: null, project: null,
    packageName: null, expectedCommit: null, limit: 100, after: null };
  const fields = { '--source': 'source', '--environment': 'environment', '--project': 'project',
    '--package': 'packageName', '--expected-commit': 'expectedCommit', '--limit': 'limit', '--after': 'after' };
  const seen = new Set();
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (seen.has(arg)) fail('INPUT_INVALID');
    seen.add(arg);
    if (arg === '--apply' || arg === '--enable') options[arg.slice(2)] = true;
    else if (Object.hasOwn(fields, arg)) {
      const value = args[++i];
      if (!value || value.startsWith('--')) fail('INPUT_INVALID');
      if (arg === '--limit' && !/^\d+$/.test(value)) fail('INPUT_INVALID');
      options[fields[arg]] = arg === '--limit' ? Number(value) : value;
    } else fail('INPUT_INVALID');
  }
  return options;
}

export function validateMigrationInputs(options) {
  if (!SOURCES.includes(options.source) || !['staging', 'production'].includes(options.environment)
    || typeof options.project !== 'string' || !/^[a-z][a-z0-9-]{4,61}[a-z0-9]$/.test(options.project)
    || typeof options.packageName !== 'string' || !/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/.test(options.packageName)
    || typeof options.expectedCommit !== 'string' || !/^[a-f0-9]{40}$/.test(options.expectedCommit)
    || !Number.isInteger(options.limit) || options.limit < 1 || options.limit > 100
    || (options.after !== null && !safeId(options.after))) fail('INPUT_INVALID');
  return options;
}

export function assertMigrationGates(options, env = process.env) {
  if (options.apply !== true || options.enable !== true || env.GOOGLE_PLAY_RECOVERY_MIGRATION_ENABLED !== 'true') fail('EXPLICIT_ENABLE_REQUIRED');
  if (env.GOOGLE_PLAY_BILLING_ENABLED !== 'true'
    || (options.source === 'legacy-rtdn' && env.GOOGLE_PLAY_RTDN_ENABLED !== 'true')) fail('BILLING_DISABLED');
  if (env.STORY_ENVIRONMENT !== options.environment || env.GOOGLE_PLAY_PACKAGE_NAME !== options.packageName) fail('ENVIRONMENT_MISMATCH');
  for (const key of ['GOOGLE_CLOUD_PROJECT', 'GCLOUD_PROJECT']) {
    if (env[key] && env[key] !== options.project) fail('PROJECT_MISMATCH');
  }
  if (env.FIRESTORE_EMULATOR_HOST || env.FIREBASE_AUTH_EMULATOR_HOST) fail('EMULATOR_CONFIG_FORBIDDEN');
}

export function assertMigrationSource(expectedCommit, cwd = ROOT) {
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  if (head !== expectedCommit) fail('SOURCE_MISMATCH');
  const status = execFileSync('git', ['status', '--porcelain', '--untracked-files=normal'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  if (status) fail('SOURCE_DIRTY');
}

async function loadAuthorizedRuntime(options) {
  // The actual-clock spend guard, all explicit gates and clean-source check
  // have already passed. No network-capable imports occur above this point.
  const [{ initializeApp, applicationDefault, deleteApp }, { getFirestore }, migration, { configureFirestoreClient }] = await Promise.all([
    import('firebase-admin/app'), import('firebase-admin/firestore'), import('../services/billing-recovery.js'), import('../services/firestore-client.js'),
  ]);
  const app = initializeApp({ credential: applicationDefault(), projectId: options.project }, 'google-play-recovery-migration');
  try {
    const db = configureFirestoreClient(getFirestore(app));
    const migrations = { 'provider-actions': migration.migrateGooglePlayProviderActions,
      'legacy-rtdn': migration.migrateGooglePlayRtdnFailedEvents,
      'known-order-refunds': migration.migrateGooglePlayKnownOrderRefundChecks };
    return { db, migrate: migrations[options.source],
      close: async () => { try { await db.terminate(); } finally { await deleteApp(app); } } };
  } catch (error) { await deleteApp(app); throw error; }
}

// Dependencies are injectable for local regression tests only. The executable
// path below supplies none: no fake clock, cloud client or gate can be supplied
// by CLI input or environment to bypass assertCloudSpendingAuthorized().
export async function runMigrationCli({ args = [], env = process.env,
  assertSpend = assertCloudSpendingAuthorized, assertSource = assertMigrationSource,
  loadRuntime = loadAuthorizedRuntime } = {}) {
  const options = parseMigrationArgs(args);
  if (!options.apply) {
    if (args.length) validateMigrationInputs(options);
    return { dryRun: true, cloudOperationsExecuted: false, pageLimit: options.limit, source: options.source,
      applyNotBeforeUtc: '2027-01-26T00:00:00.000Z', inputValidated: args.length > 0,
      required: ['--apply', '--enable', '--source', '--environment', '--project', '--package', '--expected-commit',
        'GOOGLE_PLAY_RECOVERY_MIGRATION_ENABLED=true', 'GOOGLE_PLAY_BILLING_ENABLED=true',
        'STORY_ENVIRONMENT matching --environment', 'GOOGLE_PLAY_PACKAGE_NAME matching --package',
        'ALLOW_BILLABLE_CLOUD_OPERATIONS=true after owner budget approval', 'GOOGLE_PLAY_RTDN_ENABLED=true for legacy-rtdn'],
      policy: 'One page only. No provider calls, credit changes or deletes. Validated financial records get durable automatic retries or known-order refund checks. Missing identity/currency and integrity failures are never invented or bypassed.' };
  }
  // Must run BEFORE authentication, DB initialization and network module imports.
  // No user-supplied now/date override is passed to this guard.
  assertSpend();
  validateMigrationInputs(options);
  assertMigrationGates(options, env);
  assertSource(options.expectedCommit);
  const runtime = await loadRuntime(options);
  try {
    const result = await runtime.migrate({ db: runtime.db, enabled: true, environment: options.environment,
      packageName: options.packageName, limit: options.limit, after: options.after, sourceCommit: options.expectedCommit });
    const outcomes = {};
    for (const item of result.results) outcomes[item.outcome] = (outcomes[item.outcome] || 0) + 1;
    // Never print raw errors, UID, purchase tokens, arbitrary legacy document IDs
    // or payloads. Normal baseline/hash cursors alone are safe to print.
    const safeCursor = result.nextCursor === null || /^[a-f0-9]{64}(?:-(?:acknowledge|consume))?$/.test(result.nextCursor);
    return { dryRun: false, source: options.source, environment: options.environment,
      sourceCommit: options.expectedCommit, scanned: result.scanned, migrated: result.migrated, outcomes,
      nextCursor: safeCursor ? result.nextCursor : null, cursorRequiresPrivateReview: !safeCursor };
  } finally { await runtime.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(JSON.stringify(await runMigrationCli({ args: process.argv.slice(2) }), null, 2)); }
  catch (error) {
    const code = /^(CLOUD_SPEND_LOCKED|CLOUD_BUDGET_APPROVAL_REQUIRED|GOOGLE_PLAY_MIGRATION_[A-Z_]+)(?=:|$)/.exec(String(error?.message || ''))?.[1];
    console.error(code || 'GOOGLE_PLAY_MIGRATION_FAILED');
    process.exitCode = 2;
  }
}
