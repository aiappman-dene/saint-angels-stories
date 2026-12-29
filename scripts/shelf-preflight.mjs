#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { assertCloudSpendingAuthorized } from './assert-cloud-spend-authorized.mjs';
import { readConfig, validateConfig, assertApprovals, validateCommerce, verifyProof, schedulerJobs, serviceEnvironment, gcloudPlan } from '../infra/shelf/config.mjs';
import { storyQueueIds } from '../services/queue-routing.js';

export function preflight({ config, apply = false, commerce = false, strict = false, expectedCommit, cwd = process.cwd() }) {
  // Actual clock only on operational entrypoint; no environment date override.
  if (apply) assertCloudSpendingAuthorized();
  validateConfig(config, { complete: apply || strict });
  if (apply || strict) {
    assertApprovals(config);
    const actual = execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' }).trim();
    if (!expectedCommit || expectedCommit !== config.approvedCommit || actual !== expectedCommit) throw new Error('SHELF_SOURCE_MISMATCH: HEAD, approvedCommit and --expected-commit must match');
    const tracked = execFileSync('git', ['status', '--porcelain', '--untracked-files=normal'], { cwd, encoding: 'utf8' }).trim();
    const credential = process.env.GOOGLE_GHA_CREDS_PATH || process.env.GOOGLE_APPLICATION_CREDENTIALS || '';
    const generated = credential && path.dirname(path.resolve(credential)) === path.resolve(cwd) && /^gha-creds-[a-f0-9]+\.json$/.test(path.basename(credential)) ? `?? ${path.basename(credential)}` : '';
    if (tracked.split('\n').filter(line => line && line !== generated).length) throw new Error('SHELF_SOURCE_DIRTY: use a clean checkout; owner config/proof files must live outside the repository');
  }
  if (commerce) { validateCommerce(config); for (const name of ['staging', 'production']) verifyProof(config.environments[name].proofFile, { commit: config.approvedCommit, environment: name }); }
  return { dryRun: !apply, applyNotBeforeUtc: '2027-01-26T00:00:00.000Z', cloudOperationsExecuted: false, environments: ['staging', 'production'], recoveryShards: 64, schedulerJobsPerEnvironment: schedulerJobs(config, 'staging').length, backupsAndPitr: 'preserved; no deletion or settings operation', capacityGuarantee: false, commerceRequested: commerce };
}
export function renderPlan(config, output) {
  fs.mkdirSync(output, { recursive: true });
  const plan = {};
  for (const environment of ['staging', 'production']) {
    for (const role of ['api', 'worker']) fs.writeFileSync(path.join(output, `${environment}-${role}-env.json`), JSON.stringify(serviceEnvironment(config, environment, role), null, 2) + '\n');
    const jobs = schedulerJobs(config, environment);
    fs.writeFileSync(path.join(output, `${environment}-scheduler.json`), JSON.stringify(jobs, null, 2) + '\n');
    plan[environment] = { serviceCommands: gcloudPlan(config, environment, output), queue: config.environments[environment].queueBounds, queueIds: storyQueueIds(environment, config.environments[environment].queueShardCount ?? 1), terminalHandling: 'application durable terminal archive + authenticated replay; no Cloud Tasks DLQ', schedulerJobs: jobs.length };
  }
  fs.writeFileSync(path.join(output, 'plan.json'), JSON.stringify(plan, null, 2) + '\n');
  return plan;
}
export function parseArgs(args) {
  const options = { config: 'infra/shelf/environments.json', output: '', apply: false, commerce: false, strict: false, expectedCommit: '' };
  for (let index = 0; index < args.length; index++) {
    const key = args[index];
    if (['--apply', '--commerce', '--strict'].includes(key)) options[key.slice(2)] = true;
    else if (['--config', '--output', '--expected-commit'].includes(key)) {
      const value = args[++index];
      if (!value || value.startsWith('--')) throw new Error(`Missing ${key} value`);
      options[key === '--expected-commit' ? 'expectedCommit' : key.slice(2)] = value;
    } else throw new Error(`Unknown argument ${key}`);
  }
  return options;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const config = readConfig(args.config);
    const result = preflight({ ...args, config });
    if (args.output) renderPlan(config, path.resolve(args.output));
    console.log(JSON.stringify(result, null, 2));
    if (!args.strict && !args.apply) console.log('DRY RUN: template review only. Missing owner inputs are NOT approved. Use --strict on a clean approved checkout before authentication.');
  } catch (error) { console.error(error.message); process.exitCode = 2; }
}
