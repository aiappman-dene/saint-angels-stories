#!/usr/bin/env node
/**
 * Focused locale regression checks for the shipped public assets.
 * Run from any directory: node scripts/test-locales.mjs [public-directory]
 * No browser, Firebase, network, third-party parser, or build is required.
 * The mobile Chromium test independently checks layout and complete app boot.
 *
 * History: ca65560 filled runtime keys using unrelated translated aliases;
 * b96501e localized the hero/library but missed the home cards and Go button.
 * This test executes the real render functions, not copies of their UI logic.
 */
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = resolve(process.argv[2] || resolve(repo, 'public'));
const LOCALES = ['en-GB', 'en-US', 'es', 'fr', 'pt', 'de', 'it', 'ja', 'zh-CN', 'ar', 'hi', 'ur'];
const read = name => readFileSync(resolve(publicDir, name), 'utf8');
const failures = [];
let passed = 0;
function check(name, fn) {
  try { fn(); passed++; console.log(`PASS ${name}`); }
  catch (error) { failures.push({ name, message: error.message }); console.error(`FAIL ${name}\n${error.message}`); }
}
const placeholders = value => [...String(value).matchAll(/\{\{([^{}]+)\}\}/g)].map(match => match[1]).sort();
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const normalized = text => String(text).replace(/\s+/g, ' ').trim();

// Intentionally not a top-level static import: the generator can prepare this
// test before runtime-catalog.js exists. Running with a missing file must fail,
// never substitute an empty/English catalog or skip completeness assertions.
if (!existsSync(resolve(publicDir, 'modules/runtime-catalog.js'))) {
  console.error('FAIL required catalog: public/modules/runtime-catalog.js is missing. Finish catalog generation and rerun; no checks were skipped as a success.');
  process.exit(1);
}

