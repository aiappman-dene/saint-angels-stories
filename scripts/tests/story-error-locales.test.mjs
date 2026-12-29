import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const source = fs.readFileSync(new URL('../../public/modules/runtime-catalog.js', import.meta.url), 'utf8');
const context = vm.createContext({});
vm.runInContext(source.replace('export const RUNTIME_CATALOG', 'const RUNTIME_CATALOG') + '\nglobalThis.catalog = RUNTIME_CATALOG;', context);
const catalog = context.catalog;
const keys = ['story_offline_generate', 'story_sign_in_retry', 'story_integrity_retry', 'story_request_retry', 'story_retry_action', 'story_dismiss_action'];
const locales = ['en-GB', 'en-US', 'es', 'fr', 'pt', 'de', 'it', 'ja', 'zh-CN', 'ar', 'hi', 'ur'];

test('phone-generation errors and Retry/Dismiss are present in all 12 existing locales', () => {
  assert.deepEqual(Object.keys(catalog).sort(), [...locales].sort());
  for (const locale of locales) {
    for (const key of keys) {
      assert.equal(typeof catalog[locale][key], 'string', `${locale}: ${key}`);
      assert.ok(catalog[locale][key].trim(), `${locale}: ${key}`);
      assert.ok(!/[<>]|STORY_APP_CHECK|Authorization|Bearer\s/.test(catalog[locale][key]), `${locale}: no markup, headers or internal errors`);
    }
  }
});

test('offline notice matches the requested English wording and no non-English locale falls back to English', () => {
  for (const locale of ['en-GB', 'en-US']) {
    assert.equal(catalog[locale].story_offline_generate, 'Offline — connect to internet to generate new stories');
  }
  for (const locale of locales.filter(code => !code.startsWith('en-'))) {
    for (const key of keys) assert.notEqual(catalog[locale][key], catalog['en-GB'][key], `${locale}: ${key}`);
  }
});

test('integrity prompts suggest the available verified build, not an unpublished Play listing or a security bypass', () => {
  const value = catalog['en-GB'].story_integrity_retry;
  assert.match(value, /Reopen the app and retry/);
  assert.match(value, /latest verified build or contact support/);
  assert.doesNotMatch(value, /Google Play|disable|bypass|debug token/i);
});
