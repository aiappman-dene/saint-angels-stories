import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";

// Strictly offline: never import server.js, Firebase Admin, billing services, or
// credentials. Execute the unchanged production function with local dependencies.
// These mocks prove deterministic contracts, not live Firestore contention.
const root = new URL("../../", import.meta.url);
const server = fs.readFileSync(new URL("server.js", root), "utf8");
const collections = ["googlePlayPurchaseTokens", "googlePlayOrders"];
const owner = "synthetic-deleting-owner";
const foreignOwner = "synthetic-other-owner";
const now = 1800000000123;
const tokenHash = "abcdef0123456789".repeat(4);
const packageName = "com.saintangelsstories.app";
const productId = "synthetic-product";
const clone = value => value === undefined ? undefined : structuredClone(value);

function functionSource(name) {
  const signature = `async function ${name}(`;
  const start = server.indexOf(signature);
  assert.ok(start >= 0, `Missing actual production function: ${name}`);
  assert.equal(server.indexOf(signature, start + signature.length), -1, "Function must have one definition");
  const end = server.indexOf("\n}", start);
  assert.ok(end > start, `Missing top-level terminator: ${name}`);
  return server.slice(start, end + 2);
}
const actualSource = functionSource("retireGooglePlayFraudRecords");
const retire = vm.runInNewContext(`(${actualSource})`, {
  Date: Object.freeze({ now: () => now }),
  fetch: () => assert.fail("LIVE_NETWORK_FORBIDDEN"),
}, { filename: "actual-server-retireGooglePlayFraudRecords.js", timeout: 1000 });
assert.equal(typeof retire, "function");

class MemoryDb {
  constructor({ marker = true } = {}) {
    this.data = new Map();
    this.queries = [];
    this.transactions = [];
    this.commits = [];
    this.afterQuery = null;
    this.beforeTransaction = null;
    this.beforeCommit = null;
    if (marker) this.data.set(`accountDeletions/${owner}`, { uid: owner, status: "in_progress" });
  }
  ref(path) { return { path, id: path.split("/").at(-1) }; }
  snapshot(ref) {
    const value = clone(this.data.get(ref.path));
    return { ref, id: ref.id, exists: value !== undefined, data: () => clone(value) };
  }
  collection(path) { return this.query(path); }
  query(path, filters = [], cap = Infinity) {
    return {
      doc: id => this.ref(`${path}/${id}`),
      where: (field, operator, value) => {
        assert.equal(field, "uid", "Fraud retirement queries must be scoped by owner UID");
        assert.equal(operator, "==", "Only exact ownership matches are permitted");
        return this.query(path, [...filters, [field, operator, value]], cap);
      },
      limit: limit => {
        assert.ok(Number.isInteger(limit) && limit > 0, "Query must have a positive bounded page size");
        return this.query(path, filters, limit);
      },
      get: async () => {
        assert.ok(this.queries.length < 30, "Retirement must terminate rather than endlessly querying full pages");
        const docs = [...this.data].filter(([key, value]) => key.startsWith(`${path}/`) &&
          !key.slice(path.length + 1).includes("/") &&
          filters.every(([field, , expected]) => value[field] === expected))
          .slice(0, cap).map(([key]) => this.snapshot(this.ref(key)));
        const snapshot = { docs, size: docs.length, empty: docs.length === 0 };
        this.queries.push({ path, filters: clone(filters), limit: cap, size: docs.length, ids: docs.map(doc => doc.id) });
        if (this.afterQuery) await this.afterQuery(snapshot, this);
        return snapshot;
      },
    };
  }
  async runTransaction(callback) {
    if (this.beforeTransaction) await this.beforeTransaction(this);
    const transaction = { attempts: [] };
    this.transactions.push(transaction);
    for (let attempt = 0; attempt < 4; attempt++) {
      const reads = [], writes = [];
      transaction.attempts.push({ reads, writes });
      const tx = {
        get: async ref => {
          assert.equal(writes.length, 0, "Firestore transactions require reads before writes");
          reads.push(ref.path);
          return this.snapshot(ref);
        },
        set: (ref, data, options = {}) => {
          writes.push({ path: ref.path, data: clone(data), options: clone(options) });
        },
        delete: () => assert.fail("Fraud barriers must be retired, never deleted"),
      };
      const result = await callback(tx);
      if (this.beforeCommit && await this.beforeCommit(writes, attempt, this) === "retry") continue;
      // Stage all writes until callback and commit hook both succeed. Failed
      // transactions must never leak partial personal-data replacements.
      for (const write of writes) {
        this.data.set(write.path, write.options.merge
          ? { ...this.data.get(write.path), ...write.data } : clone(write.data));
      }
      this.commits.push(...clone(writes));
      return result;
    }
    assert.fail("Local transaction retry budget exhausted");
  }
}

