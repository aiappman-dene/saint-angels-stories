// Pure boundary checks only. No network, cloud SDK, token parsing, logging or
// configuration side effects. OIDC signatures MUST be verified first using the
// existing google-auth-library OAuth2Client.verifyIdToken implementation.
const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CHILD_ID = /^[A-Za-z0-9_-]{1,80}$/;
const own = (value, key) => Object.hasOwn(value, key);

export class SecurityContractError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.name = 'SecurityContractError';
    this.code = code;
    this.status = status;
  }
}
const fail = (code, status) => { throw new SecurityContractError(code, status); };
const plain = value => value !== null && typeof value === 'object'
  && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));

export function assertSafeJson(value, options = {}) {
  const limits = { maxBytes: 10 * 1024, maxDepth: 12, maxNodes: 2048,
    maxArrayItems: 160, maxObjectKeys: 100, maxStringLength: 10000, ...options };
  for (const limit of Object.values(limits)) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1024 * 1024) fail('INVALID_VALIDATION_LIMIT');
  }
  if (!plain(value)) fail('INVALID_REQUEST_OBJECT');
  const seen = new WeakSet();
  let nodes = 0;
  const visit = (item, depth) => {
    if (++nodes > limits.maxNodes || depth > limits.maxDepth) fail('REQUEST_COMPLEXITY_EXCEEDED');
    if (item === null || typeof item === 'boolean') return;
    if (typeof item === 'string') {
      if (item.length > limits.maxStringLength) fail('REQUEST_STRING_TOO_LONG');
      return;
    }
    if (typeof item === 'number') {
      if (!Number.isFinite(item)) fail('INVALID_JSON_NUMBER');
      return;
    }
    if (typeof item !== 'object') fail('INVALID_JSON_VALUE');
    if (seen.has(item)) fail('CYCLIC_REQUEST');
    seen.add(item);
    const array = Array.isArray(item);
    if (!array && !plain(item)) fail('INVALID_REQUEST_OBJECT');
    if (array && item.length > limits.maxArrayItems) fail('REQUEST_ARRAY_TOO_LONG');
    const descriptors = Object.getOwnPropertyDescriptors(item);
    const keys = Reflect.ownKeys(descriptors);
    if (!array && keys.length > limits.maxObjectKeys) fail('REQUEST_OBJECT_TOO_LARGE');
    for (const key of keys) {
      if (array && key === 'length') continue;
      if (typeof key !== 'string' || FORBIDDEN_KEYS.has(key) || key.length > 128) fail('UNSAFE_REQUEST_KEY');
      const descriptor = descriptors[key];
      if (!own(descriptor, 'value') || !descriptor.enumerable) fail('INVALID_JSON_PROPERTY');
      if (array && !/^(0|[1-9][0-9]*)$/.test(key)) fail('INVALID_JSON_PROPERTY');
      visit(descriptor.value, depth + 1);
    }
    // Sparse arrays serialize missing elements to null; reject that ambiguity.
    if (array && keys.length !== item.length + 1) fail('INVALID_JSON_PROPERTY');
    seen.delete(item);
  };
  visit(value, 0);
  if (Buffer.byteLength(JSON.stringify(value), 'utf8') > limits.maxBytes) fail('REQUEST_BYTES_EXCEEDED');
  return value;
}

