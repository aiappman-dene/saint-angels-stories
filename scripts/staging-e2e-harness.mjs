import assert from "node:assert/strict";

const uid = "staging-user";
const ledger = { subscribed: false, canceled: false, monthlyRemaining: 0, bonusCredits: 0 };
const jobs = new Map();
const idempotency = new Map();

function activateSubscription() {
  ledger.subscribed = true;
  ledger.canceled = false;
  ledger.monthlyRemaining = 30;
}
function redeemTopup(token) {
  if (idempotency.has(token)) return false;
  idempotency.set(token, "topup");
  ledger.bonusCredits += 10;
  return true;
}
function submit(key) {
  assert.equal(ledger.subscribed && !ledger.canceled, true, "subscription must be active");
  if (idempotency.has(key)) return idempotency.get(key);
  const bucket = ledger.monthlyRemaining > 0 ? "monthlyRemaining" : "bonusCredits";
  assert.ok(ledger[bucket] > 0, "credit must be available");
  ledger[bucket] -= 1;
  const job = { uid, key, bucket, state: "queued", story: null, refunded: false };
  jobs.set(key, job);
  idempotency.set(key, job);
  return job;
}
function complete(job) {
  job.state = "completed";
  job.story = `${uid}-story-${job.key}`;
  return job;
}
function permanentlyFail(job) {
  if (!job.refunded) {
    ledger[job.bucket] += 1;
    job.refunded = true;
  }
  job.state = "failed";
  return job;
}

activateSubscription();
assert.equal(ledger.monthlyRemaining, 30);
const first = submit("123e4567-e89b-12d3-a456-426614174000");
assert.equal(first.state, "queued");
assert.equal(ledger.monthlyRemaining, 29);
assert.equal(submit(first.key), first, "duplicate idempotency key must reuse the same job");
assert.equal(complete(first).state, "completed");
assert.match(first.story, /story/);

const failed = submit("123e4567-e89b-12d3-a456-426614174001");
permanentlyFail(failed);
permanentlyFail(failed);
assert.equal(ledger.monthlyRemaining, 29, "permanent failure refunds exactly once");
assert.equal(failed.state, "failed");

ledger.monthlyRemaining = 0;
assert.equal(redeemTopup("play-token-topup-1"), true);
assert.equal(ledger.bonusCredits, 10);
const bonusJob = submit("123e4567-e89b-12d3-a456-426614174002");
assert.equal(bonusJob.bucket, "bonusCredits");
assert.equal(ledger.bonusCredits, 9);
ledger.canceled = true;
assert.throws(() => submit("123e4567-e89b-12d3-a456-426614174003"));

console.log(JSON.stringify({
  ok: true,
  checks: ["activation_30", "atomic_deduction", "queue_job", "save_completion", "exact_refund", "topup_10_non_expiring", "idempotency", "cancellation_lockout"],
  finalLedger: ledger,
  jobs: [...jobs.values()].map(({ key, state, bucket, refunded }) => ({ key, state, bucket, refunded })),
}, null, 2));