function personalRecord(overrides = {}) {
  return {
    uid: owner, environment: "production", tokenHash, packageName, productId,
    purchaseToken: "PRIVATE_RAW_PURCHASE_TOKEN", token: "PRIVATE_TOKEN_ALIAS",
    linkedPurchaseToken: "PRIVATE_LINKED_TOKEN", pendingRefundToken: "PRIVATE_REFUND_TOKEN",
    orderId: "PRIVATE_RAW_ORDER_ID", lastSuccessfulOrderId: "PRIVATE_LAST_ORDER_ID",
    accountId: "PRIVATE_ACCOUNT_ID", obfuscatedAccountId: "PRIVATE_OBFUSCATED_ACCOUNT",
    externalAccountIdentifiers: { obfuscatedExternalAccountId: "PRIVATE_PROVIDER_ACCOUNT" },
    email: "PRIVATE_EMAIL", parentName: "PRIVATE_PARENT_NAME", account: { uid: owner, name: "PRIVATE_ACCOUNT_NAME" },
    childId: "PRIVATE_CHILD_ID", childName: "PRIVATE_CHILD_NAME", children: [{ name: "PRIVATE_NESTED_CHILD" }],
    providerResponse: { purchaseToken: "PRIVATE_NESTED_TOKEN", childName: "PRIVATE_PROVIDER_CHILD" },
    classified: { orderId: "PRIVATE_CLASSIFIED_ORDER", purchaseToken: "PRIVATE_CLASSIFIED_TOKEN" },
    payload: { story: "PRIVATE_CHILD_STORY" }, state: "revoked", revoked: true,
    createdAt: 123, updatedAt: 456, attempts: 9, arbitraryPersonalField: "PRIVATE_UNEXPECTED_DATA",
    ...overrides,
  };
}
function seed(db, collection, id = "owned-record", overrides = {}) {
  const path = `${collection}/${id}`;
  db.data.set(path, personalRecord(overrides));
  return path;
}
function expectedBarrier(environment = "production", optional = { tokenHash, packageName, productId }) {
  return { uid: null, environment, accountDeleted: true, retiredAt: now, ...optional };
}
function assertBarrier(db, path, environment = "production", optional) {
  assert.ok(db.data.has(path), "The original document ID must remain as an anti-replay barrier");
  assert.deepEqual(db.data.get(path), expectedBarrier(environment, optional), "Only the explicitly permitted minimal barrier fields may survive");
  assert.doesNotMatch(JSON.stringify(db.data.get(path)), /PRIVATE_|synthetic-deleting-owner|synthetic-other-owner/);
}
function assertOwnerQueries(db, collection) {
  for (const query of db.queries) {
    assert.equal(query.path, collection);
    assert.deepEqual(query.filters, [["uid", "==", owner]]);
    assert.equal(query.limit, 100);
  }
}

