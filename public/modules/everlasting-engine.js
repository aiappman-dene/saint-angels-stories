/** Shared Everlasting contract. Durable canon/ledger is distinct from bounded API/prompt context. */
import { DREAMBRAIN_POLICY_VERSION, buildDreamAdventure } from './dreambrain.js';
export const EVERLASTING_LIMITS = Object.freeze({ coreDream: 240, world: 120, series: 700, summary: 1200, recentChapters: 5, recentRealms: 8, requestBytes: 9500 });
const object = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const text = (value, max = 180) => String(value ?? '').replace(/[<>\[\]{}]/g, '').trim().slice(0, max);
const number = value => Number.isFinite(Number(value)) ? Math.max(0, Math.floor(Number(value))) : 0;
const strings = (value, max = Infinity, chars = 180) => [...new Set((Array.isArray(value) ? value : []).filter(item => typeof item === 'string').map(item => text(item, chars)).filter(Boolean))].slice(0, max);
const newest = (value, max = 8) => strings(value).slice(-max);
const union = (a, b) => strings([...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]);

export function normalizeCoreCanon(raw, child = {}, dream = '') {
  const source = object(raw);
  return {
    coreDream: text(source.coreDream || dream || child.coreDream, EVERLASTING_LIMITS.coreDream),
    heroIdentity: text(source.heroIdentity || child.name || child.childName, 80),
    keyPowers: strings(source.keyPowers, 4, 48),
    coreItems: strings(source.coreItems, 4, 48),
    coreCompanions: strings(source.coreCompanions, 4, 48),
  };
}

export function normalizeEverlastingHeroState(candidate, { previous = {}, childName = '', age, chapterNumber, doorwayDiscovery = '', coreCanon } = {}) {
  const source = object(candidate), prior = object(previous);
  const canon = normalizeCoreCanon(coreCanon || prior.coreCanon || source.coreCanon, { name: childName || prior.childName });
  return {
    childName: text(childName || prior.childName || source.childName, 100),
    age: text(age ?? prior.age ?? source.age ?? '5', 10),
    powers: union(union(prior.powers, source.powers), canon.keyPowers),
    inventory: union(union(prior.inventory, source.inventory), canon.coreItems),
    visitedRealms: union(prior.visitedRealms, source.visitedRealms),
    usedSeedIds: union(prior.usedSeedIds, source.usedSeedIds),
    recentRealms: newest([...(prior.recentRealms || []), ...(source.recentRealms || [])]),
    continuitySummary: text(source.continuitySummary || prior.continuitySummary, 1200),
    activeCliffhanger: text(doorwayDiscovery || source.activeCliffhanger || prior.activeCliffhanger, 240),
    chapterNumber: Math.max(number(prior.chapterNumber), number(source.chapterNumber), number(chapterNumber)),
    coreCanon: canon,
  };
}

export function normalizeRecentChapters(value) {
  const byNight = new Map();
  for (const item of Array.isArray(value) ? value : []) {
    const chapterNumber = number(item?.chapterNumber);
    if (chapterNumber) byNight.set(chapterNumber, {
      chapterNumber, summary: text(item.summary || item.discoveries || item.continuitySummary, 120),
      doorwayDiscovery: text(item.doorwayDiscovery || item.gentleUnresolvedCuriosity, 120),
      setting: text(item.setting, 80),
    });
  }
  return [...byNight.values()].sort((a,b) => a.chapterNumber-b.chapterNumber).slice(-5);
}

export function buildEverlastingRollingSummary(coreCanon, chapters) {
  const canon = normalizeCoreCanon(coreCanon);
  const anchor = `Core Canon: Hero ${canon.heroIdentity}; Dream ${canon.coreDream}; Powers ${canon.keyPowers.join(', ')}; Items ${canon.coreItems.join(', ')}; Companions ${canon.coreCompanions.join(', ')}.`;
  const recent = normalizeRecentChapters(chapters);
  const budget = Math.max(0, EVERLASTING_LIMITS.summary - anchor.length - 2);
  const perChapter = recent.length ? Math.max(0, Math.floor(budget / recent.length) - 12) : 0;
  const digest = recent.map(item => `N${item.chapterNumber}: ${text(item.summary || item.setting, perChapter)}`).join(' | ');
  return [anchor, digest].filter(Boolean).join(' ').slice(0, EVERLASTING_LIMITS.summary);
}

