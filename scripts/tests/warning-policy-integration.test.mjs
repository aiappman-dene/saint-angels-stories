import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { runMigrationCli, parseMigrationArgs, validateMigrationInputs } from '../migrate-google-play-recovery.mjs';

const sha = 'a'.repeat(40);
const args = ['--source', 'known-order-refunds', '--environment', 'production', '--project', 'local-project',
  '--package', 'com.saintangelsstories.app', '--expected-commit', sha, '--limit', '20'];

test('known-order refund migration dry plan validates source and never loads cloud runtime', async () => {
  assert.equal(validateMigrationInputs(parseMigrationArgs(args)).source, 'known-order-refunds');
  const result = await runMigrationCli({ args,
    assertSpend() { assert.fail('dry plan spend'); }, assertSource() { assert.fail('dry plan source'); },
    loadRuntime() { assert.fail('dry plan auth or database'); } });
  assert.equal(result.dryRun, true); assert.equal(result.cloudOperationsExecuted, false);
  assert.equal(result.source, 'known-order-refunds'); assert.equal(result.pageLimit, 20);
  assert.match(result.policy, /durable automatic retries or known-order refund checks/);
});

test('known-order apply stays locked before any source or network initialization', async () => {
  await assert.rejects(runMigrationCli({ args: ['--apply', '--enable', ...args],
    assertSpend() { throw Error('CLOUD_SPEND_LOCKED'); }, assertSource() { assert.fail('source before lock'); },
    loadRuntime() { assert.fail('cloud before lock'); } }), /CLOUD_SPEND_LOCKED/);
});

test('authorized injected known-order path keeps gate order and one bounded page without RTDN activation', async () => {
  const order = [];
  const result = await runMigrationCli({ args: ['--apply', '--enable', ...args],
    env: { GOOGLE_PLAY_RECOVERY_MIGRATION_ENABLED: 'true', GOOGLE_PLAY_BILLING_ENABLED: 'true',
      GOOGLE_PLAY_RTDN_ENABLED: 'false', STORY_ENVIRONMENT: 'production', GOOGLE_PLAY_PACKAGE_NAME: 'com.saintangelsstories.app' },
    assertSpend() { order.push('spend'); }, assertSource(value) { assert.equal(value, sha); order.push('source'); },
    async loadRuntime(options) {
      assert.equal(options.source, 'known-order-refunds'); order.push('runtime');
      return { db: {}, async migrate(input) {
        order.push('migrate'); assert.equal(input.limit, 20); assert.equal(input.sourceCommit, sha);
        return { scanned: 0, migrated: 0, results: [], nextCursor: null };
      }, async close() { order.push('close'); } };
    } });
  assert.deepEqual(order, ['spend', 'source', 'runtime', 'migrate', 'close']);
  assert.equal(result.source, 'known-order-refunds'); assert.equal(result.scanned, 0);
  const source = fs.readFileSync(new URL('../migrate-google-play-recovery.mjs', import.meta.url), 'utf8');
  assert.match(source, /'known-order-refunds': migration\.migrateGooglePlayKnownOrderRefundChecks/);
});

test('due-order refund maintenance has its exact composite index staged once', () => {
  const indexes = JSON.parse(fs.readFileSync(new URL('../../firestore.indexes.json', import.meta.url))).indexes;
  const expected = ['environment', 'packageName', 'refundCheckState', 'refundCheckAt'];
  const matching = indexes.filter(row => row.collectionGroup === 'googlePlayOrders' && row.queryScope === 'COLLECTION'
    && JSON.stringify(row.fields.map(field => field.fieldPath)) === JSON.stringify(expected));
  assert.equal(matching.length, 1);
  assert.ok(matching[0].fields.every(field => field.order === 'ASCENDING'));
});
