import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { COMMERCIAL_LEGAL_CATALOG } from '../../public/modules/commercial-legal-catalog.js';
const source = fs.readFileSync(new URL('../../server.js', import.meta.url), 'utf8');
const index = fs.readFileSync(new URL('../../public/index.html', import.meta.url), 'utf8');
const decode = text => text.replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>');

test('embedded legal plain-text fallbacks match the reviewed English commercial catalogue', () => {
  let checked = 0;
  for (const match of index.matchAll(/<([a-zA-Z][a-zA-Z0-9]*)\b[^<>]*\bdata-i18n="([^"]+)"[^<>]*>([^<]*)<\/\1>/g)) {
    if (!Object.hasOwn(COMMERCIAL_LEGAL_CATALOG['en-GB'], match[2])) continue;
    assert.equal(decode(match[3]), COMMERCIAL_LEGAL_CATALOG['en-GB'][match[2]], match[2]); checked++;
  }
  assert.ok(checked >= 21);
});
test('the private OIDC maintenance route binds the real bounded reconciler and both disabled flags', () => {
  assert.match(source, /import \{ recoverCommercialVoidedPurchases \} from "\.\/services\/commercial-billing-maintenance\.js"/);
  const start = source.indexOf('app.post("/internal/recovery/run"');
  const route = source.slice(start, source.indexOf('app.post("/internal/recovery/replay"', start));
  assert.ok(route.indexOf('verifyInternalOidcRequest') < route.indexOf('getFirestoreDb'));
  assert.match(route, /voidedRecovery: options => recoverCommercialVoidedPurchases\(\{ \.\.\.options, playApi: googlePlayApi,/);
  assert.match(route, /enabled: process\.env\.GOOGLE_PLAY_BILLING_ENABLED === "true",\s+rtdnEnabled: process\.env\.GOOGLE_PLAY_RTDN_ENABLED === "true" \}\)/);
  assert.match(route, /SERVICE_ROLE !== "worker"/);
});