// Tiny DOM for the selectors used by applyUILanguage/app/static-localization.
// Handles nested regions and DocumentFragments, without assuming each message
// occupies an entire line. It is not a substitute for the mobile browser test.
const entities = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: '\u00a0', hellip: '…', mdash: '—', ndash: '–', pound: '£', bull: '•', middot: '·', rarr: '→', larr: '←', rsaquo: '›', thinsp: '\u2009' };
function decode(text) {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (token, code) => {
    if (code[0] === '#') return String.fromCodePoint(code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10));
    return entities[code] ?? token;
  });
}
const dataAttribute = key => `data-${String(key).replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`;
class Node {
  constructor(type, tag = '', text = '') {
    this.nodeType = type; this.tagName = tag.toUpperCase(); this.childNodes = []; this.parentNode = null;
    this._text = text; this.attributes = new Map(); this.style = {}; this.listeners = new Map();
    this.dataset = new Proxy({}, {
      get: (_, key) => this.getAttribute(dataAttribute(key)) ?? undefined,
      set: (_, key, value) => { this.setAttribute(dataAttribute(key), value); return true; },
      deleteProperty: (_, key) => { this.removeAttribute(dataAttribute(key)); return true; },
    });
    this.classList = {
      contains: name => this.className.split(/\s+/).includes(name),
      add: (...names) => { this.className = [...new Set([...this.className.split(/\s+/).filter(Boolean), ...names])].join(' '); },
      remove: (...names) => { this.className = this.className.split(/\s+/).filter(name => !names.includes(name)).join(' '); },
      toggle: (name, force) => { const on = force ?? !this.classList.contains(name); on ? this.classList.add(name) : this.classList.remove(name); return on; },
    };
  }
  get children() { return this.childNodes.filter(node => node.nodeType === 1); }
  get textContent() { return this.nodeType === 3 ? this._text : this.childNodes.map(node => node.textContent).join(''); }
  set textContent(value) { if (this.nodeType === 3) this._text = String(value); else this.replaceChildren(new Node(3, '', String(value))); }
  get id() { return this.getAttribute('id') || ''; }
  set id(value) { this.setAttribute('id', value); }
  get className() { return this.getAttribute('class') || ''; }
  set className(value) { this.setAttribute('class', value); }
  get placeholder() { return this.getAttribute('placeholder') || ''; }
  set placeholder(value) { this.setAttribute('placeholder', value); }
  get title() { return this.getAttribute('title') || ''; }
  set title(value) { this.setAttribute('title', value); }
  get isConnected() { let node = this; while (node.parentNode) node = node.parentNode; return node.nodeType === 9; }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  removeAttribute(name) { this.attributes.delete(name); }
  appendChild(node) {
    if (node.nodeType === 11) { for (const child of [...node.childNodes]) this.appendChild(child); return node; }
    if (node.parentNode) node.parentNode.childNodes.splice(node.parentNode.childNodes.indexOf(node), 1);
    node.parentNode = this; this.childNodes.push(node); return node;
  }
  append(...nodes) { nodes.forEach(node => this.appendChild(typeof node === 'string' ? new Node(3, '', node) : node)); }
  replaceChildren(...nodes) { this.childNodes.forEach(node => { node.parentNode = null; }); this.childNodes = []; this.append(...nodes); }
  set innerHTML(value) { this.replaceChildren(parseHTML(String(value))); }
  addEventListener(name, callback) { this.listeners.set(name, [...(this.listeners.get(name) || []), callback]); }
  dispatchEvent(event) { for (const callback of this.listeners.get(event.type) || []) callback(event); return true; }
  matches(selector) { return selector.split(',').some(part => matchesSelector(this, part.trim())); }
  querySelectorAll(selector) {
    const results = [];
    const visit = node => { for (const child of node.childNodes) { if (child.nodeType === 1 && child.matches(selector)) results.push(child); visit(child); } };
    visit(this); return results;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  getElementById(id) { return this.querySelectorAll('[id]').find(node => node.id === id) || null; }
  createElement(tag) { return new Node(1, tag); }
  createTextNode(text) { return new Node(3, '', String(text)); }
  createDocumentFragment() { return new Node(11); }
}
function matchesSimple(node, selector) {
  if (node.nodeType !== 1) return false;
  const tag = selector.match(/^[\w-]+/);
  if (tag && node.tagName.toLowerCase() !== tag[0].toLowerCase()) return false;
  for (const match of selector.matchAll(/#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:\s*=\s*["']?([^\]"']*)["']?)?\]/g)) {
    if (match[1] && node.id !== match[1]) return false;
    if (match[2] && !node.classList.contains(match[2])) return false;
    if (match[3] && (node.getAttribute(match[3]) === null || (match[4] !== undefined && node.getAttribute(match[3]) !== match[4]))) return false;
  }
  return true;
}
function matchesSelector(node, selector) {
  const parts = selector.split(/\s+(?![^[]*\])/).filter(Boolean);
  if (!matchesSimple(node, parts.pop() || '*')) return false;
  for (let index = parts.length - 1; index >= 0; index--) {
    node = node.parentNode;
    while (node && !matchesSimple(node, parts[index])) node = node.parentNode;
    if (!node) return false;
  }
  return true;
}
function parseHTML(html) {
  const fragment = new Node(11), stack = [fragment];
  const voidTags = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
  // Raw script/style content is not visible UI and must not become bindings.
  html = html.replace(/(<(?:script|style)\b[^>]*>)[\s\S]*?(<\/(?:script|style)>)/gi, '$1$2');
  for (const match of html.matchAll(/<!--[\s\S]*?-->|<![^>]*>|<(?:[^>"']|"[^"]*"|'[^']*')*>|[^<]+/g)) {
    const token = match[0];
    if (token.startsWith('<!')) continue;
    if (token.startsWith('</')) {
      const tag = token.match(/^<\/\s*([\w-]+)/)?.[1].toUpperCase();
      for (let index = stack.length - 1; index > 0; index--) if (stack[index].tagName === tag) { stack.length = index; break; }
    } else if (token.startsWith('<')) {
      const opening = token.match(/^<\s*([\w-]+)([\s\S]*?)\/?\s*>$/);
      if (!opening) continue;
      const node = new Node(1, opening[1]);
      for (const attribute of opening[2].matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
        // HTML keeps the first duplicate attribute, as does Chromium.
        if (!node.attributes.has(attribute[1])) node.setAttribute(attribute[1], decode(attribute[2] ?? attribute[3] ?? attribute[4] ?? ''));
      }
      stack.at(-1).appendChild(node);
      if (!voidTags.has(opening[1].toLowerCase()) && !token.endsWith('/>')) stack.push(node);
    } else stack.at(-1).appendChild(new Node(3, '', decode(token)));
  }
  return fragment;
}
function createDocument(html) {
  const document = new Node(9); document.appendChild(parseHTML(html));
  document.documentElement = document.querySelector('html') || document.createElement('html');
  document.body = document.querySelector('body') || document.documentElement;
  return document;
}

const indexHTML = read('index.html');
const document = createDocument(indexHTML);
const window = new Node(0);
const storage = new Map();
Object.assign(globalThis, {
  document, window, location: new URL('https://locale.test/index.html?lang=en-GB'),
  localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)), removeItem: key => storage.delete(key) },
  CustomEvent: class { constructor(type, options = {}) { this.type = type; this.detail = options.detail; } },
});
const importPublic = name => import(pathToFileURL(resolve(publicDir, name)).href);
const i18n = await importPublic('modules/i18n.js');
const { UI_STRINGS, SUPPORTED_LANGUAGES, t, getCurrentLanguage, setCurrentLanguage, applyUILanguage, getLanguageLabel } = i18n;
const { RUNTIME_CATALOG } = await importPublic('modules/runtime-catalog.js');
const { COMMERCIAL_LEGAL_CATALOG } = await importPublic('modules/commercial-legal-catalog.js');
const { SETTINGS_EXTRA_STRINGS, UI_LANGUAGE_NAMES } = await importPublic('modules/settings-i18n.js');
const staticI18n = await importPublic('static-localization.js');
const facade = (await importPublic('i18n.js')).i18n;
const source = read('modules/i18n.js');

// Inspect the real literal base/settings layers before runtime materialization.
// Evaluate only their declarations, not a fixture translation table.
function extractDeclaration(code, name) {
  const start = code.search(new RegExp(`(?:export\\s+)?(?:const|let)\\s+${name}\\s*=`));
  assert(start >= 0, `Missing source declaration ${name}`);
  const next = code.indexOf('\n};', start);
  const arrayEnd = code.indexOf('\n];', start);
  const end = next < 0 ? arrayEnd : arrayEnd >= 0 ? Math.min(next, arrayEnd) : next;
  assert(end >= 0, `Unterminated source declaration ${name}`);
  return code.slice(start, end + 3).replace(/^export\s+/, '');
}
const base = vm.runInNewContext(`${extractDeclaration(source, 'UI_STRINGS')}\nUI_STRINGS;`);
const settings = vm.runInNewContext(`${extractDeclaration(source, 'SETTINGS_STRINGS')}\nSETTINGS_STRINGS;`);
settings['en-US'] = { ...settings['en-GB'] };
// Use the production UK-to-US materialization statement, including its actual
// spelling transform. A hand-maintained copy of that transform would drift.
const usAssignment = source.indexOf('UI_STRINGS["en-US"] =', source.indexOf('const SETTINGS_STRINGS'));
assert(usAssignment >= 0, 'Missing actual US catalog materialization');
const usStart = source.lastIndexOf('const usSpellings', usAssignment);
const usEnd = source.indexOf('SUPPORTED_LANGUAGES.forEach', usAssignment);
assert(usEnd > usAssignment, 'Cannot isolate actual US materialization statement');
vm.runInNewContext(source.slice(usStart >= 0 ? usStart : usAssignment, usEnd), { UI_STRINGS: base });

check('12 supported locales and independent UK/US materialized catalogs', () => {
  assert.deepEqual([...SUPPORTED_LANGUAGES], LOCALES);
  assert.notEqual(UI_STRINGS['en-US'], UI_STRINGS['en-GB']);
  for (const [name, catalog] of [['runtime', RUNTIME_CATALOG], ['commercial legal', COMMERCIAL_LEGAL_CATALOG], ['settings extra', SETTINGS_EXTRA_STRINGS], ['language names', UI_LANGUAGE_NAMES]])
    assert.deepEqual(Object.keys(catalog).sort(), [...LOCALES].sort(), `${name}: locale set`);
});
const allKeys = [...new Set(Object.values(UI_STRINGS).flatMap(Object.keys))].sort();
// These are intentionally shared across locales: brand/provider names,
// international standards, language names, short technical markers, and
// words that are identical in the target language. Keep this review list
// explicit so ordinary English sentences cannot silently pass.
const intentionalSharedEnglishKeys = new Set([
  'interest_robots', 'interest_dragons', 'interest_pirates', 'interest_princesses', 'interest_sport', 'world_dragon',
  'language_hi', 'language_ur', 'static_brand_name', 'static_index_saint_angels_stories',
  'static_index_firebase_google', 'static_privacy_firebase_google', 'static_index_google_gemini',
  'static_privacy_google_gemini', 'static_index_stripe', 'static_privacy_stripe',
  'static_trust_coppa', 'static_trust_gdpr', 'static_index_hindi', 'static_index_urdu',
  'static_index_mandarin', 'static_index_robots', 'static_index_dragons', 'static_index_pirates',
  'static_index_princesses', 'static_index_sport', 'static_index_toggledyslexiafont',
  'static_privacy_email', 'static_index_email', 'static_admin_ai', 'static_admin_service_ok',
  'static_admin_status', 'static_admin_mode', 'static_admin_service', 'static_admin_diagnostics',
  'static_index_13_contact', 'static_privacy_14_contact', 'static_terms_contact', 'streak_display',
  'password_placeholder',
]);
for (const locale of LOCALES) {
  check(`${locale}: actual merged catalog parity (base + settings + runtime + commercial legal)`, () => {
    const missing = allKeys.filter(key => !own(UI_STRINGS[locale] || {}, key));
    assert.deepEqual(missing, [], `${locale} missing keys: ${missing.join(', ')}`);
    const expected = { ...base[locale], ...settings[locale], ...SETTINGS_EXTRA_STRINGS[locale] };
    LOCALES.forEach((code, index) => { expected[`language_${code}`] = UI_LANGUAGE_NAMES[locale][index]; });
    Object.assign(expected, RUNTIME_CATALOG[locale]);
    Object.assign(expected, COMMERCIAL_LEGAL_CATALOG[locale]);
    assert.deepEqual({ ...UI_STRINGS[locale] }, expected, `${locale}: exported catalog differs from actual layers`);
  });
  check(`${locale}: every runtime source message has its own entry`, () => {
    const runtimeKeys = [...new Set(Object.values(RUNTIME_CATALOG).flatMap(Object.keys))].sort();
    const missing = runtimeKeys.filter(key => !own(RUNTIME_CATALOG[locale] || {}, key));
    assert.deepEqual(missing, [], `${locale} runtime missing keys: ${missing.join(', ')}`);
  });
  check(`${locale}: settings layers jointly complete`, () => {
    const rows = LOCALES.map(code => ({ ...settings[code], ...SETTINGS_EXTRA_STRINGS[code] }));
    const keys = [...new Set(rows.flatMap(Object.keys))];
    const row = { ...settings[locale], ...SETTINGS_EXTRA_STRINGS[locale] };
    const missing = keys.filter(key => !own(row, key));
    assert.deepEqual(missing, [], `${locale} settings missing keys: ${missing.join(', ')}`);
  });
  check(`${locale}: nonempty plain strings and per-message placeholders`, () => {
    const problems = [];
    for (const key of allKeys) {
      if (!own(UI_STRINGS[locale] || {}, key)) continue; // Reported by parity, not hidden.
      const value = UI_STRINGS[locale][key], english = UI_STRINGS['en-GB'][key];
      if (typeof value !== 'string' || !value.trim()) problems.push(`${key}: empty/non-string`);
      else {
        if (/<\/?[a-z][^>]*>/i.test(value)) problems.push(`${key}: executable/HTML markup in plain message`);
        if (english !== undefined && JSON.stringify(placeholders(value)) !== JSON.stringify(placeholders(english)))
          problems.push(`${key}: expected ${JSON.stringify(placeholders(english))}, got ${JSON.stringify(placeholders(value))}: ${JSON.stringify(value)}`);
      }
    }
    assert.deepEqual(problems, [], `${locale} message inconsistencies:\n${problems.join('\n')}`);
  });
  if (!locale.startsWith('en-')) check(`${locale}: no unreviewed English-identical UI values`, () => {
    const english = UI_STRINGS['en-GB'];
    const problems = [];
    for (const [key, value] of Object.entries(UI_STRINGS[locale])) {
      if (typeof value !== 'string' || !value.trim() || value !== english[key]) continue;
      if (!intentionalSharedEnglishKeys.has(key)) problems.push(`${key}=${JSON.stringify(value)}`);
    }
    assert.deepEqual(problems, [], `${locale} contains unreviewed English-identical values:\n${problems.join('\n')}`);
  });
}

check('Everlasting thread controls use native locale labels and no English bleed', () => {
  const threadKeys = [
    'everlasting_pause', 'everlasting_resume', 'everlasting_reset',
    'everlasting_delete', 'everlasting_status_paused', 'everlasting_status_active',
    'everlasting_reset_confirm', 'everlasting_delete_confirm',
  ];
  const english = UI_STRINGS['en-GB'];
  assert.equal(english.everlasting_status_active, 'Active');
  assert.notEqual(english.everlasting_status_active, 'En activité');
  for (const locale of LOCALES) {
    for (const key of threadKeys) {
      const value = UI_STRINGS[locale][key];
      assert.equal(typeof value, 'string', `${locale}.${key} must be a string`);
      assert.ok(value.trim(), `${locale}.${key} must not be empty`);
      if (!locale.startsWith('en-')) assert.notEqual(value, english[key], `${locale}.${key} must be translated`);
    }
  }
  const appSource = read('app.js');
  for (const literal of ['En activité', 'Pause story', 'Resume story', 'Reset story', 'Delete thread'])
    assert.equal(appSource.includes(literal), false, `app.js must not hardcode ${literal}`);
  assert.match(appSource, /t\("everlasting_status_active"\)/);
  assert.match(appSource, /t\("everlasting_pause"\)/);
  assert.match(appSource, /t\("everlasting_reset"\)/);
  assert.match(appSource, /t\("everlasting_delete"\)/);
});

// Pin interpolation to the meaning of the source message, rather than allowing
// equal key counts (or a different placeholder-bearing alias) to pass.
const contracts = {
  hero_title: ['name'], story_for: ['name'], bonus_story_saved: ['name'],
  upsell_taste_copy: ['name'], upsell_title: ['name'], welcome_back: ['name'],
  guest_story_for: [], guest_name_required: [],
  series_new: ['name'], series_last: ['title'], series_night: ['last', 'name', 'night'], series_reset_confirm: ['name'],
  library_remove_confirm: ['title'], library_sweet_dreams: ['name'],
  streak_3_headline: ['name'], streak_7_headline: ['name'], streak_14_headline: ['name'], streak_30_headline: ['name'],
  streak_display: ['count', 'nightWord', 'row'], streak_display_3: ['count'], streak_display_7: ['count'], streak_display_14: ['count'], streak_display_30: ['count'],
  streak_next_one: [], streak_next_many: ['count'], wizard_age_title: ['name'], wizard_love_title: ['name'], wizard_progress: ['step', 'total'],
  bedtime_reminders_set: ['time'], bedtime_reminder_updated: ['time'], bedtime_notification_body: ['name'], dialect_status: ['dialect'],
};
check('message-specific placeholder contracts, not alias-compatible key counts', () => {
  const problems = [];
  for (const locale of LOCALES) for (const [key, required] of Object.entries(contracts)) {
    const value = UI_STRINGS[locale][key];
    if (value === undefined) problems.push(`${locale}.${key}: missing`);
    else if (JSON.stringify(placeholders(value)) !== JSON.stringify([...required].sort())) problems.push(`${locale}.${key}: expected ${required.join(', ') || '(none)'}, got ${placeholders(value).join(', ') || '(none)'}`);
  }
  assert.deepEqual(problems, [], problems.join('\n'));
});
const unrelated = [
  ['guest_story_for', 'story_for'], ['guest_name_required', 'alert_add_child'], ['guest_payment_confirmed', 'saved'],
  ['upsell_title', 'paywall_h2'], ['upsell_taste_title', 'paywall_h2'], ['upsell_taste_copy', 'paywall_sub'], ['upsell_later', 'cancel'],
  ['welcome_back', 'welcome_title'], ['bedroom_illustration', 'welcome_title'], ['wizard_name_hint', 'child_name_placeholder'],
  ['wizard_age_hint', 'age_placeholder'], ['wizard_love_hint', 'interests_placeholder'], ['pet_placeholder', 'interests_placeholder'],
  ['auth_reset_sent', 'saved'], ['auth_email_exists', 'auth_no_account'], ['auth_wrong_password', 'alert_email_password'],
  ['auth_timeout_login', 'generic_try_again'], ['auth_signup_loading', 'creating_btn'], ['series_reset_confirm', 'alert_remove_child_fail'],
  ['library_empty_title', 'library_title'], ['library_empty_hint', 'library_hint'], ['library_create_first', 'add_first_child'],
  ['library_duplicate', 'saved'], ['library_save_error', 'alert_save_child_fail'], ['library_remove_confirm', 'alert_remove_story_fail'],
  ['library_sweet_dreams', 'continue_tomorrow'], ['streak_3_body', 'streak_row'], ['streak_7_body', 'streak_row'],
  ['streak_3_headline', 'streak_display'], ['streak_next_one', 'continue_tomorrow'], ['stories_remaining', 'paywall_perks_note1'],
];
check('known semantically unrelated alias regressions stay removed', () => {
  assert(!source.includes('const RUNTIME_LOCALE_ALIASES'), 'Reintroduced runtime alias-completion table from ca65560');
  const problems = [];
  for (const locale of LOCALES) for (const [key, wrong] of unrelated) {
    if (UI_STRINGS[locale][key] !== undefined && UI_STRINGS[locale][wrong] !== undefined && normalized(UI_STRINGS[locale][key]) === normalized(UI_STRINGS[locale][wrong]))
      problems.push(`${locale}.${key} is incorrectly identical to unrelated ${wrong}`);
  }
  assert.deepEqual(problems, [], problems.join('\n'));
});

const markers = ['data-i18n', 'data-i18n-ph', 'data-i18n-aria', 'data-i18n-title', 'data-i18n-alt', 'data-i18n-content', 'data-i18n-initial', 'data-i18n-slots'];
check('every actual index text/placeholder/ARIA/title/alt/content/slot binding exists in all locales', () => {
  const problems = [];
  for (const marker of markers) for (const element of document.querySelectorAll(`[${marker}]`)) {
    const key = element.getAttribute(marker);
    for (const locale of LOCALES) if (!own(UI_STRINGS[locale], key)) problems.push(`${locale}: ${marker}=${key} at ${element.id || element.tagName}`);
    if (marker === 'data-i18n-slots') {
      const slots = element.querySelectorAll('[data-i18n-slot]').map(node => node.dataset.i18nSlot).sort();
      for (const locale of LOCALES) if (own(UI_STRINGS[locale], key) && JSON.stringify(placeholders(UI_STRINGS[locale][key])) !== JSON.stringify(slots))
        problems.push(`${locale}.${key}: placeholders must match DOM slots ${slots.join(', ')}`);
    }
  }
  assert.deepEqual(problems, [], problems.join('\n'));
});

// Scan literal t() calls and common static key maps in actual render sources.
// This deliberately excludes story-engine.js, whose generated story text is
// content, not UI. It includes nested literal alternatives inside t(condition).
const uiSources = ['app.js', 'modules/auth.js', 'modules/children.js', 'modules/library.js', 'modules/streaks.js', 'components/loading.js', 'components/loading-messages.js', 'parental-gate.js'];
check('literal UI render keys and key maps exist in every materialized locale', () => {
  const problems = new Set();
  for (const file of uiSources) {
    const code = read(file);
    const keys = new Set();
    for (const match of code.matchAll(/\bt\(\s*(["'])([^"']+)\1/g)) keys.add(match[2]);
    for (const match of code.matchAll(/\bt\([^\n;]*?\?\s*(["'])([^"']+)\1\s*:\s*(["'])([^"']+)\3/g)) { keys.add(match[2]); keys.add(match[4]); }
    for (const match of code.matchAll(/\b(?:titleKey|subKey|badgeKey|bodyKey)\s*:\s*(["'])([^"']+)\1/g)) keys.add(match[2]);
    if (file === 'modules/library.js') for (const map of ['MODE_LABELS', 'AGE_BAND_LABELS']) {
      const values = vm.runInNewContext(`${extractDeclaration(code, map)}\nObject.values(${map});`);
      values.forEach(key => keys.add(key));
    }
    for (const locale of LOCALES) for (const key of keys) if (!own(UI_STRINGS[locale], key)) problems.add(`${locale}.${key} (${file})`);
  }
  assert.deepEqual([...problems], [], [...problems].join('\n'));
});

// Extract whole real functions by their next top-level closing brace. Fail if
// source structure changes rather than evaluating a stale fixture function.
function realFunction(code, name) {
  const start = code.search(new RegExp(`(?:export\\s+)?(?:async\\s+)?function\\s+${name}\\s*\\(`));
  assert(start >= 0, `Real render function ${name} missing`);
  const end = code.indexOf('\n}', start);
  assert(end >= 0, `Real render function ${name} unterminated`);
  return code.slice(start, end + 2).replace(/^export\s+/, '');
}
const appSource = read('app.js');
const librarySource = read('modules/library.js');
const profile = await importPublic('modules/profile-localization.js');
const childName = 'Dimitrie $& $1 $$ $` $\' <not-markup> علي';
const state = { cachedChildren: [{ id: 'synthetic-child', name: childName, age: 5, gender: 'boy', interests: ['dragons', 'dinosaurs', 'pirates', 'magic'] }], selectedChildIndex: 0, cachedLibrary: [], cachedStreaks: {}, currentUser: null };
const renderContext = vm.createContext({
  document, window, state, t, getCurrentLanguage, getLanguageLabel, localStorage,
  $: id => document.getElementById(id),
  getChildEditIndex: () => null,
  displayProfileInterests: (element, child) => { const result = profile.localizeProfileField(child, 'interests', getCurrentLanguage()); element.textContent = result.status === 'ready' ? result.text : profile.profileLocalizationStatus(getCurrentLanguage()); },
  getSavedStoryTitle: entry => entry.title,
  formatSavedDate: () => '', formatName: value => value,
  Date, console,
});
vm.runInContext([
  extractDeclaration(appSource, 'STORY_TYPES'),
  ...['renderStoryCards', 'getTimeGreeting', 'updateHomeChildCard', 'updateContinueSection', 'renderChildrenList', 'renderLibraryChildFilter'].map(name => realFunction(appSource, name)),
  'let renderEpoch = 0;', realFunction(librarySource, 'renderLibrary'),
].join('\n'), renderContext);

check('minimal DOM supports independent fragments, nested regions, and entity decoding', () => {
  const fragment = parseHTML('<section id="region"><div><button data-i18n="home_go">Go &amp; play</button></div></section><button data-i18n="home_go">Other</button>');
  assert.equal(fragment.nodeType, 11);
  assert.equal(fragment.querySelectorAll('#region [data-i18n]').length, 1);
  assert.equal(fragment.querySelector('#region button').textContent, 'Go & play');
  assert.equal(fragment.querySelectorAll('[data-i18n]').length, 2);
});

// Interpolation must remain literal, including JS replacement metacharacters.
check('t() preserves $& names, all own variables, unknown keys, and missing placeholders', () => {
  for (const locale of LOCALES) {
    setCurrentLanguage(locale);
    for (const [key, required] of Object.entries(contracts)) {
      if (!own(UI_STRINGS[locale], key)) continue; // Missing key is a separate hard failure above.
      const vars = Object.fromEntries(required.map(name => [name, childName]));
      const expected = UI_STRINGS[locale][key].replace(/\{\{([^{}]+)\}\}/g, (token, name) => own(vars, name) ? String(vars[name]) : token);
      assert.equal(t(key, vars), expected, `${locale}.${key}: replacement metacharacters`);
      assert.equal(t(key, {}), UI_STRINGS[locale][key], `${locale}.${key}: missing values`);
    }
    const original = UI_STRINGS[locale].__test_variables;
    UI_STRINGS[locale].__test_variables = '{{name}} / {{name}} / {{count}} / {{inherited}} / {{missing}}';
    try {
      const vars = Object.assign(Object.create({ inherited: 'wrong' }), { name: childName, count: 0 });
      assert.equal(t('__test_variables', vars), `${childName} / ${childName} / 0 / {{inherited}} / {{missing}}`);
    } finally { if (original === undefined) delete UI_STRINGS[locale].__test_variables; else UI_STRINGS[locale].__test_variables = original; }
    assert.equal(t('__definitely_missing__'), '__definitely_missing__');
  }
  UI_STRINGS['en-GB'].__test_english_only = 'Do not silently fall back to English';
  try {
    setCurrentLanguage('ur');
    assert.equal(t('__test_english_only'), '__test_english_only', 'A missing non-English entry must not fall back to English');
  } finally { delete UI_STRINGS['en-GB'].__test_english_only; }
});

const screenshotEnglish = /Quick Dream|Family Stories|A short, gentle bedtime story|Calm and soothing|stories are waiting|world is waiting|No stories yet|Create their first story|Every magical adventure starts|Bedtime Reminders|Story sensitivity/i;
const renderNames = ['renderStoryCards', 'refreshDynamicLabels', 'updateHomeChildCard', 'renderChildrenList', 'renderLibrary'];
check('actual screenshot-region render functions contain no hardcoded English regressions', () => {
  for (const name of renderNames) {
    const code = realFunction(name === 'renderLibrary' ? librarySource : appSource, name).replace(/\/\/[^\n]*/g, '');
    assert(!screenshotEnglish.test(code), `${name}: hardcoded screenshot English remains`);
    assert(!/\.textContent\s*=\s*['"]Go['"]/.test(code), `${name}: hardcoded Go assignment remains`);
  }
  const go = document.querySelector('[data-action="startCustomStory"]');
  assert(go, 'Actual home Go button missing from index');
  assert.equal(UI_STRINGS['en-GB'][go.dataset.i18n], 'Go', 'Actual index Go binding points at an unrelated message');
});

let events = [];
window.addEventListener('sas:languagechange', event => events.push(event.detail));
const slotNodes = document.querySelectorAll('[data-i18n-slot="name"]');
slotNodes.forEach(node => { node.textContent = childName; });
const sequence = ['en-GB', 'ur', 'ja', 'es', 'fr', 'pt', 'de', 'it', 'zh-CN', 'ar', 'hi', 'en-US', 'ur', 'en-GB'];
for (const locale of sequence) {
  check(`${locale}: cross-locale switch updates real index bindings and preserves slot names`, () => {
    const previous = getCurrentLanguage(), count = events.length;
    facade.setLang(locale);
    assert.equal(facade.getLang(), locale); assert.equal(getCurrentLanguage(), locale);
    assert.equal(localStorage.getItem('dt-lang'), locale);
    assert.equal(events.length, count + Number(previous !== locale), 'Exactly one event per actual change');
    if (previous !== locale) assert.deepEqual(events.at(-1), { language: locale, previous });
    applyUILanguage(); staticI18n.applyStaticLanguage(document);
    assert.equal(document.documentElement.lang, locale);
    assert.equal(document.documentElement.dir, ['ar', 'ur'].includes(locale) ? 'rtl' : 'ltr');
    const problems = [];
    for (const [marker, property] of [['data-i18n', 'textContent'], ['data-i18n-ph', 'placeholder'], ['data-i18n-aria', 'aria-label'], ['data-i18n-title', 'title'], ['data-i18n-alt', 'alt'], ['data-i18n-content', 'content']]) {
      for (const element of document.querySelectorAll(`[${marker}]`)) {
        const key = element.getAttribute(marker);
        if (!own(UI_STRINGS[locale], key)) { problems.push(`${key}: missing`); continue; }
        let expected = t(key);
        // applyUILanguage intentionally uses localized language-code labels,
        // overriding static index labels while preserving flags/native spans.
        if (marker === 'data-i18n' && element.classList.contains('lang-en') && element.parentNode.dataset.lang)
          expected = getLanguageLabel(element.parentNode.dataset.lang, locale);
        const actual = property in element ? element[property] : element.getAttribute(property);
        if (actual !== expected) problems.push(`${key}: ${JSON.stringify(actual)} != ${JSON.stringify(expected)}`);
      }
    }
    for (const node of slotNodes) { assert.equal(node.textContent, childName); assert.equal(node.parentNode.querySelectorAll('not-markup').length, 0); }
    for (const heading of document.querySelectorAll('[data-i18n-slots]')) {
      const key = heading.dataset.i18nSlots;
      if (own(UI_STRINGS[locale], key)) assert.equal(heading.textContent, t(key, { name: childName }), `${locale}.${key}: named fragment order`);
    }
    assert.deepEqual(problems, [], problems.join('\n'));
  });
  check(`${locale}: execute actual home cards, hero, child profiles, and empty-library branches`, () => {
    // Do not depend on the preceding test succeeding before changing locale.
    setCurrentLanguage(locale);
    vm.runInContext('renderStoryCards(); updateHomeChildCard(); renderChildrenList(); renderLibrary();', renderContext);
    const grid = document.getElementById('quickGrid');
    assert.equal(grid.querySelectorAll('.story-mode-card').length, 4);
    for (const node of grid.querySelectorAll('[data-i18n]')) {
      assert(own(UI_STRINGS[locale], node.dataset.i18n), `${locale}.${node.dataset.i18n}: actual card key missing`);
      assert.equal(node.textContent, t(node.dataset.i18n));
    }
    assert.equal(document.getElementById('heroTitle').textContent, t('hero_title', { name: childName }));
    assert(document.getElementById('heroTitle').textContent.includes(childName), 'Literal child name lost in actual hero renderer');
    assert(document.getElementById('childrenList').textContent.includes(childName), 'Child name lost in actual child renderer');
    const empty = document.querySelector('#libraryList .library-empty');
    assert.equal(empty.querySelector('h2').textContent, t('library_empty_title'));
    assert.equal(empty.querySelector('p').textContent, t('library_empty_hint'));
    assert.equal(empty.querySelector('button').textContent, t('library_create_first'));
    if (!locale.startsWith('en-')) {
      const rendered = [grid.textContent, document.getElementById('heroTitle').textContent, empty.textContent, document.getElementById('pageSettings').textContent].join('\n');
      assert(!screenshotEnglish.test(rendered), `${locale}: screenshot English survived in actual rendered regions`);
      const go = document.querySelector('[data-action="startCustomStory"]');
      assert.notEqual(go.textContent, 'Go', `${locale}: English index Go button survived`);
    }
    const children = state.cachedChildren;
    try {
      state.cachedChildren = [];
      vm.runInContext('updateHomeChildCard(); renderLibrary();', renderContext);
      assert.equal(document.getElementById('heroTitle').textContent, t('hero_title', { name: t('your_child') }));
      const noChild = document.querySelector('#libraryList .library-empty');
      assert.equal(noChild.querySelector('p').textContent, t('library_add_hint'));
      assert.equal(noChild.querySelector('button').textContent, t('library_add_child'));
    } finally { state.cachedChildren = children; }
  });
}

check('static localization handles fragments, isolated region roots, and regional locale aliases', () => {
  for (const [input, expected] of [['es-MX', 'es'], ['fr-CA', 'fr'], ['pt-BR', 'pt'], ['en_US', 'en-US'], ['EN-gb', 'en-GB'], ['zh-Hans', 'zh-CN'], ['zh', 'zh-CN'], ['en', 'en-GB']]) {
    assert.equal(staticI18n.setStaticLanguage(input), true, input);
    assert.equal(getCurrentLanguage(), expected, input);
  }
  setCurrentLanguage('ja');
  const fragment = parseHTML('<section data-i18n="home_go">Go</section><section><button data-i18n-alt="bedroom_illustration" alt="Bedroom Illustration"></button><a href="/privacy.html#rights">Legal</a></section>');
  // Region-root handling in applyStaticLanguage is for static markers/vars;
  // applyUILanguage translates the global document's data-i18n text bindings.
  const region = fragment.querySelector('button');
  staticI18n.applyStaticLanguage(region);
  assert.equal(region.getAttribute('alt'), t('bedroom_illustration'));
  staticI18n.applyStaticLanguage(fragment);
  assert.equal(fragment.querySelector('a').getAttribute('href'), '/privacy.html?lang=ja#rights');
  const varsRegion = parseHTML('<p data-i18n="hero_title" data-i18n-vars="{&quot;name&quot;:&quot;$&amp;&quot;}">English</p>').querySelector('p');
  staticI18n.applyStaticLanguage(varsRegion);
  assert.equal(varsRegion.textContent, t('hero_title', { name: '$&' }));
  assert.equal(staticI18n.setStaticLanguage('xx-Invalid'), false);
  setCurrentLanguage('ur'); setCurrentLanguage('xx-Invalid');
  assert.equal(getCurrentLanguage(), 'ur', 'Unsupported UI locale must not overwrite selection');
});

check('home recommendation cards dispatch through window-registered story handlers', () => {
  const source = read('app.js');
  for (const handler of ['startHeroStory', 'startSleepyStory', 'startAdventureStory', 'startFamilyMagicStory']) {
    assert(source.includes(`window.${handler}();`), `${handler} must be invoked through window from the module`);
    assert(!source.includes(`\n    ${handler}();`), `${handler} must not be invoked as an unresolved bare module name`);
  }
});

check('Everlasting Story does not redirect home on a local credit-state mismatch', () => {
  const source = read('app.js');
  assert.match(source, /teddyCount === 0 && !state\.cachedIsPremium && input\?\.everlastingStory !== true/);
  assert.match(source, /teddyCount !== null && teddyCount === 0 && input\?\.everlastingStory !== true/);
});

console.log(`\nLocale regression result: ${passed} passed, ${failures.length} failed; ${allKeys.length} union keys, ${LOCALES.length} locales; assets: ${relative(repo, publicDir) || '.'}`);
if (failures.length) {
  console.error('Missing keys, mismatched placeholders, and unrelated aliases are release failures. Fix the real catalogs/render code; do not weaken these checks or fill them with English.');
  process.exitCode = 1;
}