export function assertUid(value) {
  if (typeof value !== 'string' || value.length < 1 || value.length > 128
    || value.trim() !== value || /[\/\\%?#\u0000-\u0020\u007f]/u.test(value)
    || value === '.' || value === '..' || /^__.*__$/.test(value)
    || FORBIDDEN_KEYS.has(value)) fail('INVALID_UID', 401);
  return value;
}

export function assertDocumentId(value, kind = 'child') {
  if (typeof value !== 'string' || !(kind === 'job' ? UUID.test(value) : CHILD_ID.test(value))
    || FORBIDDEN_KEYS.has(value) || /^__.*__$/.test(value)) fail(kind === 'job' ? 'INVALID_JOB_ID' : 'INVALID_CHILD_ID');
  return value; // Never strip, trim or truncate: different IDs must not alias.
}

export function assertUidBinding(input, authenticatedUid) {
  const uid = assertUid(authenticatedUid);
  if (!plain(input)) fail('INVALID_REQUEST_OBJECT');
  for (const key of ['uid', 'userId', 'ownerUid']) {
    if (own(input, key) && input[key] !== uid) fail('UID_BINDING_MISMATCH', 403);
  }
  return uid;
}

export function assertOwnedChild(profile, childId) {
  assertDocumentId(childId);
  if (!plain(profile) || !Array.isArray(profile.children)
    || !profile.children.some(child => plain(child) && child.id === childId)) fail('CHILD_NOT_OWNED', 403);
  return childId;
}

function stringList(value, maxItems, maxChars) {
  if (!Array.isArray(value) || value.length > maxItems
    || value.some(item => typeof item !== 'string' || item.length > maxChars)) fail('INVALID_REQUEST_FIELD');
}
function optionalBoolFields(value, keys) {
  if (!plain(value) || Object.keys(value).some(key => !keys.includes(key))
    || Object.values(value).some(item => typeof item !== 'boolean')) fail('INVALID_REQUEST_FIELD');
}

export function validateGenerationBoundary(input, authenticatedUid) {
  assertSafeJson(input);
  const uid = assertUidBinding(input, authenticatedUid);
  const childId = own(input, 'childId') ? assertDocumentId(input.childId) : null;
  if (input.everlastingStory === true && !childId) fail('CHILD_ID_REQUIRED');
  if (own(input, 'idempotencyKey') && (typeof input.idempotencyKey !== 'string'
    || !/^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$/.test(input.idempotencyKey))) fail('INVALID_IDEMPOTENCY_KEY');
  for (const [key, count, chars] of [
    ['dreamKeywords', 24, 80], ['globalInspiration', 10, 100], ['sharedThemeKeywords', 10, 80],
    ['recentRealms', 24, 180], ['usedSeedIds', 160, 120],
  ]) if (own(input, key)) stringList(input[key], count, chars);
  for (const key of ['everlastingStory', 'sharedThemeConsent', 'dyslexiaFriendly', 'neurodivergentFriendly',
    'dyslexiaMode', 'neurodivergentMode', 'includeClassicTales']) {
    if (own(input, key) && typeof input[key] !== 'boolean') fail('INVALID_REQUEST_FIELD');
  }
  if (own(input, 'accessibilityPreferences')) optionalBoolFields(input.accessibilityPreferences,
    ['dyslexia', 'neuro', 'neurodivergent', 'dyslexiaMode', 'neurodivergentMode']);
  if (own(input, 'safetyPreferences')) {
    const safety = input.safetyPreferences;
    if (!plain(safety) || Object.keys(safety).some(key => !['avoidTopics', 'gentleOnly'].includes(key))) fail('INVALID_REQUEST_FIELD');
    if (own(safety, 'gentleOnly') && typeof safety.gentleOnly !== 'boolean') fail('INVALID_REQUEST_FIELD');
    if (own(safety, 'avoidTopics')) stringList(safety.avoidTopics, 12, 100);
  }
  if (own(input, 'familyMagic') && input.familyMagic !== null) {
    const family = input.familyMagic;
    if (!plain(family) || Object.keys(family).some(key => !['enabled', 'familyMembers', 'childParticipants', 'comfortItems', 'favoriteCozyFeeling', 'favoriteMagicalPlace'].includes(key))) fail('INVALID_REQUEST_FIELD');
    if (own(family, 'enabled') && typeof family.enabled !== 'boolean') fail('INVALID_REQUEST_FIELD');
    if (own(family, 'familyMembers')) {
      if (!Array.isArray(family.familyMembers) || family.familyMembers.length > 8) fail('INVALID_REQUEST_FIELD');
      for (const member of family.familyMembers) {
        if (!plain(member) || Object.keys(member).some(key => !['kind', 'relationship', 'name', 'id', 'childId', 'childName'].includes(key))) fail('INVALID_REQUEST_FIELD');
        if (Object.values(member).some(value => typeof value !== 'string' || value.length > 100)) fail('INVALID_REQUEST_FIELD');
      }
    }
    if (own(family, 'childParticipants')) stringList(family.childParticipants, 4, 100);
    if (own(family, 'comfortItems')) stringList(family.comfortItems, 4, 100);
    for (const key of ['favoriteCozyFeeling', 'favoriteMagicalPlace']) {
      if (own(family, key) && (typeof family[key] !== 'string' || family[key].length > 100)) fail('INVALID_REQUEST_FIELD');
    }
  }
  // This supplements, not replaces, express-validator and everlasting checks.
  return Object.freeze({ uid, childId });
}

export function validateThreadControlRequest(input, authenticatedUid, childId) {
  assertSafeJson(input, { maxBytes: 2048, maxDepth: 2, maxNodes: 8 });
  const uid = assertUid(authenticatedUid);
  assertDocumentId(childId);
  if (Object.keys(input).length !== 1 || !own(input, 'action')
    || !['pause', 'resume', 'reset', 'delete'].includes(input.action)) fail('INVALID_THREAD_CONTROL');
  return Object.freeze({ uid, childId, action: input.action });
}

export function internalOidcRequirements(req, { audience, serviceAccount } = {}) {
  if (typeof audience !== 'string' || typeof serviceAccount !== 'string'
    || !/^[a-z0-9][a-z0-9._-]*@[a-z0-9][a-z0-9.-]*\.iam\.gserviceaccount\.com$/.test(serviceAccount)) fail('INTERNAL_OIDC_CONFIG_INVALID', 503);
  let url;
  try { url = new URL(audience); } catch { fail('INTERNAL_OIDC_CONFIG_INVALID', 503); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash
    || audience.trim() !== audience) fail('INTERNAL_OIDC_CONFIG_INVALID', 503);
  if (!req || req.method !== 'POST') fail('INTERNAL_OIDC_REQUEST_INVALID', 401);
  const headers = req.headers || {};
  const authorization = headers.authorization;
  // Reject ambiguous duplicate headers even if an HTTP framework would select
  // one of them. Never trust Cloud Tasks metadata headers as authentication.
  if (Array.isArray(req.rawHeaders)) {
    let count = 0;
    for (let index = 0; index < req.rawHeaders.length; index += 2) {
      if (String(req.rawHeaders[index]).toLowerCase() === 'authorization') count++;
    }
    if (count > 1) fail('INTERNAL_OIDC_REQUEST_INVALID', 401);
  }
  if (typeof authorization !== 'string' || authorization.length > 8192
    || !/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/i.test(authorization)) fail('INTERNAL_OIDC_TOKEN_INVALID', 401);
  return Object.freeze({ idToken: authorization.slice(7), audience, serviceAccount });
}

export function assertVerifiedInternalClaims(payload, requirements, nowSeconds = Math.floor(Date.now() / 1000)) {
  // Call ONLY on ticket.getPayload() returned by verifyIdToken; this function
  // deliberately does not decode JWTs or perform signature verification.
  if (!plain(payload) || !Number.isSafeInteger(nowSeconds) || !requirements
    || typeof requirements.audience !== 'string' || typeof requirements.serviceAccount !== 'string') fail('INTERNAL_OIDC_CLAIMS_INVALID', 401);
  if (!['https://accounts.google.com', 'accounts.google.com'].includes(payload.iss)
    || payload.aud !== requirements.audience || payload.email_verified !== true
    || payload.email !== requirements.serviceAccount || typeof payload.sub !== 'string'
    || !/^[0-9]{1,128}$/.test(payload.sub)
    || !Number.isSafeInteger(payload.exp) || payload.exp <= nowSeconds
    || !Number.isSafeInteger(payload.iat) || payload.iat > nowSeconds + 60
    || payload.iat < 0 || payload.iat >= payload.exp
    || (own(payload, 'nbf') && (!Number.isSafeInteger(payload.nbf) || payload.nbf > nowSeconds))) fail('INTERNAL_OIDC_CLAIMS_INVALID', 401);
  return payload;
}

const ALERT_EVENTS = new Set(['security.request_rejected', 'security.oidc_rejected', 'security.owner_mismatch', 'security.thread_control_rejected']);
const ALERT_CODES = new Set(['UNSAFE_REQUEST_KEY', 'REQUEST_COMPLEXITY_EXCEEDED', 'REQUEST_BYTES_EXCEEDED', 'INVALID_REQUEST_OBJECT',
  'INVALID_CHILD_ID', 'INVALID_JOB_ID', 'INVALID_UID', 'UID_BINDING_MISMATCH', 'CHILD_NOT_OWNED', 'INVALID_REQUEST_FIELD',
  'INVALID_THREAD_CONTROL', 'INTERNAL_OIDC_CONFIG_INVALID', 'INTERNAL_OIDC_REQUEST_INVALID', 'INTERNAL_OIDC_TOKEN_INVALID',
  'INTERNAL_OIDC_CLAIMS_INVALID', 'ACCOUNT_DELETING', 'GENERATION_CONFLICT']);
const ALERT_ROUTES = new Set(['generate', 'story-worker', 'rtdn', 'thread-control', 'job-poll', 'account']);

export function securityAlertRecord(event, fields = {}, timestamp = new Date().toISOString()) {
  const record = { event: ALERT_EVENTS.has(event) ? event : 'security.request_rejected', severity: 'WARNING' };
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(timestamp)) record.timestamp = timestamp;
  // Fixed enums, never arbitrary error messages, UIDs, child IDs, request text,
  // provider errors, token fragments, raw URL/query, or caller-supplied objects.
  if (plain(fields)) {
    if (ALERT_CODES.has(fields.code)) record.code = fields.code;
    if (ALERT_ROUTES.has(fields.route)) record.route = fields.route;
    if (Number.isInteger(fields.status) && fields.status >= 400 && fields.status <= 599) record.status = fields.status;
    if (fields.code === 'INTERNAL_OIDC_CONFIG_INVALID') record.severity = 'ERROR';
  }
  return Object.freeze(record);
}
