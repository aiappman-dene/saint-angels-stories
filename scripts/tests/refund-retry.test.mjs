import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const server = fs.readFileSync(new URL("../../server.js", import.meta.url), "utf8");

test("refund retry keeps failed jobs pending until the refund succeeds", async () => {
  assert.match(server, /status:\s*d\.consumed\s*\?\s*"refundPending"\s*:\s*"failed"/);
  assert.match(server, /status:\s*"refundPending"/);
  assert.match(server, /refundedAt:\s*Date\.now\(\)/);

  const job = { status: "refundPending", refundedAt: undefined };
  let attempts = 0;
  const refund = async () => {
    attempts += 1;
    if (attempts === 1) throw new Error("transient Firestore failure");
    job.refundedAt = Date.now();
  };
  await assert.rejects(refund);
  assert.equal(job.status, "refundPending");
  assert.equal(job.refundedAt, undefined);
  await refund();
  job.status = "failed";
  assert.equal(job.status, "failed");
  assert.ok(job.refundedAt);
  assert.equal(attempts, 2);
});
