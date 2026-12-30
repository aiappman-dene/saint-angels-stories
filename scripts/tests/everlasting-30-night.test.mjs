import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import express from 'express';
import { body, validationResult } from 'express-validator';
import * as contract from '../../services/everlasting-request.js';
import { assertUid, assertDocumentId } from '../../services/security-contracts.js';
import { isContentLanguage } from '../../public/modules/story-locale.js';
import { normalizeRecentThemes, normalizeDreamKeywords, buildRecentTheme, buildStoryMemoryContext } from '../../services/story-memory.js';
import { DREAMBRAIN_POLICY_VERSION } from '../../public/modules/dreambrain.js';

const serverSource=fs.readFileSync(new URL('../../server.js',import.meta.url),'utf8');
const route=serverSource.slice(serverSource.indexOf('  app.post(\n    "/generate",'));
const chainSource=route.match(/\n    (\[\n[\s\S]*?\n    \]),\n    async \(req, res\)/)?.[1];
assert.ok(chainSource,'must exercise the actual production /generate chains');
const actualChains=()=>vm.runInNewContext(chainSource,{body,isSupportedStoryLocale:isContentLanguage,isContentLanguage,createEverlastingValidators:contract.createEverlastingValidators});
const persistenceSource=serverSource.slice(serverSource.indexOf('async function persistStoryMemory('),serverSource.indexOf('\nconst persistEverlastingChapter'));
const persist=vm.runInNewContext(`(${persistenceSource})`,{...contract,assertUid,assertDocumentId,normalizeRecentThemes,normalizeDreamKeywords,buildRecentTheme,logEvent:()=>{}});
const clone=value=>JSON.parse(JSON.stringify(value));
function firestore(retry=false){
  const records=new Map();
  const ref=path=>({path,collection:name=>ref(`${path}/${name}`),doc:id=>ref(`${path}/${id}`),get:async()=>snapshot(path)});
  const snapshot=path=>({exists:records.has(path),data:()=>clone(records.get(path)||{})});
  return {records,collection:name=>ref(name),async runTransaction(fn){
    const attempt=async commit=>{
      const writes=[];let wrote=false;
      const tx={get:async target=>{assert.equal(wrote,false,'all reads must precede writes');return snapshot(target.path);},set:(target,value,options)=>{wrote=true;writes.push([target.path,clone(value),options]);}};
      const result=await fn(tx);
      if(commit)for(const [path,value,options]of writes)records.set(path,options?.merge?{...(records.get(path)||{}),...value}:value);
      return result;
    };
    if(retry)await attempt(false);
    return attempt(true);
  }};
}
async function httpValidator(t){
  const app=express();
  app.post('/generate',express.json({limit:'10kb'}),actualChains(),(req,res)=>{
    const errors=validationResult(req);const nested=contract.validateEverlastingApiInput(req.body);
    res.status(errors.isEmpty()&&nested.ok?200:400).json({errors:errors.array(),nested});
  });
  app.use((error,req,res,next)=>res.status(error.status||500).json({error:error.type}));
  const listener=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>listener.once('listening',resolve));
  t.after(()=>new Promise(resolve=>listener.close(resolve)));
  return async payload=>{
    const response=await fetch(`http://127.0.0.1:${listener.address().port}/generate`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
    return {status:response.status,data:await response.json()};
  };
}
const child={id:'dimitrie-test',name:'Dimitrie',age:7,interests:['magic','pirates']};
const initialCanon={coreDream:'being a magician',heroIdentity:'Dimitrie, a kind magician',keyPowers:['starlight magic'],coreItems:['golden wand'],coreCompanions:['Pip the chosen fox']};
const primaryWorld='The Lantern Kingdom';
const location=night=>`${primaryWorld} / gallery ${night}`;
const supportingCast=[{role:'speaking companion',character:'Pip the chosen fox',motive:'Help Dimitrie follow the connected lantern trail.'}];
const routeStep=night=>`${night===1?primaryWorld:location(night-1)} → lantern path ${night} → ${location(night)}`;
const causalRule=night=>`Spell-${night} lights the marked lantern path to the next connected gallery.`;
// Every fresh setting is a location reached inside the original world, not a
// teleport authorised by usedSeed. Retries replay the same connected route.
const fixture=(night,from=night===1?primaryWorld:location(night-1))=>({
  jobId:`test-night-${night}`,title:`Synthetic Night ${night}`,language:'en-GB',story:'SYNTHETIC CONTRACT FIXTURE — NOT AN AI STORY.',qualityScore:9,
  usedSeed:{seedId:`seed-${night}`,setting:location(night),category:'magic'},
  continuitySummary:`Night ${night}: learned spell-${night}, found item-${night}. `+'gentle discovery '.repeat(100),
  doorwayDiscovery:`A safe golden door leads along the lantern path to gallery ${night+1}.`,
  heroState:{chapterNumber:99999,powers:[`spell-${night}`],inventory:[`item-${night}`],visitedRealms:[location(night)]},
  dreamAdventure:{cohesion:{primaryWorld,route:[{from,via:`lantern path ${night}`,to:location(night)}],supportingCast,causalRule:causalRule(night)}},
});
const STRESS_NIGHTS = 36;

