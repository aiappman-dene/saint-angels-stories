#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { readConfig, validateConfig } from './config.mjs';
import { monitoringResources } from './monitoring.mjs';
import { guardedCloud, applyMonitoring } from './apply.mjs';
import { preflight } from '../../scripts/shelf-preflight.mjs';

try {
  if (process.argv.length !== 2) throw new Error('Configure shelf monitoring with environment only');
  const apply = process.env.APPLY_PRODUCTION_MONITORING || 'false';
  if (!['true', 'false'].includes(apply)) throw new Error('APPLY_PRODUCTION_MONITORING must be true or false');
  const config = readConfig(process.env.SHELF_READY_CONFIG);
  if (apply === 'true') preflight({ config, apply: true, expectedCommit: process.env.SHELF_EXPECTED_COMMIT });
  else validateConfig(config, { complete: false });
  const output = process.env.MONITORING_OUTPUT_DIR || fs.mkdtempSync('/tmp/shelf-monitoring-');
  fs.mkdirSync(output, { recursive: true });
  for (const environment of ['staging', 'production']) fs.writeFileSync(path.join(output, `${environment}-monitoring.json`), JSON.stringify(monitoringResources(config, environment), null, 2) + '\n');
  if (apply === 'true') { const cloud = guardedCloud(config); for (const environment of ['staging', 'production']) await applyMonitoring(cloud, config, environment); }
  else console.log(`DRY RUN: shelf metrics and policies generated in ${output}; no cloud calls. Delivery, initial heartbeat and absence alarms require future proof.`);
} catch (error) { console.error(error.message); process.exitCode = 2; }
