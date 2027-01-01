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

// Thread-only metadata: never add fields to the established /generate schema.
// The first selected cast keeps its identity/motive; subsequent results may add,
// but cannot silently substitute a different speaking companion after reload.
function normalizeCohesion(raw, { previous = {}, primaryWorld = '', coreCompanions = [] } = {}) {
  const source = object(raw), prior = object(previous);
  const supportingCast = [];
  for (const item of [...(Array.isArray(prior.supportingCast) ? prior.supportingCast : []), ...(Array.isArray(source.supportingCast) ? source.supportingCast : [])]) {
    const character = text(item?.character, 48);
    if (!character) continue;
    const established = supportingCast.find(member => member.character === character);
    if (established) {
      if (!established.motive || established.motive === 'Help the child pursue the original dream.') established.motive = text(item.motive || established.motive, 96);
      if (established.role === 'companion' && item.role) established.role = text(item.role,32);
      continue;
    }
    supportingCast.push({ role: text(item.role || 'companion', 32), character, motive: text(item.motive, 96) });
  }
  for (const character of strings(coreCompanions, 4, 48)) {
    if (!supportingCast.some(member => member.character === character)) supportingCast.unshift({ role: 'companion', character, motive: 'Help the child pursue the original dream.' });
  }
  const route = value => strings((Array.isArray(value) ? value : typeof value === 'string' ? [value] : []).map(item => {
    if (typeof item === 'string') return item;
    const step = object(item);
    return [step.from, step.via, step.to || step.location || step.setting].filter(value => typeof value === 'string').join(' → ');
  }), Infinity, 120);
  return {
    primaryWorld: text(prior.primaryWorld || source.primaryWorld || primaryWorld, 120),
    route: union(route(prior.route), route(source.route)).slice(-8),
    supportingCast: supportingCast.slice(0, 4),
    causalRule: text(source.causalRule || prior.causalRule || 'Each discovery opens a physically connected route within the primary world.', 180),
  };
}

function supportingCompanions(cohesion) {
  return cohesion.supportingCast.filter(member => /companion|guide|helper|ally|friend|support|navigator|co-pilot/iu.test(member.role)).map(member => member.character);
}