export function normalizeEverlastingThread(raw, child = {}) {
  const source = object(raw);
  const priorHero = object(source.heroState);
  const coreCanon = normalizeCoreCanon(source.coreCanon || priorHero.coreCanon, child, source.coreDream);
  // Legacy threads acquire a stable anchor from their first retained identity facts.
  if (!coreCanon.keyPowers.length) coreCanon.keyPowers = strings(priorHero.powers, 4, 48);
  if (!coreCanon.coreItems.length) coreCanon.coreItems = strings(priorHero.inventory, 4, 48);
  if (!coreCanon.coreCompanions.length) coreCanon.coreCompanions = strings(source.recurringCharacters, 4, 48);
  const chapterCount = Math.max(number(source.chapterCount || source.chapter || source.currentChapter), number(priorHero.chapterNumber));
  const recentChapters = normalizeRecentChapters(source.recentChapters || source.chapters);
  const heroState = normalizeEverlastingHeroState(priorHero, { childName: child.name || source.childName, age: child.age, chapterNumber: chapterCount, coreCanon, doorwayDiscovery: source.lastCliffhanger });
  const legacySummary = source.continuitySummary || (!String(source.rollingSummary || '').startsWith('Core Canon:') ? source.rollingSummary : '') || heroState.continuitySummary;
  const summary = buildEverlastingRollingSummary(coreCanon, recentChapters.length ? recentChapters : chapterCount && legacySummary ? [{chapterNumber:chapterCount, summary:legacySummary}] : []);
  return {
    ...source, childId: text(child.id || child.childId || source.childId, 80), childName: text(child.name || source.childName || heroState.childName, 100),
    coreDream: coreCanon.coreDream, coreCanon, heroState, chapterCount,
    currentWorld: text(source.currentWorld || recentChapters.at(-1)?.setting, 120),
    rollingSummary: summary, recentChapters,
    recentRealms: newest([...(source.recentRealms || []), ...heroState.recentRealms]),
    usedSeedIds: union(source.usedSeedIds, heroState.usedSeedIds),
    recurringCharacters: union(source.recurringCharacters, coreCanon.coreCompanions),
    lastCliffhanger: text(source.lastCliffhanger || heroState.activeCliffhanger, 240),
    title: text(source.title, 180), paused: source.paused === true,
    pendingChapter: source.pendingChapter ? object(source.pendingChapter) : null,
  };
}

export function projectEverlastingHeroState(fullHero, coreCanon) {
  const hero = normalizeEverlastingHeroState(fullHero, { coreCanon });
  const canon = normalizeCoreCanon(coreCanon || hero.coreCanon);
  const projected = (core, values) => strings([...core, ...values.slice(-4)], 8, 64);
  return {
    childName: hero.childName, age: hero.age, chapterNumber: hero.chapterNumber,
    powers: projected(canon.keyPowers, hero.powers), inventory: projected(canon.coreItems, hero.inventory),
    visitedRealms: newest(hero.visitedRealms, 5).map(value=>text(value,80)),
    activeCliffhanger: hero.activeCliffhanger,
  };
}