test('Everlasting Nights 1–36: actual HTTP validators, transaction, reload, client reconciliation and memory retention',async t=>{
  const send=await httpValidator(t);const db=firestore(true);const path=`users/disposable/children/${child.id}/everlastingThread/current`;
  let client={coreCanon:initialCanon};const rows=[];
  for(let night=1;night<=STRESS_NIGHTS;night++){
    const request=contract.buildEndlessEverlastingRequest({child,rawThread:clone(client),worldLabel:primaryWorld,dreamInput:night===1?'being a magician':'unrelated later dream'});
    const payload={...contract.buildEverlastingApiPayload({request,child,language:'en-GB',accessibilityPreferences:{dyslexia:true}}),idempotencyKey:`00000000-0000-4000-8000-${String(night).padStart(12,'0')}`,bedtimeHour:20,safetyPreferences:{gentleOnly:true,avoidTopics:[]}};
    assert.equal(payload.chapterNumber,night);assert.ok(payload.heroState&&typeof payload.heroState==='object');
    assert.equal(payload.coreDream,initialCanon.coreDream);assert.equal(payload.includeClassicTales,false);assert.equal(payload.dyslexiaMode,true);
    assert.equal(payload.currentWorld,night===1?primaryWorld:location(night-1));
    assert.ok(payload.seriesContext.includes(primaryWorld));
    if(night>1) {
      assert.equal(payload.heroState.activeCliffhanger,fixture(night-1).doorwayDiscovery);
      assert.ok(payload.seriesContext.includes(fixture(night-1).doorwayDiscovery));
    }
    const bytes=Buffer.byteLength(JSON.stringify(payload));assert.ok(bytes<10*1024);
    const response=await send(payload);assert.equal(response.status,200,JSON.stringify(response));
    const result=fixture(night,payload.currentWorld);const authoritative=await persist(db,'disposable',payload,result);
    assert.ok(authoritative);assert.deepEqual(clone(authoritative),db.records.get(path));
    client=clone(contract.updateEverlastingThreadFromResult({previous:client,request:payload,result:{...result,everlastingThread:authoritative},child}));
    assert.equal(client.chapterCount,night);assert.equal(client.heroState.chapterNumber,night);
    assert.equal(client.lastCliffhanger,result.doorwayDiscovery);
    assert.equal(client.heroState.activeCliffhanger,result.doorwayDiscovery);
    assert.equal(client.recentChapters.at(-1).doorwayDiscovery,result.doorwayDiscovery);
    assert.equal(client.storyPolicyVersion,DREAMBRAIN_POLICY_VERSION);
    assert.deepEqual(client.coreCanon,initialCanon);assert.equal(client.currentWorld,location(night));
    assert.equal(client.cohesion.primaryWorld,primaryWorld);
    assert.deepEqual(client.cohesion.route,Array.from({length:Math.min(8,night)},(_,i)=>routeStep(Math.max(1,night-7)+i)));
    assert.deepEqual(client.cohesion.supportingCast,supportingCast);
    assert.equal(client.cohesion.causalRule,causalRule(night));
    assert.equal(client.recentChapters.at(-1).setting,location(night));
    assert.equal(client.title,fixture(1).title);
    assert.ok(client.rollingSummary.startsWith('Core Canon:'));assert.ok(client.rollingSummary.length<=1200);
    assert.ok(client.rollingSummary.includes('golden wand'));assert.ok(client.rollingSummary.includes('Pip the chosen fox'));assert.ok(client.rollingSummary.includes(initialCanon.coreDream));
    assert.deepEqual(client.recentChapters.map(item=>item.chapterNumber),Array.from({length:Math.min(5,night)},(_,i)=>Math.max(1,night-4)+i));
    for(let i=1;i<=night;i++){
      assert.ok(client.heroState.inventory.includes(`item-${i}`));assert.ok(client.heroState.powers.includes(`spell-${i}`));assert.ok(client.heroState.visitedRealms.includes(location(i)));assert.ok(client.usedSeedIds.includes(`seed-${i}`));
    }
    // The stored thread also owns chapters/timestamps/pending metadata. Compare
    // each side to its complete snapshot, not a different representation.
    const before=clone(client);const storedBefore=clone(db.records.get(path));const duplicate=await persist(db,'disposable',payload,fixture(night));
    assert.deepEqual(clone(duplicate),storedBefore,'transaction retry/duplicate must not advance');assert.deepEqual(db.records.get(path),storedBefore);
    assert.deepEqual(clone(contract.updateEverlastingThreadFromResult({previous:client,request:payload,result:fixture(night),child})),before);
    assert.deepEqual(clone(contract.updateEverlastingThreadFromResult({previous:client,request:payload,result:{everlastingThread:duplicate},child})),before,'authoritative duplicate must not replace client state');
    const reloaded=contract.normalizeEverlastingThread(clone(db.records.get(path)),child);
    assert.deepEqual(clone(reloaded),storedBefore,'JSON reload retains the full authoritative thread');
    assert.equal(reloaded.currentWorld,location(night));assert.equal(reloaded.cohesion.primaryWorld,primaryWorld);
    assert.deepEqual(clone(reloaded.cohesion),client.cohesion);assert.deepEqual(clone(reloaded.coreCanon),initialCanon);
    const context=buildStoryMemoryContext({...client,everlastingStory:true});assert.ok(context.heroState.inventory.includes('golden wand'));assert.ok(context.heroState.inventory.includes(`item-${night}`));assert.ok(context.heroState.inventory.length<=8);
    rows.push({night,httpStatus:response.status,payloadBytes:bytes,seriesChars:payload.seriesContext.length,rollingSummaryChars:client.rollingSummary.length,durablePowers:client.heroState.powers.length,durableItems:client.heroState.inventory.length,durableRealms:client.heroState.visitedRealms.length,seedCount:client.usedSeedIds.length,recentNights:client.recentChapters.map(item=>item.chapterNumber),originalAndLatestMemoryRetained:true,pass:true});
  }
  const final=clone(client);const finalStored=clone(db.records.get(path));const stale=await persist(db,'disposable',{chapterNumber:1,...{name:child.name,age:'7',childId:child.id,everlastingStory:true}},fixture(1));
  assert.deepEqual(clone(stale),finalStored,'a stale chapter still rejected after its history record is pruned');assert.deepEqual(db.records.get(path),finalStored);
  assert.deepEqual(clone(contract.updateEverlastingThreadFromResult({previous:client,request:{chapterNumber:1},result:{...fixture(1),everlastingThread:stale},child})),final,'stale authoritative result cannot replace the client thread');
  const evidence={scope:'Deterministic synthetic contract/state test. Actual Express validators and production transactional persistence, Firestore stub with retry. No Gemini stories and no live Cloud Run requests.',nightsPassed:STRESS_NIGHTS,http400s:0,payloadLengthFailures:0,proseLengthQualityAndCritic:'NOT EXECUTED BY THIS STATE HARNESS: synthetic short fixture with supplied score.',rows,finalThread:final};
  if(process.env.EVERLASTING_EVIDENCE_PATH)fs.writeFileSync(process.env.EVERLASTING_EVIDENCE_PATH,JSON.stringify(evidence,null,2)+'\n');
});

