import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../../middleware/budget-guard.js', import.meta.url), 'utf8');
function actual({ env = {}, start = '2026-12-29T00:00:00Z', brokenLogger = false } = {}) {
  let clock = Date.parse(start);
  class ClockDate extends Date {
    constructor(...args) { super(...(args.length ? args : [clock])); }
    static now() { return clock; }
  }
  const logs = [];
  const context = vm.createContext({ Date: ClockDate, process: { env }, console: {
    warn: value => { if (brokenLogger) throw new Error('synthetic sink failure'); logs.push(JSON.parse(value)); },
  } });
  const executable = source.replace(/export function /g, 'function ').replace(/export default budgetGuard;/, '')
    + '\nglobalThis.actual = { addSpend, getMonthlySpend, budgetGuard };';
  vm.runInContext(executable, context, { timeout: 1000 });
  return { ...context.actual, logs, setClock: value => { clock = Date.parse(value); } };
}
function request(actual) {
  let next = 0;
  const response = { status() { assert.fail('Cost middleware must never reject a request'); }, json() { assert.fail('No cost rejection response'); } };
  actual.budgetGuard({ authUser: { uid: 'synthetic-private-owner' }, body: { childName: 'synthetic-private-child' } }, response, () => { next++; });
  assert.equal(next, 1);
}

for (const field of ['AI_COST_WARNING_SPEND_USD', 'AI_EMERGENCY_SHUTDOWN_SPEND_USD']) {
  test(`actual ${field} produces warnings, never an admission rejection`, () => {
    const a = actual({ env: { [field]: '0.1', STORY_ENVIRONMENT: 'production' } });
    a.addSpend(0.2);
    for (let n = 0; n < 12; n++) request(a);
    assert.equal(a.logs.length, 12);
    assert.equal(a.getMonthlySpend(), 0.2);
    assert.equal(a.logs[0].event, 'story.cost_warning');
    assert.equal(a.logs[0].severity, 'WARNING');
    assert.equal(a.logs[0].policy, 'warning_only');
    assert.equal(a.logs[0].monthKey, '2026-12');
    assert.equal(a.logs[0].estimatedSpendUsd, 0.2);
    assert.doesNotMatch(JSON.stringify(a.logs), /synthetic-private|authUser|childName|purchaseToken/);
  });
}

for (const value of [undefined, '', 'invalid', '0', '-1', 'Infinity']) {
  test(`actual unconfigured/invalid warning target ${String(value)} cannot reject`, () => {
    const a = actual({ env: { AI_COST_WARNING_SPEND_USD: value } });
    a.addSpend(10); request(a);
    assert.equal(a.logs.length, 0);
  });
}

test('actual new warning target takes precedence over the legacy field', () => {
  const a = actual({ env: { AI_COST_WARNING_SPEND_USD: '2', AI_EMERGENCY_SHUTDOWN_SPEND_USD: '0.1' } });
  a.addSpend(1); request(a); assert.equal(a.logs.length, 0);
  a.addSpend(2); request(a); assert.equal(a.logs.length, 1);
});

test('actual warning logger failure cannot reject or lose the request', () => {
  const a = actual({ env: { AI_COST_WARNING_SPEND_USD: '0.1' }, brokenLogger: true });
  a.addSpend(10); request(a); assert.equal(a.getMonthlySpend(), 10);
});

for (const [before, after] of [
  ['2027-02-28T23:59:59Z', '2027-03-01T00:00:00Z'],
  ['2027-04-30T23:59:59Z', '2027-05-01T00:00:00Z'],
  ['2026-12-31T23:59:59Z', '2027-01-01T00:00:00Z'],
]) {
  test(`actual process telemetry resets at UTC calendar boundary ${after}`, () => {
    const a = actual({ start: before, env: { AI_COST_WARNING_SPEND_USD: '1' } });
    a.addSpend(2); request(a); assert.equal(a.logs.length, 1);
    a.setClock(after); assert.equal(a.getMonthlySpend(), 0); request(a);
    assert.equal(a.logs.length, 1); a.addSpend(0.5); assert.equal(a.getMonthlySpend(), 0.5);
  });
}

test('actual process telemetry ignores invalid spend without poisoning valid accounting', () => {
  const a = actual();
  for (const value of [-1, NaN, Infinity, undefined, '1']) a.addSpend(value);
  a.addSpend(0.5); assert.equal(a.getMonthlySpend(), 0.5); request(a);
});

test('actual staging warnings remain environment-scoped and contain no request payload', () => {
  const a = actual({ env: { AI_COST_WARNING_SPEND_USD: '1', STORY_ENVIRONMENT: 'staging' } });
  a.addSpend(2); request(a); assert.equal(a.logs[0].environment, 'staging');
  assert.deepEqual(Object.keys(a.logs[0]).sort(), ['event', 'severity', 'environment', 'scope', 'policy', 'estimatedSpendUsd', 'warningTargetUsd', 'monthKey'].sort());
});
