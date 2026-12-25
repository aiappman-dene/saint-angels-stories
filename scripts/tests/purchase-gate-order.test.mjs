import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../../public/app.js', import.meta.url), 'utf8');
const handlerStart = source.indexOf('async function handleSubscribe(');
const handlerEnd = source.indexOf('\n}\n\nfunction getGuestCheckoutSessionFromUrl', handlerStart);
assert(handlerStart >= 0 && handlerEnd > handlerStart, 'handleSubscribe source was not found');
const handler = source.slice(handlerStart, handlerEnd);

const gate = handler.indexOf('window.requireParentalGate');
const nativePurchase = handler.indexOf('billing.purchase(');
const webCheckout = handler.indexOf('fetch(`${API_BASE}/api/checkout`');
assert(gate >= 0, 'purchase handler must invoke the adult verification gate');
assert(nativePurchase >= 0, 'native Google Play purchase call must remain covered');
assert(webCheckout >= 0, 'web checkout call must remain covered');
assert(gate < nativePurchase, 'adult verification must run before native Google Play purchase');
assert(gate < webCheckout, 'adult verification must run before web checkout');
assert.match(handler, /requireParentalGate\("make a purchase"\)/, 'purchase action must use the purchase gate label');
assert.match(handler, /type = "subscription"/, 'subscription path must remain the default purchase path');
assert.match(handler, /type === "oneoff"|type !== "oneoff"/, 'one-off path must remain represented in the shared purchase handler');
assert.match(handler, /type === "pack"/, 'starter/top-up path must remain represented in the shared purchase handler');

console.log('PASS adult verification precedes native and web purchase flows');