for (const collection of collections) {
  for (const environment of ["production", "staging"]) {
    test(`${collection}: ${environment} replaces raw token/order/account/child data with exactly the minimal barrier`, async () => {
      const db = new MemoryDb();
      const path = seed(db, collection, "owned-record", { environment });
      const marker = clone(db.data.get(`accountDeletions/${owner}`));
      await retire(db, owner, collection);
      assertBarrier(db, path, environment);
      assert.equal(db.commits.length, 1);
      assert.deepEqual(db.commits[0].options, {}, "Replacement must not merge old personal fields");
      assert.deepEqual(db.transactions[0].attempts[0].reads.sort(), [`accountDeletions/${owner}`, path].sort());
      assert.deepEqual(db.data.get(`accountDeletions/${owner}`), marker, "Retirement must not alter the account-deletion marker");
      assertOwnerQueries(db, collection);
    });
  }

  test(`${collection}: missing legacy environment defaults to production without keeping personal data`, async () => {
    const db = new MemoryDb();
    const path = seed(db, collection);
    delete db.data.get(path).environment;
    await retire(db, owner, collection);
    assertBarrier(db, path);
  });

  test(`${collection}: an absent deletion marker rejects before any write`, async () => {
    const db = new MemoryDb({ marker: false });
    const path = seed(db, collection);
    // Another account's marker is not sufficient authorization.
    db.data.set(`accountDeletions/${foreignOwner}`, { status: "completed" });
    const before = clone(db.data.get(path));
    await assert.rejects(retire(db, owner, collection), /ACCOUNT_DELETION_REQUIRED/);
    assert.deepEqual(db.data.get(path), before);
    assert.equal(db.commits.length, 0);
    assert.equal(db.transactions[0].attempts[0].writes.length, 0);
  });

  for (const mode of ["missing", "other UID", "already retired"]) {
    test(`${collection}: a stale query whose current record is ${mode} does not write`, async () => {
      const db = new MemoryDb();
      const path = seed(db, collection);
      let fresh;
      db.afterQuery = () => {
        if (mode === "missing") db.data.delete(path);
        else db.data.set(path, mode === "other UID" ? personalRecord({ uid: foreignOwner }) : expectedBarrier());
        fresh = clone(db.data.get(path));
      };
      await retire(db, owner, collection);
      assert.deepEqual(db.data.get(path), fresh);
      assert.equal(db.transactions.length, 1, "A nonempty stale query must still re-read transactionally");
      assert.equal(db.transactions[0].attempts[0].writes.length, 0);
      assert.equal(db.commits.length, 0);
    });
  }

  test(`${collection}: unknown nonempty environments reject without replacing the record`, async () => {
    for (const environment of ["development", "Production", "production ", "staging\n", "unknown", 42, {}, []]) {
      const db = new MemoryDb();
      const path = seed(db, collection, "owned-record", { environment });
      const before = clone(db.data.get(path));
      await assert.rejects(retire(db, owner, collection), /GOOGLE_PLAY_ENVIRONMENT_MISMATCH/);
      assert.deepEqual(db.data.get(path), before);
      assert.equal(db.commits.length, 0);
    }
  });

  test(`${collection}: explicitly invalid falsy environments must not be relabeled as production`, async () => {
    for (const environment of ["", null, false, 0]) {
      const db = new MemoryDb();
      const path = seed(db, collection, "owned-record", { environment });
      const before = clone(db.data.get(path));
      await assert.rejects(retire(db, owner, collection), /GOOGLE_PLAY_ENVIRONMENT_MISMATCH/, `Explicit invalid environment ${JSON.stringify(environment)} must fail closed`);
      assert.deepEqual(db.data.get(path), before);
      assert.equal(db.commits.length, 0);
    }
  });

  test(`${collection}: invalid token hashes are removed, including newline-suffixed values`, async () => {
    for (const invalidHash of [undefined, null, 123, {}, "", "a".repeat(63), "a".repeat(65), "A".repeat(64), "g".repeat(64), `${tokenHash}\n`, `${tokenHash}\r\n`]) {
      const db = new MemoryDb();
      const path = seed(db, collection, "owned-record", { tokenHash: invalidHash });
      await retire(db, owner, collection);
      assertBarrier(db, path, "production", { packageName, productId });
    }
  });

  test(`${collection}: non-string package/product fields are omitted rather than retaining nested personal data`, async () => {
    for (const value of [undefined, null, 123, { name: "PRIVATE_CHILD" }, ["PRIVATE_ACCOUNT"]]) {
      const db = new MemoryDb();
      const path = seed(db, collection, "owned-record", { packageName: value, productId: value });
      await retire(db, owner, collection);
      assertBarrier(db, path, "production", { tokenHash });
    }
  });

  for (const count of [205, 200]) {
    test(`${collection}: paginating ${count} owned records exhausts only the original UID`, async () => {
      const db = new MemoryDb();
      const foreign = seed(db, collection, "foreign", { uid: foreignOwner });
      const otherCollection = collections.find(value => value !== collection);
      const untouchedOtherCollection = seed(db, otherCollection, "owned-but-not-requested");
      const childPath = `${collection}/parent/children/private-child`;
      db.data.set(childPath, personalRecord());
      const existingRetired = `${collection}/already-retired`;
      db.data.set(existingRetired, expectedBarrier());
      const originalForeign = clone(db.data.get(foreign));
      const originalOtherCollection = clone(db.data.get(untouchedOtherCollection));
      const originalChild = clone(db.data.get(childPath));
      const paths = Array.from({ length: count }, (_, i) => seed(db, collection, `owned-${String(i).padStart(3, "0")}`, { environment: i % 2 ? "staging" : "production" }));
      await retire(db, owner, collection);
      paths.forEach((path, i) => assertBarrier(db, path, i % 2 ? "staging" : "production"));
      assert.deepEqual(db.queries.map(query => query.size), count === 205 ? [100, 100, 5] : [100, 100, 0]);
      assert.equal(db.transactions.length, count);
      assert.equal(db.commits.length, count);
      assert.equal(new Set(db.commits.map(write => write.path)).size, count);
      assert.equal([...db.data].filter(([key, value]) => key.startsWith(`${collection}/`) && !key.slice(collection.length + 1).includes("/") && value.uid === owner).length, 0);
      assert.deepEqual(db.data.get(foreign), originalForeign);
      assert.deepEqual(db.data.get(untouchedOtherCollection), originalOtherCollection);
      assert.deepEqual(db.data.get(childPath), originalChild);
      assert.deepEqual(db.data.get(existingRetired), expectedBarrier());
      assertOwnerQueries(db, collection);
    });
  }

  test(`${collection}: an empty owner query never touches another account or existing barrier`, async () => {
    const db = new MemoryDb({ marker: false });
    seed(db, collection, "foreign", { uid: foreignOwner });
    db.data.set(`${collection}/retired`, expectedBarrier());
    const before = clone([...db.data]);
    await retire(db, owner, collection);
    assert.deepEqual([...db.data], before);
    assert.equal(db.transactions.length, 0);
    assert.equal(db.commits.length, 0);
    assert.deepEqual(db.queries.map(query => query.size), [0]);
  });

  test(`${collection}: failed transaction commit leaves personal data intact until a safe retry`, async () => {
    const db = new MemoryDb();
    const path = seed(db, collection);
    const before = clone(db.data.get(path));
    db.beforeCommit = () => { throw new Error("SYNTHETIC_COMMIT_FAILURE"); };
    await assert.rejects(retire(db, owner, collection), /SYNTHETIC_COMMIT_FAILURE/);
    assert.deepEqual(db.data.get(path), before);
    assert.equal(db.commits.length, 0);
    db.beforeCommit = null;
    await retire(db, owner, collection);
    assertBarrier(db, path);
    assert.equal(db.commits.length, 1);
  });

  test(`${collection}: transaction callback retries re-read and commit only a minimal barrier`, async () => {
    const db = new MemoryDb();
    const path = seed(db, collection);
    db.beforeCommit = (_writes, attempt) => {
      if (attempt === 0) {
        db.data.set(path, personalRecord({ environment: "staging", childName: "PRIVATE_CHANGED_CHILD" }));
        return "retry";
      }
    };
    await retire(db, owner, collection);
    assertBarrier(db, path, "staging");
    assert.equal(db.transactions[0].attempts.length, 2);
    assert.equal(db.commits.length, 1);
    assert.equal(db.transactions[0].attempts[0].writes[0].data.environment, "production");
    assert.equal(db.transactions[0].attempts[1].writes[0].data.environment, "staging");
    for (const attempt of db.transactions[0].attempts) assert.deepEqual(attempt.reads.sort(), [`accountDeletions/${owner}`, path].sort());
  });

  test(`${collection}: transaction retry losing its deletion marker rejects and never commits`, async () => {
    const db = new MemoryDb();
    const path = seed(db, collection);
    const before = clone(db.data.get(path));
    db.beforeCommit = (_writes, attempt) => {
      if (attempt === 0) { db.data.delete(`accountDeletions/${owner}`); return "retry"; }
    };
    await assert.rejects(retire(db, owner, collection), /ACCOUNT_DELETION_REQUIRED/);
    assert.deepEqual(db.data.get(path), before);
    assert.equal(db.transactions[0].attempts.length, 2);
    assert.equal(db.transactions[0].attempts[1].writes.length, 0);
    assert.equal(db.commits.length, 0);
  });

  test(`${collection}: partial cleanup retry preserves already-minimal barriers and finishes remaining owned records`, async () => {
    const db = new MemoryDb();
    const paths = [seed(db, collection, "first"), seed(db, collection, "second"), seed(db, collection, "third")];
    const thirdBefore = clone(db.data.get(paths[2]));
    db.beforeCommit = writes => { if (writes.some(write => write.path === paths[1])) throw new Error("SYNTHETIC_PARTIAL_FAILURE"); };
    await assert.rejects(retire(db, owner, collection), /SYNTHETIC_PARTIAL_FAILURE/);
    assertBarrier(db, paths[0]);
    assert.equal(db.data.get(paths[1]).uid, owner);
    assert.deepEqual(db.data.get(paths[2]), thirdBefore);
    const firstBarrier = clone(db.data.get(paths[0]));
    db.beforeCommit = null;
    await retire(db, owner, collection);
    paths.forEach(path => assertBarrier(db, path));
    assert.deepEqual(db.data.get(paths[0]), firstBarrier);
    assert.equal(db.commits.filter(write => write.path === paths[0]).length, 1);
    const commitCount = db.commits.length;
    await retire(db, owner, collection);
    assert.equal(db.commits.length, commitCount, "Repeated cleanup must not rewrite retired barriers or their timestamp");
  });
}

