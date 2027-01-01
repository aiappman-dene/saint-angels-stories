import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import * as everlasting from '../../public/modules/everlasting-engine.js';

const app = fs.readFileSync(new URL('../../public/app.js', import.meta.url), 'utf8');
const server = fs.readFileSync(new URL('../../server.js', import.meta.url), 'utf8');
const ai = fs.readFileSync(new URL('../../services/ai-service.js', import.meta.url), 'utf8');

 test('frontend maps the four customer story types to independent pipelines', () => {
  assert.match(app, /storyPipeline:\s*input\?\.everlastingStory === true \? "everlasting"/);
  assert.match(app, /mode === "sleepy" \? "sleepy"/);
  assert.match(app, /mode === "long-surprise" \? "magic"/);
  assert.match(app, /: "quick"/);
});

test('Everlasting payload is explicitly identified and remains valid', () => {
  const payload = everlasting.buildEverlastingApiPayload({
    request: { coreDream: 'being a magician', chapterNumber: 1 },
    child: { id: 'pipeline-child', name: 'Dimitrie', age: 7 },
  });
  assert.equal(payload.storyPipeline, 'everlasting');
  assert.equal(payload.everlastingStory, true);
  assert.equal(payload.coreDream, 'being a magician');
});

test('backend rejects cross-mode pipeline labels and AI contracts are separated', () => {
  assert.match(server, /STORY_PIPELINE_MISMATCH/);
  assert.match(server, /\["quick", "sleepy", "magic", "everlasting"\]/);
  for (const pipeline of ['quick', 'sleepy', 'magic', 'everlasting']) {
    assert.match(ai, new RegExp(`pipeline === "${pipeline}"`));
  }
});