test('Night 1 compatibility null is accepted by actual /generate validators; malformed context remains rejected',async t=>{
  const send=await httpValidator(t);const payload=contract.buildEverlastingApiPayload({request:{chapterNumber:1,childId:child.id,coreCanon:initialCanon},child});
  assert.equal((await send({...payload,heroState:null})).status,200);
  assert.equal((await send({...payload,heroState:[]})).status,400);
  assert.equal((await send({...payload,seriesContext:'x'.repeat(701)})).status,400);
  assert.equal((await send({...payload,coreCanon:{...initialCanon,coreCompanions:['x'.repeat(49)]}})).status,400);
  assert.equal((await send({...payload,recentChapters:[{chapterNumber:1,summary:'x'.repeat(121)}]})).status,400);
  assert.equal((await send({...payload,extra:'x'.repeat(11000)})).status,413);
});

test('Thirty-six-night payload compaction across all twelve locales and worst-case Unicode ledgers',async t=>{
  const send=await httpValidator(t);const locales=['en-GB','en-US','fr','de','es','it','pt','ja','zh-CN','hi','ar','ur'];
  for(const language of locales)for(let night=1;night<=STRESS_NIGHTS;night++){
    const glyph=language==='en-GB'?'x':'魔';
    const canon={coreDream:glyph.repeat(240),heroIdentity:glyph.repeat(80),keyPowers:Array.from({length:4},(_,i)=>`${i}${glyph.repeat(47)}`),coreItems:Array.from({length:4},(_,i)=>`I${i}${glyph.repeat(46)}`),coreCompanions:Array.from({length:4},(_,i)=>`C${i}${glyph.repeat(46)}`)};
    const thread={chapterCount:night-1,coreCanon:canon,currentWorld:glyph.repeat(180),heroState:{powers:Array.from({length:1000},(_,i)=>`${i}${glyph.repeat(180)}`),inventory:Array.from({length:1000},(_,i)=>`${i}${glyph.repeat(180)}`),visitedRealms:Array.from({length:100},(_,i)=>`${i}${glyph.repeat(180)}`)},usedSeedIds:Array.from({length:1000},(_,i)=>`${i}${glyph.repeat(120)}`),recentRealms:Array.from({length:24},(_,i)=>`${i}${glyph.repeat(180)}`),recentChapters:Array.from({length:5},(_,i)=>({chapterNumber:Math.max(1,night-5+i),summary:glyph.repeat(120),doorwayDiscovery:glyph.repeat(120),setting:glyph.repeat(80)})),lastCliffhanger:glyph.repeat(240)};
    const request=contract.buildEndlessEverlastingRequest({child,rawThread:thread});const payload={...contract.buildEverlastingApiPayload({request,child,language}),idempotencyKey:'00000000-0000-4000-8000-000000000000',safetyPreferences:{gentleOnly:true,avoidTopics:Array.from({length:12},(_,i)=>`${i}${glyph.repeat(38)}`)}};
    assert.ok(Buffer.byteLength(JSON.stringify(payload))<10240,`${language} night ${night} bytes=${Buffer.byteLength(JSON.stringify(payload))}; ${JSON.stringify(Object.fromEntries(Object.entries(payload).map(([key,value])=>[key,Buffer.byteLength(JSON.stringify(value))])))}`);assert.deepEqual(payload.coreCanon,canon);
    assert.equal((await send(payload)).status,200,`${language} night ${night}`);
  }
});

test('Authoritative client reconciliation cannot mix children or replace a newer thread',()=>{
  const current=contract.normalizeEverlastingThread({chapterCount:30,coreCanon:initialCanon},child);
  assert.deepEqual(contract.updateEverlastingThreadFromResult({previous:current,result:{everlastingThread:{chapterCount:31,childId:'other-child'}},child}),current);
  assert.deepEqual(contract.updateEverlastingThreadFromResult({previous:current,result:{everlastingThread:{chapterCount:29,childId:child.id}},child}),current);
  assert.match(serverSource,/heroState: everlastingThread\?\.heroState \|\| heroState, everlastingThread/);
  const app=fs.readFileSync(new URL('../../public/app.js',import.meta.url),'utf8');
  assert.doesNotMatch(app,/payload\.heroState = input\.heroState \|\| null/);
  assert.match(app,/request: payload, childName: payload\.name/);assert.match(app,/pending\.request\?\.everlastingStory/);
});