test("invalid fraud collection rejects before any database operation", async () => {
  const forbiddenDb = new Proxy({}, { get: () => assert.fail("INVALID_COLLECTION_MUST_NOT_ACCESS_DB") });
  for (const collection of ["users", "googlePlayEntitlements", "googlePlayOrders/child", "googlePlayPurchaseTokens ", "", undefined, null, {}, ["googlePlayOrders"]]) {
    await assert.rejects(retire(forbiddenDb, owner, collection), /INVALID_FRAUD_COLLECTION/);
  }
});

function accountRouteSource() {
  const start = server.indexOf('app.delete("/api/account"');
  assert.ok(start >= 0, "Missing account deletion route");
  const end = server.indexOf("\n});", start);
  assert.ok(end > start, "Missing account route terminator");
  return server.slice(start, end + 4);
}
const route = accountRouteSource();
const position = (source, text) => {
  const index = source.indexOf(text);
  assert.ok(index >= 0, `Required source contract missing: ${text}`);
  return index;
};

test("account deletion source retains Auth/App Check and a durable deletion marker before both retirement calls", () => {
  assert.match(route, /^app\.delete\("\/api\/account",\s*corsMiddleware,\s*requireAppCheck,\s*requireAiAuth,/);
  assert.match(route, /if\s*\(!uid\)\s*return\s+res\.status\(401\)/);
  assert.match(route, /recent_auth_required/);
  const marker = position(route, 'if (deletionRef) await deletionRef.set({ uid, status: "in_progress"');
  const authDeletion = position(route, "deleteUser(uid)");
  for (const collection of collections) {
    const call = `await retireGooglePlayFraudRecords(db, uid, "${collection}");`;
    const retirement = position(route, call);
    assert.ok(marker < retirement && retirement < authDeletion, "Mark deletion before retiring barriers and deleting Auth");
    assert.equal(route.split(call).length - 1, 1, "Each fraud registry must be retired exactly once");
    assert.doesNotMatch(route, new RegExp(`deleteOwnedRecords\\(["']${collection}["']\\)`), "Private anti-replay registries must never be removed by generic personal cleanup");
  }
});

test("account deletion source removes the mandatory personal Google Play/RTDN collection inventory", () => {
  for (const collection of ["googlePlayEntitlements", "googlePlayProviderActions", "googlePlayReconciliation", "googlePlayRtdnRetries", "rtdnFailedEvents"]) {
    const cleanup = position(route, `await deleteOwnedRecords("${collection}");`);
    assert.ok(cleanup < position(route, "deleteUser(uid)"), `${collection} cleanup must precede Auth deletion`);
  }
});

function billingCollectionInventory(directory) {
  const inventory = new Set();
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const url = new URL(entry.name + (entry.isDirectory() ? "/" : ""), directory);
    if (entry.isDirectory()) {
      for (const collection of billingCollectionInventory(url)) inventory.add(collection);
    } else if (/\.(?:js|mjs)$/.test(entry.name)) {
      const source = fs.readFileSync(url, "utf8");
      for (const match of source.matchAll(/\.collection\(\s*["'](googlePlay[A-Za-z0-9]+|rtdnFailedEvents)["']\s*\)/g)) inventory.add(match[1]);
    }
  }
  return inventory;
}
test("account deletion source covers additional literal Google Play collections discovered in services", () => {
  const inventory = billingCollectionInventory(new URL("services/", root));
  assert.ok(inventory.has("googlePlayPurchaseTokens") && inventory.has("googlePlayOrders"), "Discover actual billing registries, not an empty inventory");
  for (const collection of inventory) {
    if (collection === "googlePlayVoidedCursors") {
      // This is the sole classified global collection: its document ID is
      // environment/package-only and its producer cannot carry account fields.
      // Guard the classification rather than requiring meaningless UID cleanup.
      const maintenanceModule = fs.readFileSync(new URL("services/commercial-billing-maintenance.js", root), "utf8");
      const maintenance = maintenanceModule.slice(0, maintenanceModule.indexOf("/** Re-read only known active private order receipts"));
      assert.ok(maintenance.length > 0 && maintenanceModule.indexOf("/** Re-read only known active private order receipts") > 0, "Inspect the entire cursor producer, not an empty/exempt privacy scope");
      assert.match(maintenance, /const idFor = \(environment, packageName\) =>[^\n]*JSON\.stringify\(\[environment, packageName\]\)/);
      assert.match(maintenance, /db\.collection\('googlePlayVoidedCursors'\)\.doc\(idFor\(environment, packageName\)\)/);
      assert.doesNotMatch(maintenance, /\b(?:uid|userId|accountId|childId|purchaseToken|orderId|email|classified|payload)\b/, "Global cursor classification must fail if its producer gains personal fields");
      assert.match(maintenance, /tx\.set\(ref, \{ environment, packageName, startTimeMillis, endTimeMillis, cursor,\s*leaseId, leaseUntil: now \+ 90000, state: 'in_flight', updatedAt: now \}/);
      assert.doesNotMatch(route, /deleteOwnedRecords\(["']googlePlayVoidedCursors["']\)/, "Account cleanup must not target the global environment/package cursor");
      continue;
    }
    const method = collections.includes(collection) ? "retireGooglePlayFraudRecords(db, uid, " : "deleteOwnedRecords(";
    assert.ok(route.includes(`await ${method}"${collection}");`) || route.includes(`await ${method}'${collection}');`), `Account deletion must cover newly discovered billing collection ${collection}; classify any genuinely global collection explicitly rather than silently exempting it`);
  }
});

test("account deletion source uses bounded owner-scoped cleanup for other personal collections and recursive child removal", () => {
  const start = position(route, "const deleteOwnedRecords = async (collectionName) => {");
  const end = route.indexOf("\n      };", start);
  assert.ok(end > start);
  const cleanup = route.slice(start, end);
  assert.match(cleanup, /\.where\("uid",\s*"==",\s*uid\)/);
  assert.match(cleanup, /\.limit\(500\)/);
  assert.match(cleanup, /recordBatch\.delete\(d\.ref\)/);
  assert.match(cleanup, /await recordBatch\.commit\(\)/);
  assert.match(cleanup, /while\s*\(records\.size\s*===\s*500\)/);
  for (const collection of ["storyIdempotency", "creditRefunds", "financialLedger", "storyTerminalFailures", "storyCreditIntents"]) position(route, `await deleteOwnedRecords("${collection}");`);
  position(route, "await deleteOwnedRecords(JOBS_COLLECTION);");
  assert.ok(position(route, 'await db.recursiveDelete(db.collection("users").doc(uid), writer)') < position(route, "deleteUser(uid)"));
  assert.match(route, /finally\s*\{\s*await writer\.close\(\);\s*\}/);
});

test("account deletion source reports cleanup failure as retry-required before completing the account marker", () => {
  assert.ok(position(route, "deleteUser(uid)") < position(route, 'status: "completed"'));
  assert.match(route, /catch\s*\(err\)\s*\{[\s\S]*status:\s*"retry_required",\s*phase:\s*"data_or_auth"/);
  assert.match(route, /return res\.status\(503\)\.json\(\{ error: "Account deletion failed\. Please try again\.", code: "deletion_retry_required" \}\)/);
});

test("hosted literal asset allowlist serves commercial legal catalog and rebuilt app CSS", () => {
  // Inspect only the actual allowlist loop, not incidental strings/comments.
  const match = server.match(/for\s*\(const asset of\s*(\[[\s\S]*?\])\)\s*\{\s*publicPolicyFiles\["\/"\s*\+\s*asset\]\s*=\s*asset;\s*\}/);
  assert.ok(match, "Public policy assets must come from a literal allowlist");
  const literals = JSON.parse(match[1]);
  assert.ok(Array.isArray(literals) && literals.every(value => typeof value === "string"));
  for (const asset of ["modules/commercial-legal-catalog.js", "styles/app-rebuild.css"]) {
    assert.equal(literals.filter(value => value === asset).length, 1, `${asset} must be explicitly and uniquely allowlisted`);
  }
  assert.match(server, /for\s*\(const \[route, asset\] of Object\.entries\(publicPolicyFiles\)\)\s*\{[\s\S]*?app\.get\(route,[\s\S]*?res\.sendFile\(path\.join\(PUBLIC_DIR, asset\)\)/);
});