export function buildEndlessEverlastingRequest({ child = {}, rawThread, savedContinuation, worldLabel = '', dreamInput = '', formatNameFn = name => name } = {}) {
  const thread = normalizeEverlastingThread(rawThread, child);
  const pending = savedContinuation?.childId === thread.childId ? savedContinuation : thread.pendingChapter;
  const suggested = !thread.coreCanon.coreDream && !text(dreamInput, 240) && !worldLabel
    ? buildDreamAdventure({ age: child.age, usedSeedIds: thread.usedSeedIds, recentRealms: thread.recentRealms, visitedRealms: thread.heroState.visitedRealms }) : null;
  const coreDream = thread.coreCanon.coreDream || text(dreamInput, 240) || text(suggested?.coreAdventure, 240);
  const coreCanon = normalizeCoreCanon({...thread.coreCanon,coreDream}, {name:formatNameFn(child.name || thread.childName)});
  const currentWorld = text(thread.currentWorld || worldLabel || suggested?.setting || 'Wonderland', 120);
  const chapterNumber = thread.chapterCount + 1;
  const directive = text(`Everlasting Night ${chapterNumber}. Exact primary dream: ${coreDream}. Hero: ${coreCanon.heroIdentity}. World: ${currentWorld}. Resume: ${thread.lastCliffhanger || pending?.summary || 'begin the adventure'}. Preserve Core Canon; deliver 75% bold adventure and 25% sleepy landing. Resolve tonight's quest, reveal an intriguing safe next-night hook, then rest.`, 700);
  return {
    mode:'long-surprise', idea:text(coreDream || currentWorld,200), customIdea:text(coreDream || currentWorld,200), childId:thread.childId, everlastingStory:true,
    chapterNumber, coreDream, coreCanon, currentWorld,
    recentChapters:thread.recentChapters, rollingSummary:buildEverlastingRollingSummary(coreCanon,thread.recentChapters),
    recentRealms:thread.recentRealms.map(value=>text(value,80)), usedSeedIds:thread.usedSeedIds.slice(-32).map(value=>text(value,80)),
    heroState:projectEverlastingHeroState(thread.heroState,coreCanon),
    _seriesContext:directive, _seriesContextOverride:directive,
    _recurringCharacters:coreCanon.coreCompanions,
    _lastStorySummary:text(thread.rollingSummary,400), _emotionalTone:text(pending?.emotionalTone,80), _clearContinuationOnSuccess:chapterNumber>1,
  };
}

export function buildEverlastingApiPayload({ request = {}, child = {}, language = 'en-GB', accessibilityPreferences = {} } = {}) {
  const canon = normalizeCoreCanon(request.coreCanon, child, request.coreDream);
  const summary = text(request.rollingSummary,1200);
  const series = text(request._seriesContextOverride || request._seriesContext || request.seriesContext,700);
  const dyslexia = accessibilityPreferences.dyslexia === true || accessibilityPreferences.dyslexiaMode === true;
  const neurodivergent = accessibilityPreferences.neurodivergent === true || accessibilityPreferences.neurodivergentMode === true;
  const payload = {
    name:text(child.name || request.name,50), age:text(child.age || request.age || 5,10),
    interests:text(Array.isArray(child.interests)?child.interests.join(', '):child.interests || request.interests || 'wonder',200),
    mode:'long-surprise', storyType:'magic', length:'long', language, dialect:language,
    childId:text(request.childId || child.id || child.childId,80), everlastingStory:true, chapterNumber:Math.max(1,number(request.chapterNumber)),
    customIdea:text(request.customIdea || request.idea || canon.coreDream,200), coreDream:canon.coreDream, coreCanon:canon,
    currentWorld:text(request.currentWorld,120), rollingSummary:summary, recentChapters:normalizeRecentChapters(request.recentChapters),
    recentRealms:newest(request.recentRealms).map(value=>text(value,80)), usedSeedIds:strings(request.usedSeedIds).slice(-32).map(value=>text(value,80)),
    heroState:projectEverlastingHeroState(request.heroState,canon), seriesContext:series, _seriesContextOverride:series,
    dyslexiaMode:dyslexia,dyslexiaFriendly:dyslexia,neurodivergentMode:neurodivergent,neurodivergentFriendly:neurodivergent,
    accessibilityPreferences:{dyslexia,neurodivergent},includeClassicTales:false,
  };
  const bytes=()=>new TextEncoder().encode(JSON.stringify(payload)).length;
  // Reserve space for the app's safety preferences, clock and idempotency key.
  if(bytes()>EVERLASTING_LIMITS.requestBytes-2000){
    payload.seriesContext=text(`Night ${payload.chapterNumber}. Preserve Core Canon and resume the previous doorway.`,100);payload._seriesContextOverride=payload.seriesContext;
    payload.rollingSummary=buildEverlastingRollingSummary(canon,[]);payload.recentChapters=payload.recentChapters.map(item=>({...item,summary:text(item.summary,32),doorwayDiscovery:text(item.doorwayDiscovery,32),setting:text(item.setting,32)}));
    payload.usedSeedIds=payload.usedSeedIds.slice(-8);
  }
  if(bytes()>EVERLASTING_LIMITS.requestBytes-2000){
    // Full canonical facts remain in coreCanon; the server merges its authoritative ledger.
    payload.heroState={childName:payload.name,age:payload.age,chapterNumber:number(request.heroState?.chapterNumber),powers:[],inventory:[],visitedRealms:[],activeCliffhanger:text(request.heroState?.activeCliffhanger,64)};
    payload.usedSeedIds=[];payload.recentRealms=[];
  }
  if(bytes()>EVERLASTING_LIMITS.requestBytes-2000){
    // This is a request projection only: permanent canonical prose remains in
    // the durable thread, and all canonical facts are sent intact in coreCanon.
    payload.rollingSummary='Core Canon: use the immutable structured coreCanon (dream, hero, powers, items, companions). Recent digest: see recentChapters.';
    payload.customIdea=text(payload.customIdea,64);
    payload.recentChapters=payload.recentChapters.map(item=>({...item,summary:text(item.summary,16),doorwayDiscovery:text(item.doorwayDiscovery,16),setting:text(item.setting,16)}));
  }
  return payload;
}

