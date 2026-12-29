import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { assertCloudSpendingAuthorized, CLOUD_SPEND_UNLOCK_UTC } from '../assert-cloud-spend-authorized.mjs';

for (const now of ['2026-12-29T00:00:00Z', '2027-01-25T23:59:59.999Z', 'invalid-date']) {
  test(`cloud spending locked at ${now} even with explicit approval`, () => {
    assert.throws(() => assertCloudSpendingAuthorized({ now, approved: 'true' }), /CLOUD_SPEND_LOCKED/);
  });
}
for (const approved of [undefined, '', false, 'false', 'TRUE', '1']) {
  test(`cloud spending requires exact explicit true approval, not ${String(approved)}`, () => {
    assert.throws(() => assertCloudSpendingAuthorized({ now: CLOUD_SPEND_UNLOCK_UTC, approved }), /BUDGET_APPROVAL_REQUIRED/);
  });
}
test('cloud spending unlocks only on January26 with explicit budget authorization', () => {
  assert.equal(assertCloudSpendingAuthorized({ now: CLOUD_SPEND_UNLOCK_UTC, approved: 'true' }), true);
});
test('Cloud Run workflow cannot deploy automatically and checks spend before obtaining credentials', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/cloud-run-deploy.yml', import.meta.url), 'utf8');
  assert.match(workflow, /if: github\.event_name == 'workflow_dispatch'/);
  const gate = workflow.indexOf('run: node scripts/assert-cloud-spend-authorized.mjs');
  assert.ok(gate > 0 && gate < workflow.indexOf('uses: google-github-actions/auth@'));
  assert.match(workflow, /ALLOW_BILLABLE_CLOUD_OPERATIONS \|\| 'false'/);
});
test('spend checker CLI never trusts a caller-supplied clock override', () => {
  const result = spawnSync(process.execPath, ['scripts/assert-cloud-spend-authorized.mjs'], {
    cwd: new URL('../../', import.meta.url), encoding: 'utf8',
    env: { ...process.env, ALLOW_BILLABLE_CLOUD_OPERATIONS: 'true', NOW: '2099-01-01', EXPORT_DATE: '2099-01-01' },
  });
  if (Date.now() < Date.parse(CLOUD_SPEND_UNLOCK_UTC)) {
    assert.equal(result.status, 2); assert.match(result.stderr, /CLOUD_SPEND_LOCKED/);
  } else assert.equal(result.status, 0);
});
