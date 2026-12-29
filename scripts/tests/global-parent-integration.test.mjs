import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { createPipelineContext } from '../test-helpers/active-story-pipeline.mjs';
import { RUNTIME_LIMITS } from '../../config/runtime-limits.js';

const section = index => `Dimitrie chose a path because the compass needed testing. ${Array.from({ length: 156 }, (_, i) => `detail-${index}-${i}`).join(' ')}. Dimitrie returned home to sleep.`;
const draft = () => ({ title: 'La boussole de Dimitrie', sections: Array.from({ length: 5 }, (_, i) => section(i)), storyBible: {}, beatSheet: [] });
const goodCritic = { passed: true, weakestScore: 9, overallScore: 9, stakes: 9, pacing: 9, emotionalPayoff: 9, dialogue: 9, originality: 9, weakestScenes: [] };
const memory = { coreCanon: { coreCompanions: ['Luna'] } };
const inputs = { name: 'Dimitrie', age: 7, language: 'fr', everlastingStory: true, requestedCompanions: ['Rowan'], familyMagic: { enabled: true, familyMembers: [{ name: 'Mum' }], childParticipants: [{ name: 'Sophia' }] }, recurring_character: 'Pip' };

test('worker passes authoritative memory and five actual sections into the localized scorer', async () => {
  let observed;
  const h = createPipelineContext({ getChildStoryMemory: async () => memory,
    generateGeminiStory: async () => draft(), applyPostProcessing: async ({ story }) => ({ story }),
    scoreLocalizedStoryQuality: (story, request, options) => { observed = { request, options }; return { score: 8, passed: true, reasons: [] }; },
    criticStory: async () => goodCritic,
  });
  await h.run(inputs);
  assert.equal(observed.request.storyMemory, memory);
  assert.equal(observed.request.name, 'Dimitrie');
  assert.deepEqual(Array.from(observed.options.sections), draft().sections);
  assert.equal(observed.options.safe, true);
});
test('a passed critic without a finite mean cannot bypass the conditional polish decision', async () => {
  for (const overallScore of [undefined, NaN, Infinity]) {
    const h = createPipelineContext({ generateGeminiStory: async () => draft(), applyPostProcessing: async ({ story }) => ({ story }),
      scoreLocalizedStoryQuality: () => ({ score: 8, passed: true, reasons: [] }),
      criticStory: async () => ({ ...goodCritic, overallScore }),
    });
    await assert.rejects(h.run(inputs), /QUALITY_GATE_FAILED/);
  }
});
test('worker critic receives complete selected family, explicit, recurring and authoritative canonical companions', async () => {
  let context;
  const h = createPipelineContext({ getChildStoryMemory: async () => memory,
    generateGeminiStory: async () => draft(), applyPostProcessing: async ({ story }) => ({ story }),
    scoreLocalizedStoryQuality: () => ({ score: 8, passed: true, reasons: [] }),
    criticStory: async request => { context = request.requestContext; return goodCritic; },
  });
  await h.run(inputs);
  assert.deepEqual(Array.from(context.requestedCompanions).sort(), ['Luna', 'Mum', 'Pip', 'Rowan', 'Sophia'].sort());
  assert.equal(context.coreCanon, memory.coreCanon);
  assert.equal(context.familyMagic, inputs.familyMagic);
});
test('English scorer uses the same explicit companion resolver without inventing unselected family', () => {
  let requested;
  const h = createPipelineContext({ assessNarrativeQuality: (story, options) => {
    requested = options.requestedCompanions;
    return { passed: true, defects: [], namedActionSentences: 4, scores: {} };
  } });
  h.score(draft().sections.join('\n\n'), { ...inputs, language: 'en-GB', storyMemory: memory, familyMagic: { enabled: false, familyMembers: ['Unselected'] } }, { sections: draft().sections });
  assert.deepEqual(Array.from(requested).sort(), ['Luna', 'Pip', 'Rowan'].sort());
});
test('generation transport default includes a bounded margin beyond the complete server deadline', async () => {
  const app = fs.readFileSync(new URL('../../public/app.js', import.meta.url), 'utf8');
  const start = app.indexOf('async function fetchWithTimeout(');
  const end = app.indexOf('\n// Poll /api/job/', start);
  const delays = [];
  const context = vm.createContext({ AbortController,
    setTimeout: (fn, ms) => { delays.push(ms); return 1; }, clearTimeout() {},
    fetch: async () => ({ ok: true }),
  });
  vm.runInContext(app.slice(start, end) + '\nglobalThis.run = fetchWithTimeout;', context);
  await context.run('https://local.invalid/generate');
  assert.ok(delays[0] > RUNTIME_LIMITS.maxGenerationSeconds * 1000);
  assert.ok(delays[0] <= 200000);
  assert.match(app, /intendedRequest\.body = JSON\.stringify\(payload\)/);
  assert.match(app, /body: intendedRequest\.body,\s*\}, 195000\)/);
  assert.doesNotMatch(app, /`Monthly: \$\{monthlyStoriesRemaining\}/);
  assert.match(app, /const APP_VERSION = String\(window.SAINT_ANGELS_APP_VERSION/);
});

test('zero-spend Android packaging retains local R8 artifacts without Firebase upload tasks', () => {
  const gradle = fs.readFileSync(new URL('../../android/app/build.gradle', import.meta.url), 'utf8');
  assert.match(gradle, /mappingFileUploadEnabled false/);
  assert.match(gradle, /nativeSymbolUploadEnabled false/);
  assert.doesNotMatch(gradle, /mappingFileUploadEnabled true|nativeSymbolUploadEnabled true/);
  assert.match(gradle, /minifyEnabled true/);
  assert.match(gradle, /shrinkResources true/);
});

test('clean debug builds require matching existing native Firebase registration and retain a genuine initialization assertion', () => {
  const workflow = fs.readFileSync(new URL('../../.github/workflows/android-debug.yml', import.meta.url), 'utf8');
  const native = fs.readFileSync(new URL('../../android/app/src/androidTest/java/com/saintangelsstories/app/NativeOfflineBootTest.java', import.meta.url), 'utf8');
  assert.match(workflow, /environment: platform-security/);
  assert.match(workflow, /GOOGLE_SERVICES_JSON: \$\{\{ secrets\.GOOGLE_SERVICES_JSON \}\}/);
  assert.match(workflow, /mobilesdk_app_id !== web\?\.appId/);
  assert.match(workflow, /Remove generated native Firebase configuration\n        if: always\(\)/);
  assert.match(native, /FirebaseApp\.getInstance\(\)\.getOptions\(\)\.getProjectId\(\)/);
  assert.match(native, /FirebaseApp\.getInstance\(\)\.getOptions\(\)\.getApplicationId\(\)/);
  assert.match(native, /shell\("getprop ro\.kernel\.qemu"\)\.trim\(\)/);
  assert.match(native, /assertEquals\("Disposable QEMU emulator required; build=" \+ device, "1", qemu\)/);
  assert.doesNotMatch(native, /device\.contains\(/);
  assert.ok(native.includes("import(location.origin + '/modules/app-state.js')"));
  assert.ok(!native.includes("import('/modules/app-state.js')"));
  const index = fs.readFileSync(new URL('../../public/index.html', import.meta.url), 'utf8');
  const app = fs.readFileSync(new URL('../../public/app.js', import.meta.url), 'utf8');
  assert.match(index, /id="authScreen"/);
  assert.match(app, /auth: "authScreen"/);
  assert.ok(native.includes("document.getElementById('authScreen')"));
  assert.ok(!native.includes("document.getElementById('pageAuth')"));
});

test('clean-checkout Android assets include all tracked licensed font faces and no blanket public ignore', () => {
  const root = new URL('../../', import.meta.url);
  const ignore = fs.readFileSync(new URL('android/.gitignore', root), 'utf8');
  assert.doesNotMatch(ignore, /^\s*\/?app\/src\/main\/assets\/public\/?\s*$/m);
  for (const name of ['Regular.woff2', 'Bold.woff2', 'Italic.woff2', 'BoldItalic.woff2', 'OFL.txt']) {
    const relative = `android/app/src/main/assets/public/assets/fonts/OpenDyslexic-${name}`;
    assert.deepEqual(fs.readFileSync(new URL(relative, root)), fs.readFileSync(new URL(`public/assets/fonts/OpenDyslexic-${name}`, root)));
    // Source ZIPs can be tested without Git metadata; actual CI checkouts must
    // also prove the files are in Git, not just a previous local sync output.
    if (fs.existsSync(new URL('.git', root))) {
      assert.equal(execFileSync('git', ['ls-files', '--error-unmatch', '--', relative], { cwd: root, encoding: 'utf8' }).trim(), relative);
    }
  }
});