export function updateEverlastingThreadFromResult({ previous, request = {}, result = {}, child = {} } = {}) {
  const prior = normalizeEverlastingThread(previous,child);
  if(result.everlastingThread){
    const authoritative=normalizeEverlastingThread(result.everlastingThread,child);
    if(result.everlastingThread.childId && result.everlastingThread.childId !== prior.childId)return prior;
    if(authoritative.chapterCount>=prior.chapterCount)return authoritative;
    return prior;
  }
  const target=number(request.chapterNumber || result.heroState?.chapterNumber || prior.chapterCount+1);
  if(target<=prior.chapterCount)return prior; // Duplicate or stale completion cannot advance/replace history.
  const coreCanon=normalizeCoreCanon(prior.coreCanon,child,request.coreCanon?.coreDream || request.coreDream);
  if(!coreCanon.coreDream)coreCanon.coreDream=text(request.coreDream,240);
  if(!coreCanon.keyPowers.length)coreCanon.keyPowers=strings(request.coreCanon?.keyPowers?.length?request.coreCanon.keyPowers:result.heroState?.powers,4,48);
  if(!coreCanon.coreItems.length)coreCanon.coreItems=strings(request.coreCanon?.coreItems?.length?request.coreCanon.coreItems:result.heroState?.inventory,4,48);
  if(!coreCanon.coreCompanions.length)coreCanon.coreCompanions=strings(request.coreCanon?.coreCompanions || request._recurringCharacters,4,48);
  const realm=text(result.usedSeed?.setting || request.currentWorld || prior.currentWorld,120);
  const discovery=text(result.doorwayDiscovery || result.heroState?.activeCliffhanger || prior.lastCliffhanger,240);
  const heroState=normalizeEverlastingHeroState({...object(result.heroState),chapterNumber:target,recentRealms:[realm],visitedRealms:union(result.heroState?.visitedRealms,[realm]),usedSeedIds:union(result.heroState?.usedSeedIds,[result.usedSeed?.seedId].filter(Boolean))},{previous:prior.heroState,childName:child.name || request.name,age:child.age || request.age,chapterNumber:target,doorwayDiscovery:discovery,coreCanon});
  heroState.chapterNumber=target;
  const chapter={chapterNumber:target,summary:text(result.continuitySummary || heroState.continuitySummary,120),doorwayDiscovery:discovery,setting:realm};
  const recentChapters=normalizeRecentChapters([...prior.recentChapters,chapter]);
  return {...prior,coreDream:coreCanon.coreDream,coreCanon,heroState,currentWorld:realm,chapterCount:target,recentChapters,storyPolicyVersion:result.storyPolicyVersion || DREAMBRAIN_POLICY_VERSION,
    rollingSummary:buildEverlastingRollingSummary(coreCanon,recentChapters),recentRealms:heroState.recentRealms,
    usedSeedIds:union(prior.usedSeedIds,heroState.usedSeedIds),recurringCharacters:union(prior.recurringCharacters,coreCanon.coreCompanions),lastCliffhanger:discovery,title:text(result.title || prior.title,180),paused:prior.paused,
    pendingChapter:{childId:prior.childId,childName:prior.childName,title:text(result.title,180),summary:chapter.summary,recurringCharacters:coreCanon.coreCompanions,chapterNumber:target},updatedAt:new Date().toISOString()};
}