function cohesionDirective({ chapterNumber, coreCanon, cohesion, lastCliffhanger }) {
  const rules = 'Exact Core Canon; no retitle or prop drift. One world: travel by physically connected routes caused by the last clue, never random seed realms. Cast speak/support; no unrequested real people/siblings. Solve quest; new safe intriguing hook BEFORE final ~200-word calm landing.';
  // Canon, the current location and the full hook are already structured fields.
  // Compact optional route/motive texture first, not the fundamental rules.
  const base = `Night ${chapterNumber}. ${rules} Primary world: ${text(cohesion.primaryWorld, 80)}.`;
  const cast = cohesion.supportingCast.length ? cohesion.supportingCast : coreCanon.coreCompanions.map(character => ({ character }));
  const names = cast.map(member => member.character).join('; ');
  const withCast = `${base}${names ? ` Selected cast: ${names}.` : ''} Resume: ${text(lastCliffhanger || 'begin the original dream', 160)}.`;
  const texture = ` Cause: ${text(cohesion.causalRule, 60)}. Motives: ${cast.map(member => `${text(member.character,16)}: ${text(member.motive, 24)}`).join('; ')}. Route: ${text(cohesion.route.at(-1), 60)}.`;
  return text(withCast + texture, EVERLASTING_LIMITS.series);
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
  const currentWorld = text(source.currentWorld || recentChapters.at(-1)?.setting, 120);
  const cohesion = normalizeCohesion(source.cohesion, { primaryWorld: source.primaryWorld || heroState.visitedRealms[0] || recentChapters[0]?.setting || currentWorld, coreCompanions: coreCanon.coreCompanions });
  return {
    ...source, childId: text(child.id || child.childId || source.childId, 80), childName: text(child.name || source.childName || heroState.childName, 100),
    coreDream: coreCanon.coreDream, coreCanon, heroState, chapterCount,
    currentWorld, cohesion,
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
  const tonightWish = text(dreamInput, 200);
  const suggested = !thread.coreCanon.coreDream && !text(dreamInput, 240) && !worldLabel
    ? buildDreamAdventure({ age: child.age, usedSeedIds: thread.usedSeedIds, recentRealms: thread.recentRealms, visitedRealms: thread.heroState.visitedRealms }) : null;
  const coreDream = thread.coreCanon.coreDream || text(dreamInput, 240) || text(suggested?.primaryDream || suggested?.coreAdventure, 240);
  const coreCanon = normalizeCoreCanon({...thread.coreCanon,coreDream}, {name:formatNameFn(child.name || thread.childName)});
  const currentWorld = text(thread.currentWorld || thread.cohesion.primaryWorld || worldLabel || suggested?.cohesion?.primaryWorld || suggested?.setting || 'Wonderland', 120);
  const cohesion = normalizeCohesion(suggested?.cohesion, { previous: thread.cohesion, primaryWorld: currentWorld, coreCompanions: coreCanon.coreCompanions });
  const chapterNumber = thread.chapterCount + 1;
  const directive = cohesionDirective({ chapterNumber, coreCanon, cohesion, lastCliffhanger: thread.lastCliffhanger || pending?.summary });
  // A new nightly wish expands the original series, never overwrites its canon.
  // Continue's existing handler passes coreDream again; that is not a new wish.
  const customIdea = tonightWish || text(coreDream || currentWorld, 200);
  const expandedDirective = tonightWish && tonightWish !== text(coreDream, 200)
    ? text(`Tonight customIdea expands, never replaces, original Core Canon. ${directive}`, 700) : directive;
  return {
    mode:'long-surprise', idea:customIdea, customIdea, childId:thread.childId, everlastingStory:true,
    chapterNumber, coreDream, coreCanon, currentWorld,
    recentChapters:thread.recentChapters, rollingSummary:buildEverlastingRollingSummary(coreCanon,thread.recentChapters),
    recentRealms:thread.recentRealms.map(value=>text(value,80)), usedSeedIds:thread.usedSeedIds.slice(-32).map(value=>text(value,80)),
    heroState:projectEverlastingHeroState(thread.heroState,coreCanon),
    _seriesContext:expandedDirective, _seriesContextOverride:expandedDirective,
    _recurringCharacters:strings([...coreCanon.coreCompanions, ...supportingCompanions(cohesion)], 4, 48),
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
    mode:'long-surprise', storyType:'magic', storyPipeline:'everlasting', length:'long', language, dialect:language,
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
    const primaryWorld = series.match(/Primary world: ([\s\S]*?)\./u)?.[1] || payload.currentWorld;
    const compactRules = text(`Night ${payload.chapterNumber}. Exact Core Canon. Primary world: ${text(primaryWorld,32)}. Physically connected travel caused by last hook; no random seed realms. Canon cast speak; no unrequested real people/siblings. Tonight customIdea expands canon. New safe hook BEFORE final ~200-word calm landing.`,700);
    payload.seriesContext=compactRules;payload._seriesContextOverride=compactRules;
    payload.rollingSummary=buildEverlastingRollingSummary(canon,[]);payload.recentChapters=payload.recentChapters.map(item=>({...item,summary:text(item.summary,32),doorwayDiscovery:text(item.doorwayDiscovery,32),setting:text(item.setting,32)}));
    payload.usedSeedIds=payload.usedSeedIds.slice(-8);
  }
  if(bytes()>EVERLASTING_LIMITS.requestBytes-2000){
    // Full canonical facts remain in coreCanon; the server merges its authoritative ledger.
    payload.heroState={childName:payload.name,age:payload.age,chapterNumber:number(request.heroState?.chapterNumber),powers:[],inventory:[],visitedRealms:[],activeCliffhanger:text(request.heroState?.activeCliffhanger,120)};
    payload.usedSeedIds=[];payload.recentRealms=[];
  }
  if(bytes()>EVERLASTING_LIMITS.requestBytes-2000){
    // This is a request projection only: permanent canonical prose remains in
    // the durable thread, and all canonical facts are sent intact in coreCanon.
    payload.rollingSummary='Core Canon: use the immutable structured coreCanon (dream, hero, powers, items, companions). Recent digest: see recentChapters.';
    payload.recentChapters=payload.recentChapters.map(item=>({...item,summary:text(item.summary,16),doorwayDiscovery:text(item.doorwayDiscovery,16),setting:text(item.setting,16)}));
  }
  return payload;
}

export function updateEverlastingThreadFromResult({ previous, request = {}, result = {}, child = {} } = {}) {
  const prior = normalizeEverlastingThread(previous,child);
  const serverThread = result.everlastingThread ? object(result.everlastingThread) : null;
  if (serverThread?.childId && serverThread.childId !== prior.childId) return prior;
  const authoritative = serverThread ? normalizeEverlastingThread(serverThread,child) : null;
  const target = authoritative ? authoritative.chapterCount : number(request.chapterNumber || result.heroState?.chapterNumber || prior.chapterCount+1);
  if(target<=prior.chapterCount)return prior; // Duplicate or stale completion cannot advance/replace history.
  const requestedCanon = normalizeCoreCanon(request.coreCanon || authoritative?.coreCanon, child, request.coreDream);
  const coreCanon = normalizeCoreCanon(prior.coreCanon, child, requestedCanon.coreDream);
  if(!coreCanon.coreDream)coreCanon.coreDream=requestedCanon.coreDream;
  const candidateHero = {...object(authoritative?.heroState), ...object(result.heroState)};
  if(!coreCanon.keyPowers.length)coreCanon.keyPowers=strings(requestedCanon.keyPowers.length?requestedCanon.keyPowers:candidateHero.powers,4,48);
  if(!coreCanon.coreItems.length)coreCanon.coreItems=strings(requestedCanon.coreItems.length?requestedCanon.coreItems:candidateHero.inventory,4,48);
  const adventureCohesion = object(result.dreamAdventure?.cohesion);
  const initialWorld = adventureCohesion.primaryWorld || authoritative?.cohesion.primaryWorld || request.currentWorld || result.usedSeed?.setting || prior.currentWorld || 'Wonderland';
  const primaryWorld = prior.chapterCount ? prior.cohesion.primaryWorld || initialWorld : initialWorld;
  const suppliedCohesion = Object.keys(adventureCohesion).length ? adventureCohesion : object(serverThread?.cohesion);
  const cohesion = normalizeCohesion(suppliedCohesion, { previous: {...prior.cohesion,primaryWorld}, primaryWorld, coreCompanions: coreCanon.coreCompanions });
  if(!coreCanon.coreCompanions.length)coreCanon.coreCompanions=strings(requestedCanon.coreCompanions.length?requestedCanon.coreCompanions:request._recurringCharacters?.length?request._recurringCharacters:supportingCompanions(cohesion),4,48);
  // Seed settings are secondary texture, NOT permission to teleport the series.
  // A supplied connected route + cause can advance to a new physical location.
  const freshRoute = normalizeCohesion(suppliedCohesion).route;
  const latestStep = freshRoute.at(-1) || '';
  const origin = prior.currentWorld || request.currentWorld || primaryWorld;
  const declaredWorld = text(suppliedCohesion.primaryWorld,120);
  const connected = freshRoute.length && text(suppliedCohesion.causalRule,180) && (!declaredWorld || declaredWorld === text(primaryWorld,120)) && (
    latestStep.includes('→') ? latestStep.split(/\s*→\s*/u)[0] === text(origin,120) :
      freshRoute.includes(text(origin,120)) || latestStep.startsWith(text(primaryWorld,120)) ||
        (declaredWorld === text(primaryWorld,120) && freshRoute.length >= 2)
  );
  const routeDestination = latestStep.split(/\s*→\s*/u).at(-1);
  const realm = text(connected ? routeDestination : prior.currentWorld || request.currentWorld || primaryWorld,120);
  if (!connected) cohesion.route = prior.cohesion.route;
  const discovery = text(result.doorwayDiscovery || result.heroState?.activeCliffhanger || authoritative?.lastCliffhanger || authoritative?.heroState.activeCliffhanger || prior.lastCliffhanger,240);
  const durablePrior = authoritative ? normalizeEverlastingHeroState(authoritative.heroState, { previous: prior.heroState, coreCanon }) : prior.heroState;
  const heroState=normalizeEverlastingHeroState({...candidateHero,chapterNumber:target,recentRealms:[realm],visitedRealms:union(candidateHero.visitedRealms,[realm]),usedSeedIds:union(candidateHero.usedSeedIds,[result.usedSeed?.seedId].filter(Boolean))},{previous:durablePrior,childName:child.name || request.name,age:child.age || request.age,chapterNumber:target,doorwayDiscovery:discovery,coreCanon});
  heroState.chapterNumber=target;
  const chapter={chapterNumber:target,summary:text(result.continuitySummary || authoritative?.recentChapters.at(-1)?.summary || heroState.continuitySummary,120),doorwayDiscovery:discovery,setting:realm};
  const recentChapters=normalizeRecentChapters([...prior.recentChapters,...(authoritative?.recentChapters || []),chapter]);
  const title = text(prior.title || authoritative?.title || result.title,180);
  return {...prior,coreDream:coreCanon.coreDream,coreCanon,heroState,currentWorld:realm,cohesion,chapterCount:target,recentChapters,storyPolicyVersion:result.storyPolicyVersion || authoritative?.storyPolicyVersion || DREAMBRAIN_POLICY_VERSION,
    rollingSummary:buildEverlastingRollingSummary(coreCanon,recentChapters),recentRealms:heroState.recentRealms,
    usedSeedIds:union(union(prior.usedSeedIds,authoritative?.usedSeedIds),heroState.usedSeedIds),recurringCharacters:union(union(prior.recurringCharacters,coreCanon.coreCompanions),cohesion.supportingCast.map(member=>member.character)),lastCliffhanger:discovery,title,paused:prior.paused,
    pendingChapter:{childId:prior.childId,childName:prior.childName,title,summary:chapter.summary,recurringCharacters:coreCanon.coreCompanions,chapterNumber:target},updatedAt:new Date().toISOString()};
}
