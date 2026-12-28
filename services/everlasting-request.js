import { body } from 'express-validator';
export {
  normalizeCoreCanon, normalizeEverlastingHeroState, normalizeEverlastingThread,
  normalizeRecentChapters, projectEverlastingHeroState, buildEndlessEverlastingRequest,
  buildEverlastingApiPayload, updateEverlastingThreadFromResult,
} from '../public/modules/everlasting-engine.js';
export { EVERLASTING_LIMITS as LIMITS } from '../public/modules/everlasting-engine.js';

// These are the actual /generate chains, also exercised by the HTTP stress test.
export function createEverlastingValidators() {
  return [
    body('seriesContext').optional().isString().isLength({max:700}).trim(),
    body('_seriesContextOverride').optional().isString().isLength({max:700}).trim(),
    body('childId').optional().isString().isLength({max:80}).trim(),
    body('everlastingStory').optional().isBoolean(),
    body('chapterNumber').optional().isInt({min:1,max:100000}),
    body('coreDream').optional().isString().isLength({max:240}).trim(),
    body('currentWorld').optional().isString().isLength({max:180}).trim(),
    body('recentRealms').optional().isArray({max:24}),
    body('usedSeedIds').optional().isArray({max:160}),
    // Old installed clients may explicitly send null on Night 1.
    body('heroState').optional({values:'null'}).isObject(),
    body('coreCanon').optional().isObject(),
    body('recentChapters').optional().isArray({max:5}),
    body('rollingSummary').optional().isString().isLength({max:1200}).trim(),
  ];
}

export function sanitizeEverlastingText(value, max) {
  return String(value ?? '').replace(/[<>\[\]{}]/g, '').trim().slice(0,max);
}

export function validateEverlastingApiInput(input = {}) {
  const errors = [];
  const object = value => value && typeof value === 'object' && !Array.isArray(value);
  const string = (value,max,path) => { if(value != null && (typeof value !== 'string' || value.length>max)) errors.push(path); };
  const list = (value,max,chars,path) => {
    if(value == null) return;
    if(!Array.isArray(value) || value.length>max) {errors.push(path);return;}
    value.forEach((item,i)=>{ if(typeof item !== 'string' || item.length>chars)errors.push(`${path}.${i}`); });
  };
  for(const [key,max] of Object.entries({customIdea:200,coreDream:240,currentWorld:180,seriesContext:700,_seriesContextOverride:700,rollingSummary:1200}))string(input[key],max,key);
  list(input.recentRealms,24,180,'recentRealms'); list(input.usedSeedIds,160,120,'usedSeedIds');
  if(input.coreCanon != null) {
    if(!object(input.coreCanon)) errors.push('coreCanon');
    else {
      string(input.coreCanon.coreDream,240,'coreCanon.coreDream'); string(input.coreCanon.heroIdentity,80,'coreCanon.heroIdentity');
      for(const key of ['keyPowers','coreItems','coreCompanions'])list(input.coreCanon[key],4,48,`coreCanon.${key}`);
    }
  }
  if(input.heroState != null) {
    if(!object(input.heroState))errors.push('heroState');
    else {
      string(input.heroState.childName,100,'heroState.childName'); string(input.heroState.age,10,'heroState.age');
      string(input.heroState.activeCliffhanger,240,'heroState.activeCliffhanger'); string(input.heroState.continuitySummary,1200,'heroState.continuitySummary');
      for(const key of ['powers','inventory'])list(input.heroState[key],8,180,`heroState.${key}`);
      list(input.heroState.visitedRealms,24,180,'heroState.visitedRealms');
      list(input.heroState.usedSeedIds,160,120,'heroState.usedSeedIds'); list(input.heroState.recentRealms,24,180,'heroState.recentRealms');
      if(input.heroState.chapterNumber != null && (!Number.isInteger(Number(input.heroState.chapterNumber)) || Number(input.heroState.chapterNumber)<0 || Number(input.heroState.chapterNumber)>100000))errors.push('heroState.chapterNumber');
    }
  }
  if(input.recentChapters != null) {
    if(!Array.isArray(input.recentChapters) || input.recentChapters.length>5)errors.push('recentChapters');
    else input.recentChapters.forEach((item,i)=>{
      if(!object(item)){errors.push(`recentChapters.${i}`);return;}
      if(!Number.isInteger(Number(item.chapterNumber)) || Number(item.chapterNumber)<1 || Number(item.chapterNumber)>100000)errors.push(`recentChapters.${i}.chapterNumber`);
      string(item.summary,120,`recentChapters.${i}.summary`);string(item.doorwayDiscovery,120,`recentChapters.${i}.doorwayDiscovery`);string(item.setting,80,`recentChapters.${i}.setting`);
    });
  }
  if(Buffer.byteLength(JSON.stringify(input),'utf8')>10*1024)errors.push('requestBytes');
  return {ok:errors.length===0,errors};
}
