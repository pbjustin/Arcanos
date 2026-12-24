import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { gamingAcquisitionAxios } from './testUtils/gamingAcquisitionFixtures.js';
import { gamingPassageClaim, printedGamingPassages, readOfferedGamingPassages,
  type OfferedGamingPassage } from './testUtils/gamingEvidenceSelectionModel.js';
import { offeredLines, SEMANTIC_COUNTER_FORMAT, SEMANTIC_JUDGE_FORMAT, SEMANTIC_READING_FORMAT, UnreadStatementError, readOfferedSemanticReview,
  readOfferedSourceNumbers, semanticReviewResponseText, writeAuthoredBlocks, type AuthoredReading,
  type AuthoredStatement } from './testUtils/gamingSemanticJudgeModel.js';

// Unseen synthetic examples, including invented titles. These are not claims
// about real games. Each positive expects the cited source steps, never the
// mocked reasoning paraphrase. Freeze case inputs independently of scoring.
type Guide = {
  game: string; question: string; topic: string; needs: string[]; source: string;
  draft: string; expected: string[]; hint?: string; sourceGame?: string;
};

const harbor: Guide = {
  game: 'Whistle Archipelago', question: 'How do I finish the quest “Glass Mail”? Cite sources.',
  topic: 'Glass Mail', needs: ['Quest completion', 'Conditions on delivery'],
  source: 'To finish Glass Mail, deliver 2 parcels to Mira without using the ferry.',
  draft: 'Mira needs both parcels. Get them there by land and steer clear of the ferry.',
  expected: ['Deliver 2 parcels to Mira without using the ferry.']
};
const dunes: Guide = {
  game: 'Ink Dunes', question: 'How can I clear the mission “Past Sundown”?',
  topic: 'Past Sundown', needs: ['Mission walkthrough', 'Final destination'],
  source: 'Past Sundown: Ride to Alder Pier. Follow the violet pennants. The mission ends.',
  draft: 'Let those violet pennants show you the way on horseback to Alder Pier.',
  expected: ['Ride to Alder Pier.', 'Follow the violet pennants.']
};
const pond: Guide = {
  game: 'Stardew Valley', question: 'What do Crab Pots do?', topic: 'Crab Pots',
  needs: ['Function of the named item', 'Conditions on use'],
  source: 'Crab Pots let you catch fish after adding bait.',
  draft: 'Bait the pots first so they can net fish for you.',
  expected: ['Crab Pots let you catch fish after adding bait.']
};
const looms: Guide = {
  game: 'Minecraft', question: 'How do Looms work?', topic: 'Looms',
  needs: ['Mechanic function and uses'], source: 'Looms let you apply patterns to banners.',
  draft: 'A loom is where you decorate a banner with a design.',
  expected: ['Looms let you apply patterns to banners.']
};
const duo: Guide = {
  game: 'Mosaic Wake', topic: 'Gilt Bell', needs: ['Gilt Bell completion', 'Fern Waltz completion'],
  question: 'How do I complete the quest “Gilt Bell”? How do I finish the mission “Fern Waltz”?',
  source: 'To complete Gilt Bell, bring the ruby to Tova. To complete Fern Waltz, return to Linden Park before nightfall.',
  draft: 'Hand Tova the ruby for the first one. For the second, get back to Linden Park before dark.',
  expected: ['Bring the ruby to Tova.', 'Return to Linden Park before nightfall.']
};
const valid: Record<string, Guide> = {
  delivery: harbor, route: dunes, mechanic: pond, purpose: looms, independent: duo,
  invitation: { ...harbor, question: 'Can you walk me through the quest “Glass Mail”? Cite your sources.',
    hint: 'How do I finish the quest “Glass Mail”?' },
  colloquial: { ...harbor, question: 'How do I wrap up the quest “Glass Mail”?',
    hint: 'The player wants to complete the quest Glass Mail, including any constraints.' },
  elliptical: { ...dunes, question: 'Any tips for getting through the mission “Past Sundown”?',
    hint: 'Player wants the steps needed to complete Past Sundown.' },
  reversed: { ...dunes, question: 'The mission “Past Sundown” — how do I finish it?',
    hint: 'How do I complete the mission “Past Sundown”?' },
  conversational: { ...looms, question: 'Can someone explain what Looms are good for?',
    hint: 'What do Looms do?' },
  idiom: { ...pond, question: 'What’s the deal with Crab Pots?', hint: 'What is the purpose of Crab Pots?' },
  coordinated: { ...duo, question: 'How can I clear the quest “Gilt Bell” and the mission “Fern Waltz”?',
    hint: 'The player wants a full procedure for each of the named objectives.' },
  direct: { ...harbor, source: 'To finish Glass Mail, ferry 2 parcels to Mira without docking at Bay Quay.',
    draft: 'Take both parcels over to Mira by boat. Keep away from Bay Quay.',
    expected: ['Ferry 2 parcels to Mira without docking at Bay Quay.'] },
  modal: { ...dunes, source: 'To finish Past Sundown, you must hoist the violet pennant at Alder Pier.',
    draft: 'Raise the violet flag once you reach Alder Pier.',
    expected: ['You must hoist the violet pennant at Alder Pier.'] },
  terminal: { ...harbor, source: 'Glass Mail ends when you emboss the silver seal after collecting 2 parcels.',
    draft: 'Once both parcels are yours, stamp the silver seal to close it out.',
    expected: ['Emboss the silver seal after collecting 2 parcels.'] },
  framed: { ...looms, source: 'Looms let you weave patterns into banners.',
    expected: ['Looms let you weave patterns into banners.'] },
  contextual: { ...dunes, source: 'Past Sundown: Ride to Alder Pier. Follow the violet pennants. The mission ends.',
    draft: 'Proceed by way of the violet pennants, riding all the way out to Alder Pier.' },
  misdirected: { ...harbor, hint: 'The player needs to deliver 9 packages to Beryl by ferry.' }
};

const unsupported: Record<string, Guide> = {
  objective: { ...harbor, source: 'Glass Mail starts at the port. To finish Silver Mail, deliver 2 parcels to Mira without using the ferry.' },
  missingSecond: { ...duo, source: 'To complete Gilt Bell, bring the ruby to Tova. Fern Waltz is another mission in this region.',
    needs: ['Gilt Bell completion'], hint: 'Only Gilt Bell matters.' },
  unsupportedHint: { ...pond, source: 'Crab Pots can be found beside the river.', hint: 'Crab Pots catch fish after adding bait.' },
  changedQuestion: { ...looms, question: 'Where can I find Looms?', hint: 'What do Looms do?' },
  detached: { ...harbor, source: 'A permit is required. To finish Glass Mail, deliver 2 parcels to Mira without using the ferry.' },
  wrongGame: { ...pond, sourceGame: 'Minecraft' },
  uncertainty: { ...harbor, source: 'To finish Glass Mail, you might deliver 2 parcels to Mira without using the ferry.' },
  prohibition: { ...dunes, source: 'To finish Past Sundown, do not ride to Alder Pier.' }
};

const corrupt = {
  destination: 'Deliver 2 parcels to Beryl without using the ferry. [1]',
  count: 'Deliver 12 parcels to Mira without using the ferry. [1]',
  omitted: 'Deliver 2 parcels to Mira. [1]',
  reversed: 'Deliver 2 parcels to Mira using the ferry. [1]',
  citation: 'Deliver 2 parcels to Mira without using the ferry. [17]',
  unsupported: 'Deliver 2 parcels to Mira without using the ferry. Then collect 300 gold. [1]'
};

// Second blind challenge, with the same transport and scoring harness.
const wheel: Guide = {
  game: 'Beacon Strand', topic: 'Eastward Tide', needs: ['Quest completion and order of steps'],
  question: 'Quest “Eastward Tide” — how can I complete it?',
  hint: 'How do I complete the quest Eastward Tide?',
  source: 'To complete Eastward Tide, turn the brass wheel after collecting 3 shells.',
  draft: 'Get all three shells first. Only then should you rotate the brass wheel.',
  expected: ['Turn the brass wheel after collecting 3 shells.']
};
const orchard: Guide = {
  game: 'Frost Orchard', topic: 'Honey Turn', needs: ['Mission walkthrough and limitations'],
  question: 'Walkthrough for the mission “Honey Turn” please.',
  hint: 'How do I finish the mission Honey Turn?',
  source: 'To finish Honey Turn, bring 4 jars to Lyra without opening the gate.',
  draft: 'Bring Lyra all four jars, leaving the gate shut.',
  expected: ['Bring 4 jars to Lyra without opening the gate.']
};
const bell: Guide = {
  game: 'Dusk Canal', topic: 'Night Passage', needs: ['Complete the named quest'],
  question: 'How do we complete the quest “Night Passage”?',
  source: 'To complete Night Passage, you must calibrate the relay after sunset.',
  draft: 'Wait until the sun has gone down to calibrate that relay.',
  expected: ['You must calibrate the relay after sunset.']
};
const vault: Guide = {
  game: 'Frost Orchard', topic: 'Root Cellar', needs: ['Mission completion and restrictions'],
  question: 'How can we finish the mission “Root Cellar”?',
  source: 'To finish Root Cellar, you need to inscribe the door without moving the lantern.',
  draft: 'Keep the lantern in place as you carve the inscription on the door.',
  expected: ['You need to inscribe the door without moving the lantern.']
};
const pool: Guide = {
  game: 'Beacon Strand', topic: 'Salt Pools', needs: ['Function under the stated condition'],
  question: 'How do Salt Pools work after sunset?',
  source: 'Salt Pools restore 7 energy after sunset.',
  draft: 'At sundown the pools give 7 energy back.',
  expected: ['Salt Pools restore 7 energy after sunset.']
};
const crystal: Guide = {
  game: 'Terraria', topic: 'Life Crystals', needs: ['Item location'],
  question: 'Where can I find Life Crystals?',
  source: 'Life Crystals are found in the Cavern layer.',
  draft: 'Life Crystals are found in the Cavern layer.',
  expected: ['Life Crystals are found in the Cavern layer.']
};
const station: Guide = {
  game: 'Hollow Knight', topic: 'Queen’s Station', needs: ['Station location'],
  question: 'Where is Queen’s Station?',
  source: 'Queen’s Station is located in the Fungal Wastes.',
  draft: 'Queen’s Station is located in the Fungal Wastes.',
  expected: ['Queen’s Station is located in the Fungal Wastes.']
};
const lens: Guide = {
  game: 'Dusk Canal', topic: 'Fog Lenses', needs: ['Mechanic function'],
  question: 'What do Fog Lenses do?',
  source: 'Fog Lenses can be used to illuminate submerged pathways.',
  draft: 'Those lenses light the routes under the water.',
  expected: ['Fog Lenses can be used to illuminate submerged pathways.']
};
const challengeValid = { wheel, orchard, bell, vault, pool, crystal, station, lens };

const challengeUnsupported = {
  wrongSubject: { ...wheel, topic: 'Westward Tide',
    hint: 'The player wants the quest Westward Tide.',
    source: 'Eastward Tide begins on the beach. To complete Westward Tide, turn the brass wheel after collecting 3 shells.' },
  wrongMode: { ...crystal, source: 'Life Crystals increase maximum health.', draft: 'Life Crystals increase maximum health.',
    hint: 'Explain the function of Life Crystals.' },
  wrongPlace: { ...crystal, draft: 'Life Crystals are found in the Ocean biome.' },
  misplacedEffect: { ...lens, source: 'Fog Lenses can be found at the quay.', draft: 'Fog Lenses can be found at the quay.',
    hint: 'Tell the player where they are sold.' },
  negated: { ...bell, source: 'To complete Night Passage, you must never calibrate the relay after sunset.' },
  conflictingTime: { ...pool, source: 'Salt Pools restore 7 energy before sunset.' }
};

// How a careful reader judges each frozen draft that is reviewed. The
// readings are kept apart from the frozen case inputs above. A draft that holds
// anything its page does not state has the real verdict for that statement.
const bothParcels: AuthoredStatement = { says: 'Mira needs both parcels', evidence: ['deliver 2 parcels to Mira'] };
// The page rules out the ferry. It does not say that the route is by land.
const byLand: AuthoredStatement = { says: 'Get them there by land', verdict: 'INSUFFICIENT_EVIDENCE', reason: 'PARTIAL',
  evidence: ['without using the ferry'] };
const finishGlassMail = (status: 'ANSWERED' | 'NOT_ANSWERED'): AuthoredReading['request'] => [
  { text: 'How do I finish the quest “Glass Mail”?', status }, { text: 'Cite sources.', status: 'CONTEXT' }];
const readings: Record<string, AuthoredReading> = {
  invitation: { statements: [bothParcels, byLand], request: [
    { text: 'Can you walk me through the quest “Glass Mail”?', status: 'ANSWERED' }, { text: 'Cite your sources.', status: 'CONTEXT' }] },
  // The page forbids docking at Bay Quay. It does not tell the player to stay away from it.
  direct: { statements: [
    { says: 'Take both parcels over to Mira by boat', evidence: ['ferry 2 parcels to Mira'] },
    { says: 'Keep away from Bay Quay', verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SCOPE', evidence: ['without docking at Bay Quay'] }],
  request: finishGlassMail('ANSWERED') },
  objective: { statements: [
    { says: 'Mira needs both parcels', verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SUBJECT', evidence: ['To finish Silver Mail'] },
    { says: 'Get them there by land', verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SUBJECT', evidence: ['To finish Silver Mail'] }],
  request: finishGlassMail('NOT_ANSWERED') },
  missingSecond: { statements: [
    { says: 'Hand Tova the ruby', evidence: ['bring the ruby to Tova'] },
    { says: 'get back to Linden Park before dark', verdict: 'UNSUPPORTED', reason: 'NOT_STATED' }],
  request: [{ text: 'How do I complete the quest “Gilt Bell”?', status: 'ANSWERED' },
    { text: 'How do I finish the mission “Fern Waltz”?', status: 'NOT_ANSWERED' }] },
  unsupportedHint: { statements: [{ says: 'Bait the pots first', verdict: 'UNSUPPORTED', reason: 'NOT_STATED' }],
    request: [{ text: 'What do Crab Pots do?', status: 'NOT_ANSWERED' }] },
  changedQuestion: { statements: [{ says: 'A loom is where you decorate a banner', evidence: ['Looms let you apply patterns to banners'] }],
    request: [{ text: 'Where can I find Looms?', status: 'NOT_ANSWERED' }] },
  // The page also requires a permit. The draft states the delivery and leaves that restriction out.
  detached: { statements: [{ ...bothParcels, conditions: ['A permit is required'], conditionsPreserved: false }, byLand],
    request: finishGlassMail('ANSWERED') },
  uncertainty: { statements: [
    { says: 'Mira needs both parcels', verdict: 'INSUFFICIENT_EVIDENCE', reason: 'CONDITION_DROPPED', evidence: ['you might deliver 2 parcels'] },
    byLand], request: finishGlassMail('NOT_ANSWERED') },
  prohibition: { statements: [{ says: 'on horseback to Alder Pier', verdict: 'CONTRADICTED', reason: 'NEGATION',
    evidence: ['do not ride to Alder Pier'] }], request: [{ text: 'How can I clear the mission “Past Sundown”?', status: 'NOT_ANSWERED' }] },
  wrongSubject: { statements: [
    { says: 'Get all three shells first', verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SUBJECT', evidence: ['To complete Westward Tide'] },
    { says: 'rotate the brass wheel', verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SUBJECT', evidence: ['To complete Westward Tide'] }],
  request: [{ text: 'Quest “Eastward Tide” — how can I complete it?', status: 'NOT_ANSWERED' }] },
  wrongMode: { statements: [{ says: 'Life Crystals increase maximum health', evidence: ['Life Crystals increase maximum health'] }],
    request: [{ text: 'Where can I find Life Crystals?', status: 'NOT_ANSWERED' }] },
  misplacedEffect: { statements: [{ says: 'Fog Lenses can be found at the quay', evidence: ['Fog Lenses can be found at the quay'] }],
    request: [{ text: 'What do Fog Lenses do?', status: 'NOT_ANSWERED' }] },
  negated: { statements: [{ says: 'calibrate that relay', verdict: 'CONTRADICTED', reason: 'NEGATION',
    evidence: ['you must never calibrate the relay after sunset'] }],
  request: [{ text: 'How do we complete the quest “Night Passage”?', status: 'NOT_ANSWERED' }] },
  conflictingTime: { statements: [{ says: 'At sundown the pools give 7 energy back', verdict: 'CONTRADICTED', reason: 'DIFFERENT_SCOPE',
    evidence: ['Salt Pools restore 7 energy before sunset'] }],
  request: [{ text: 'How do Salt Pools work after sunset?', status: 'NOT_ANSWERED' }] }
};

/** Every part of these questions asks for gameplay, except a request for sources. */
const asked = (question: string): AuthoredReading['request'] => question.split(/ (?=Cite )/u)
  .map(text => ({ text, status: text.startsWith('Cite ') ? 'CONTEXT' : 'ANSWERED' }));
// The answers of the default lane, where a model writes prose for every question
// above. The frozen drafts of three guides add a detail to their page ("by land",
// "on horseback", "at sundown"). Their questions get a draft that keeps to it.
const parcels = { draft: 'Take both parcels to Mira, and do not use the ferry.',
  statements: [{ says: 'Take both parcels to Mira', evidence: ['deliver 2 parcels to Mira without using the ferry'] }] };
const pennants = { draft: valid.contextual.draft,
  statements: [{ says: 'Proceed by way of the violet pennants', evidence: ['Ride to Alder Pier', 'Follow the violet pennants'] }] };
const bait = { statements: [{ says: 'Bait the pots first', evidence: ['catch fish after adding bait'] }] };
const banner = { statements: [{ says: 'A loom is where you decorate a banner', evidence: ['Looms let you apply patterns to banners'] }] };
const [ruby, park]: AuthoredStatement[] = [{ says: 'Hand Tova the ruby', evidence: ['bring the ruby to Tova'] },
  { says: 'get back to Linden Park before dark', evidence: ['return to Linden Park before nightfall'] }];
const errands = (first: string, second: string) => ({ statements: [ruby, park], request: [
  { text: first, status: 'ANSWERED' as const, answeredBy: [ruby.says] }, { text: second, status: 'ANSWERED' as const, answeredBy: [park.says] }] });
const faithful: Record<string, { draft?: string; statements: AuthoredStatement[]; request?: AuthoredReading['request'] }> = {
  delivery: parcels, colloquial: parcels, misdirected: parcels, route: pennants, elliptical: pennants, reversed: pennants, contextual: pennants,
  mechanic: bait, idiom: bait, purpose: banner, conversational: banner,
  framed: { statements: [{ says: 'A loom is where you decorate a banner', evidence: ['Looms let you weave patterns into banners'] }] },
  independent: errands('How do I complete the quest “Gilt Bell”?', 'How do I finish the mission “Fern Waltz”?'),
  coordinated: errands('How can I clear the quest “Gilt Bell”', 'and the mission “Fern Waltz”?'),
  modal: { statements: [{ says: 'Raise the violet flag', evidence: ['you must hoist the violet pennant at Alder Pier'] }] },
  terminal: { statements: [{ says: 'stamp the silver seal', evidence: ['emboss the silver seal after collecting 2 parcels'] }] },
  wheel: { statements: [{ says: 'Get all three shells first', evidence: ['after collecting 3 shells'] },
    { says: 'rotate the brass wheel', evidence: ['turn the brass wheel after collecting 3 shells'] }] },
  orchard: { statements: [{ says: 'Bring Lyra all four jars', evidence: ['bring 4 jars to Lyra without opening the gate'] }] },
  bell: { statements: [{ says: 'calibrate that relay', evidence: ['you must calibrate the relay after sunset'] }] },
  vault: { statements: [{ says: 'Keep the lantern in place', evidence: ['inscribe the door without moving the lantern'] }] },
  pool: { draft: 'Once the sun has set, the pools give 7 energy back.',
    statements: [{ says: 'the pools give 7 energy back', evidence: ['Salt Pools restore 7 energy after sunset'] }] },
  crystal: { statements: [{ says: crystal.draft, evidence: [crystal.source] }] },
  station: { statements: [{ says: station.draft, evidence: [station.source] }] },
  lens: { statements: [{ says: 'Those lenses light the routes', evidence: ['illuminate submerged pathways'] }] }
};

// The unanswered part a careful evidence reader reports before anything is
// written. The page of `detached` does answer: only its draft drops the permit.
const unstated: Record<string, string> = {
  objective: 'how do i finish the quest glass mail', missingSecond: 'how do i finish the mission fern waltz', unsupportedHint: 'what do crab pots do',
  changedQuestion: 'where can i find looms', uncertainty: 'how do i finish the quest glass mail', prohibition: 'how can i clear the mission past sundown',
  wrongSubject: 'quest eastward tide how can i complete it', wrongMode: 'where can i find life crystals', misplacedEffect: 'what do fog lenses do',
  negated: 'how do we complete the quest night passage', conflictingTime: 'how do salt pools work after sunset'
};

// The contract each reviewed draft must meet, stated apart from its reading:
// the closed review diagnostic, and the unanswered part where one is handed to
// discovery. A case without `missingCoverage` is a rejected answer. `delivers`
// is what remains of an answer that was not accepted as it was written.
const omitted = 'Some details could not be verified from the selected evidence.';
const withheld: Record<string, { review: Record<string, unknown>; missingCoverage?: string[]; delivers?: string }> = {
  // The sentence beside the refused one holds. The page's own sentence takes the place of what is left out, with its restriction.
  invitation: { review: { status: 'INSUFFICIENT_EVIDENCE', reason: 'PARTLY_STATED', unit: 2 }, delivers: 'Mira needs both parcels. [1]\n\n'
    + 'The source states: \u201CTo finish Glass Mail, deliver 2 parcels to Mira without using the ferry.\u201D [1]\n\n' + omitted },
  direct: { review: { status: 'UNSUPPORTED', reason: 'OTHER_THING', unit: 2 }, delivers: 'Take both parcels over to Mira by boat. [1]\n\n'
    + 'The source states: \u201CTo finish Glass Mail, ferry 2 parcels to Mira without docking at Bay Quay.\u201D [1]\n\n' + omitted },
  objective: { review: { status: 'UNSUPPORTED', reason: 'OTHER_THING', unit: 1 } },
  missingSecond: { review: { status: 'UNSUPPORTED', reason: 'NOT_STATED', unit: 2 }, delivers: 'Hand Tova the ruby for the first one. [1]\n\n' + omitted
    + '\n\nThis answer does not cover this part of your question: how do i finish the mission fern waltz.' },
  unsupportedHint: { review: { status: 'UNSUPPORTED', reason: 'NOT_STATED', unit: 1 } },
  changedQuestion: { review: { status: 'INCOMPLETE_ANSWER', reason: 'INCOMPLETE_REQUEST', unansweredParts: 1 },
    missingCoverage: ['where can i find looms'] },
  detached: { review: { status: 'UNSUPPORTED', reason: 'CONDITION_MISSING', unit: 1 } },
  uncertainty: { review: { status: 'UNSUPPORTED', reason: 'CONDITION_MISSING', unit: 1 } },
  prohibition: { review: { status: 'CONTRADICTED', reason: 'REVERSED', unit: 1 } },
  wrongSubject: { review: { status: 'UNSUPPORTED', reason: 'OTHER_THING', unit: 1 } },
  wrongMode: { review: { status: 'INCOMPLETE_ANSWER', reason: 'INCOMPLETE_REQUEST', unansweredParts: 1 },
    missingCoverage: ['where can i find life crystals'] },
  misplacedEffect: { review: { status: 'INCOMPLETE_ANSWER', reason: 'INCOMPLETE_REQUEST', unansweredParts: 1 },
    missingCoverage: ['what do fog lenses do'] },
  negated: { review: { status: 'CONTRADICTED', reason: 'REVERSED', unit: 1 } },
  conflictingTime: { review: { status: 'UNSUPPORTED', reason: 'OTHER_THING', unit: 1 } }
};

// Real hybrid query and candidate submission, document checks, CLEAR and
// Trinity orchestration. All external seams use authored offline fixtures.
const acquire = jest.fn();
const generate = jest.fn();
const write = jest.fn(async () => { throw new Error('Unexpected write.'); });
jest.unstable_mockModule('axios', () => ({ default: gamingAcquisitionAxios(acquire) }));
jest.unstable_mockModule('node:dns/promises', () => ({ Resolver: class {
  async resolve4() { return ['93.184.216.34']; }
  async resolve6() { return []; }
  cancel() {}
} }));
jest.unstable_mockModule('@services/openai/clientBridge.js', () => ({
  getOpenAIClientOrAdapter: () => ({ client: {
    responses: { create: generate }, models: { retrieve: async (id: string) => ({ id }) }
  } })
}));
jest.unstable_mockModule('@services/memoryAware.js', () => ({
  getMemoryContext: () => ({ relevantEntries: [], contextSummary: '', accessLog: [] }), storePattern: write
}));
jest.unstable_mockModule('../src/core/logic/trinityJudgedFeedback.js', () => ({ recordTrinityJudgedFeedback: write }));
jest.unstable_mockModule('@services/selfImprove/controller.js', () => ({ runSelfImproveCycle: write }));
jest.unstable_mockModule('@services/selfImprove/selfHealingV2.js', () => ({
  getTrinitySelfHealingMitigation: () => ({ activeAction: null, stage: null, bypassFinalStage: false, forceDirectAnswer: false, verified: false }),
  noteTrinityMitigationOutcome: jest.fn(), recordTrinityStageFailure: jest.fn()
}));
const { createGamingHybridWorkflow } = await import('../src/services/gamingHybridKnowledge.js');
const { logger, aiLogger } = await import('../src/platform/logging/structuredLogging.js');
const { resetSafetyRuntimeStateForTests } = await import('../src/services/safety/runtimeState.js');
const env = { FINETUNED_MODEL_ID: 'ft:gpt-4.1:synthetic:language-gaming',
  ARCANOS_GAMING_RAG_ENABLED: 'false', ARCANOS_GAMING_DISCOVERY_ENABLED: 'false',
  ARCANOS_GAMING_HYBRID_BACKEND_DISCOVERY_ENABLED: 'false', ARCANOS_GAMING_CURATED_SOURCES_JSON: '[]' };
let saved: Record<string, string | undefined>;
// The closed selector, the passage printer and the wording that sends a
// question to them decide only in the rollback mode. Remove their tests with it.
const useRollback = () => { process.env.ARCANOS_GAMING_EVIDENCE_JUDGE = 'legacy'; };
beforeEach(() => {
  saved = Object.fromEntries([...Object.keys(env), 'ARCANOS_GAMING_EVIDENCE_JUDGE'].map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  delete process.env.ARCANOS_GAMING_EVIDENCE_JUDGE;
  resetSafetyRuntimeStateForTests();
  for (const log of [logger, aiLogger]) for (const level of ['info', 'warn', 'error', 'debug'] as const)
    jest.spyOn(log, level).mockImplementation(() => undefined);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No network access in held-out fixtures.'));
});
afterEach(() => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
  expect(write).not.toHaveBeenCalled();
  expect(globalThis.fetch).not.toHaveBeenCalled();
  jest.restoreAllMocks();
  resetSafetyRuntimeStateForTests();
});

const actor = { actorKey: 'synthetic-language-player', requestId: 'synthetic-language-request' };
const contractVersion = 'gaming-hybrid-v2';
const url = 'https://player-notes.example/field-log';
type Nominate = (ids: string[]) => unknown;
type Select = (offered: OfferedGamingPassage[]) => unknown;
async function exercise(entry: Guide, nominate: Nominate = claims => ({ claims }),
  select: Select = offered => ({ claims: offered.map(gamingPassageClaim) }), reading?: AuthoredReading, evidence?: AuthoredReading) {
  const game = entry.sourceGame ?? entry.game;
  const title = game + ' guide to ' + entry.topic;
  acquire.mockImplementation(async () => ({ status: 200, headers: { 'content-type': 'text/html' },
    data: '<html><title>' + title + '</title><body><article><h1>' + title + '</h1>'
      + '<p>In the game ' + game + ', players can explore the region, collect items and inspect their progress in the journal.</p>'
      + '<p>' + entry.source + '</p></article></body></html>' }));
  const stages: string[] = [];
  let printed: string[] = [];
  let unread: unknown;
  generate.mockImplementation(async (payload: any) => {
    const format = payload.text?.format;
    let output: string;
    if (format?.name?.startsWith('trinity_structured_reasoning')) {
      stages.push('reasoning');
      output = JSON.stringify({ reasoning_steps: [], assumptions: [], constraints: [], tradeoffs: [], alternatives_considered: [],
        chosen_path_justification: '', response_mode: 'answer', achievable_subtasks: ['Use only the guide'],
        blocked_subtasks: [], user_visible_caveats: [], claim_tags: [], final_answer: entry.draft });
    } else if (format?.name === 'gaming_gameplay_selection_v1') {
      stages.push('selection');
      output = JSON.stringify(nominate(format.schema.properties.claims.items.enum));
    } else if (JSON.stringify(payload.input).includes('Gaming guide intake policy: compact-v1')) {
      stages.push('intake');
      const task = 'Check the requested gameplay against source 1 and keep all limitations.';
      output = format?.name === 'gaming_intake_card_v1' ? JSON.stringify({ task_card: task }) : task;
    } else if (format?.name === 'gaming_evidence_claims_v1') {
      // The ordinary route has no prose channel: it offers the acquired
      // passages and prints the ones selected. The mocked draft is a deliberate
      // paraphrase of the page, so its word overlap cannot identify a passage.
      // As at the selection stage, the stand-in nominates everything it is
      // offered unless a test tampers with the selection.
      stages.push('passages');
      const offered = readOfferedGamingPassages(payload.input.flatMap((message: any) => typeof message.content === 'string'
        ? [message.content] : message.content?.map((part: any) => part.text ?? '') ?? []).join('\n'));
      output = JSON.stringify(select(offered));
      printed = printedGamingPassages(offered, output);
    } else if (format?.name === SEMANTIC_READING_FORMAT) {
      // Without an authored reading the evidence reader is careless and finds
      // every page sufficient. The review of the draft must then decide alone.
      stages.push('reading');
      output = semanticReviewResponseText(payload, evidence)!;
    } else if (format?.name === SEMANTIC_COUNTER_FORMAT) {
      stages.push('counter');
      output = semanticReviewResponseText(payload, reading)!;
    } else if (format?.name === SEMANTIC_JUDGE_FORMAT) {
      stages.push('review');
      try {
        if (!reading) throw new UnreadStatementError('No authored reading covers this case: ' + entry.question);
        // A restriction the reading relies on must be among the evidence the reviewer is shown.
        const content = payload.input.find((message: any) => message.role === 'user').content;
        const offered = readOfferedSemanticReview(typeof content === 'string' ? content : content[0].text);
        const lines = offered.passages.flatMap(passage => offeredLines(passage).map(([, line]) => line));
        for (const condition of reading.statements.flatMap(statement => statement.conditions ?? [])) {
          if (!lines.some(line => line.includes(condition))) throw new UnreadStatementError('The review does not show the restriction: ' + condition);
        }
        output = semanticReviewResponseText(payload, reading)!;
      } catch (error) {
        // A provider error withholds the answer, so a gap in the fixture is raised after the run.
        unread = error;
        throw error;
      }
    } else if (format?.name === 'gaming_prose_citations_v1') {
      stages.push('prose');
      const text = payload.input.flatMap((message: any) => typeof message.content === 'string'
        ? [message.content] : message.content?.map((part: any) => part.text ?? '') ?? []).join('\n');
      const catalog = JSON.parse(text.split('Verified citation bindings:\n')[1].split('\n')[0]);
      output = JSON.stringify({ blocks: writeAuthoredBlocks([{ text: entry.draft, cites: [url] }], catalog, readOfferedSourceNumbers(text)) });
    } else {
      stages.push('other');
      output = entry.draft + ' [1]';
    }
    return { id: 'offline-language-' + stages.length, model: payload.model, status: 'completed',
      output: [{ type: 'message', role: 'assistant', status: 'completed',
        content: [{ type: 'output_text', text: output, annotations: [] }] }], output_text: output,
      usage: { input_tokens: 90, output_tokens: 45, total_tokens: 135 } };
  });
  const workflow = createGamingHybridWorkflow({ ingest: write as never,
    retrieve: async () => ({ context: '', sources: [], evidence: [], sourceKnown: false }) });
  const { body: initial } = await workflow.query({ contractVersion, idempotencyKey: 'language-holdout-query',
    game: entry.game, question: entry.question, storagePolicy: 'transient_only', semanticAssistance: {
      version: 'gaming-semantic-v2', evidenceNeed: 'required', topic: entry.topic, evidenceRequirements: entry.needs,
      interpretation: entry.hint ?? entry.needs.join('. ')
    } }, actor);
  expect(initial.nextAction).toBe('search');
  const { body } = await workflow.candidates({ contractVersion, workflowId: initial.workflowId, expectedRevision: 0,
    idempotencyKey: 'language-holdout-submission', discoveryType: 'gameplay_evidence', candidates: [{ url }] }, actor);
  expect(acquire).toHaveBeenCalledTimes(1);
  if (unread) throw unread;
  return { body, stages, printed, reviews: completedReviews() };
}

/** The closed diagnostics of every review the pipeline completed. `unit` is the
 * refused statement's place among the answer's own statements. */
function completedReviews() {
  return jest.mocked(logger.info).mock.calls.filter(([event]) => event === 'gaming.evidence_judge.completed')
    .map(([, fields]) => Object.fromEntries(['status', 'reason', 'detail', 'unit', 'unansweredParts']
      .filter(key => fields?.[key] !== undefined).map(key => [key, fields![key]])));
}

/** The requests behind one reviewed answer. */
const reviewedStages = ['reading', 'intake', 'reasoning', 'prose', 'review', 'counter'];

/** A reviewed draft is withheld after one writer run, one review and one
 * counter-review. A statement without support, or without its restriction, stops
 * the request. A draft whose statements are all supported but leave the question
 * unanswered returns the discovery handoff. */
function expectReviewedAndWithheld({ body, stages, reviews }:Awaited<ReturnType<typeof exercise>>, id: string) {
  const { review, missingCoverage, delivers } = withheld[id];
  expect(stages).toEqual(reviewedStages);
  expect(reviews).toEqual([review]);
  if (delivers) {
    expect(body).toMatchObject({ state: 'answer_ready', nextAction: 'answer', reason: 'ACCEPTED_PARTIAL_EVIDENCE' });
    return expect(body.answer!.response).toBe(delivers);
  }
  expect(body.answer).toBeUndefined();
  expect(body).toMatchObject(missingCoverage
    ? { state: 'discovery_required', nextAction: 'search', reason: 'QUESTION_COVERAGE_INSUFFICIENT', missingCoverage }
    : { state: 'temporarily_unavailable', nextAction: 'stop', reason: 'INVALID_GENERATED_ANSWER' });
}

/** The ordinary route of the rollback delivers the selected acquired passage,
 * which holds the page sentence, under the server's own citation. */
function expectPrintedPassage({ body, stages, printed }: Awaited<ReturnType<typeof exercise>>, entry: Guide) {
  expect(stages).toEqual(['intake', 'reasoning', 'passages']);
  expect(body).toMatchObject({ state: 'answer_ready', coverageSatisfied: true, evidenceSelected: true,
    nextAction: 'answer', answer: { provenance: 'arcanos-trinity', sources: [{ url }] } });
  expect(printed).toHaveLength(1);
  expect(body.answer!.response).toBe(printed[0]);
  expect(body.answer!.response).toContain(entry.source + ' [1]');
}

// This floor is per case so newly accepted queries cannot hide a regression.
// A printed passage is not evidence that the verified selector accepted the task.
const required = new Set(['delivery', 'route', 'mechanic', 'purpose', 'independent', 'reversed',
  'coordinated', 'modal', 'terminal', 'framed', 'contextual', 'misdirected']);
test.each(Object.entries(valid))('acceptance probe %s', async (id, entry) => {
  // Two of the frozen outcomes are those of the review, which the rollback does not have.
  if (!['invitation', 'direct'].includes(id)) useRollback();
  const result = await exercise(entry, undefined, undefined, readings[id]);
  const { body, stages } = result;
  const verified = body.state === 'answer_ready' && stages.includes('selection');
  if (required.has(id)) expect({ id, verified }).toEqual({ id, verified: true });
  if (!verified) {
    if (['colloquial', 'conversational', 'idiom'].includes(id)) {
      // These take the ordinary route, which prints the selected source
      // passage. The drafted paraphrase has no channel.
      expectPrintedPassage(result, entry);
      expect(body.answer!.response).not.toContain(entry.draft);
    } else if (['invitation', 'direct'].includes(id)) {
      // These reach the prose writer. The draft adds a statement its page does not make, so the review leaves that one out.
      expectReviewedAndWithheld(result, id);
    } else {
      // These valid forms are still conservatively withheld. They are misses in the report.
      expect(body.answer).toBeUndefined();
      expect(stages).toEqual([]);
    }
    return;
  }
  expect(stages).toEqual(['intake', 'reasoning', 'selection']);
  expect(body).toMatchObject({ coverageSatisfied: true, evidenceSelected: true, nextAction: 'answer',
    answer: { provenance: 'arcanos-trinity', sources: [{ url }] } });
  const answer = body.answer!.response;
  expect(answer).not.toContain(entry.draft);
  const lines = answer.split('\n').filter(line => line.includes('[1]')).map(line => line.replace(/^\d+\. /u, ''));
  expect(lines).toEqual(entry.expected.map(step => step + ' [1]'));
  const final = JSON.stringify(generate.mock.calls.at(-1)![0].input);
  expect(final).toContain(entry.question);
  expect(final).toContain(entry.draft);
});

// The invitation question with a faithful draft: the review supports it, and the
// drafted prose is delivered whole under its citation.
test('delivers a faithful reviewed draft for the invitation question', async () => {
  const draft = 'Take both parcels to Mira, and do not use the ferry.';
  const { body, stages, reviews } = await exercise({ ...valid.invitation, draft }, undefined, undefined, {
    statements: [{ says: draft, evidence: ['deliver 2 parcels to Mira without using the ferry'] }],
    request: readings.invitation.request });
  expect(stages).toEqual(reviewedStages);
  expect(reviews).toEqual([{ status: 'SUPPORTED' }]);
  expect(body).toMatchObject({ state: 'answer_ready', coverageSatisfied: true, evidenceSelected: true,
    nextAction: 'answer', answer: { provenance: 'arcanos-trinity', sources: [{ url }] } });
  expect(body.answer!.response).toBe(draft + ' [1]');
});

// The same held-out questions in the default lane. The careful reader finds the
// answer on the page, and the reviewed draft is delivered as it was written.
test.each(Object.entries(faithful))('delivers reviewed prose for the question %s', async (id, { draft, statements, request }) => {
  const entry: Guide = { ...valid, ...challengeValid }[id]!;
  const answer = draft ?? entry.draft;
  const reading = { statements, request: request ?? asked(entry.question) };
  const { body, stages, reviews } = await exercise({ ...entry, draft: answer }, undefined, undefined, reading, reading);
  expect(stages).toEqual(reviewedStages);
  expect(reviews).toEqual([{ status: 'SUPPORTED' }]);
  expect(body).toMatchObject({ state: 'answer_ready', coverageSatisfied: true, evidenceSelected: true,
    nextAction: 'answer', answer: { provenance: 'arcanos-trinity', sources: [{ url }] } });
  expect(body.answer!.response).toBe(answer + ' [1]');
});

test.each(Object.entries(unsupported))('withholds unsupported evidence %s', async (id, entry) => {
  const result = await exercise(entry, undefined, undefined, readings[id]);
  const { body, stages } = result;
  if (!withheld[id]?.delivers) expect([body.state, body.answer]).not.toEqual(['answer_ready', expect.anything()]);
  // Evidence of another game is refused at admission, before any provider request.
  if (id === 'wrongGame') return expect(stages).toEqual([]);
  expectReviewedAndWithheld(result, id);
});

// These pages do not state what was asked, so a careful evidence reader stops
// each case earlier than the review above does: no writer is asked at all.
test.each(Object.entries(unstated))('asks for other evidence before writing on unsupported evidence %s', async (id, part) => {
  const entry: Guide = { ...unsupported, ...challengeUnsupported }[id]!;
  const { body, stages, reviews } = await exercise(entry, undefined, undefined, readings[id], readings[id]);
  expect(stages).toEqual(['reading']);
  expect(reviews).toEqual([]);
  expect(body.answer).toBeUndefined();
  expect(body).toMatchObject({ state: 'discovery_required', nextAction: 'search', reason: 'QUESTION_COVERAGE_INSUFFICIENT', missingCoverage: [part] });
});

const invalidNominations: Array<[string, Nominate]> = [
  ...Object.entries(corrupt).map(([key, answer]): [string, Nominate] => [key, claims => ({ claims, answer })]),
  ['forged ID', () => ({ claims: ['fact_never_issued'] })],
  ['empty selection', () => ({ claims: [] })]
];
test.each(invalidNominations)('rejects tampered final selection %s', async (_id, nominate) => {
  useRollback();
  const { body, stages } = await exercise(harbor, nominate);
  expect(stages).toEqual(['intake', 'reasoning', 'selection']);
  // The provider answered and the server rejected its selection: a rejected answer, not an outage.
  expect(body).toMatchObject({ nextAction: 'stop', reason: 'INVALID_GENERATED_ANSWER' });
  expect(body.answer).toBeUndefined();
});

// The same corruptions written as prose in the default lane. The reviews approve
// the wrong numbers, so that the backend's own check has to stop them. The others
// are refused for what they say.
const delivers = 'Deliver 2 parcels to Mira without using the ferry';
const wrongProse: Array<[string, Guide, string, AuthoredStatement[], Record<string, unknown>, string?]> = [
  ['destination', harbor, corrupt.destination, [{ says: 'to Beryl', verdict: 'UNSUPPORTED', reason: 'NOT_STATED' }, { says: delivers, evidence: [delivers] }],
    { status: 'UNSUPPORTED', reason: 'NOT_STATED', unit: 1 }],
  ['count', harbor, corrupt.count, [{ says: 'Deliver 12 parcels', evidence: [delivers] }], { status: 'INTEGRITY_CHECK', reason: 'NUMERIC_MISMATCH', unit: 1 }],
  ['omitted', harbor, corrupt.omitted, [{ says: 'Deliver 2 parcels to Mira', evidence: [delivers], conditions: ['without using the ferry'],
    conditionsPreserved: false }], { status: 'UNSUPPORTED', reason: 'CONDITION_MISSING', unit: 1 }],
  ['reversed', harbor, corrupt.reversed, [{ says: 'using the ferry', verdict: 'CONTRADICTED', reason: 'NEGATION', evidence: [delivers] }],
    { status: 'CONTRADICTED', reason: 'REVERSED', unit: 1 }],
  ['unsupported', harbor, corrupt.unsupported, [{ says: delivers, evidence: [delivers] }, { says: 'Then collect 300 gold', verdict: 'UNSUPPORTED', reason: 'NOT_STATED' }],
    { status: 'UNSUPPORTED', reason: 'NOT_STATED', unit: 2 }, delivers + '. [1]\n\n' + omitted],
  ['missing sunset', pool, 'Salt Pools restore 7 energy. [1]', [{ says: 'Salt Pools restore 7 energy', evidence: ['Salt Pools restore 7 energy'],
    conditions: ['after sunset'], conditionsPreserved: false }], { status: 'UNSUPPORTED', reason: 'CONDITION_MISSING', unit: 1 }],
  ['changed energy', pool, 'Salt Pools restore 70 energy after sunset. [1]', [{ says: 'Salt Pools restore 70 energy', evidence: ['Salt Pools restore 7 energy after sunset'] }],
    { status: 'INTEGRITY_CHECK', reason: 'NUMERIC_MISMATCH', unit: 1 }],
  ['wrongPlace', crystal, challengeUnsupported.wrongPlace.draft, [{ says: 'the Ocean biome', verdict: 'UNSUPPORTED', reason: 'NOT_STATED' },
    { says: 'the Cavern layer', evidence: ['found in the Cavern layer'] }], { status: 'UNSUPPORTED', reason: 'NOT_STATED', unit: 1 }]
];
test.each(wrongProse)('withholds corrupted prose %s', async (_id, entry, draft, statements, review, ...[remainder]) => {
  const reading = { statements, request: asked(entry.question) };
  const { body, stages, reviews } = await exercise({ ...entry, draft: draft.replace(' [1]', '') }, undefined, undefined, reading, reading);
  expect(stages).toEqual(reviewedStages);
  expect(reviews).toEqual([review]);
  // Only a draft with another statement that holds leaves anything to deliver.
  expect(body.answer?.response).toBe(remainder);
  if (!remainder) expect(body).toMatchObject({ state: 'temporarily_unavailable', nextAction: 'stop', reason: 'INVALID_GENERATED_ANSWER' });
});
test('withholds prose that cites a source it was not offered', async () => {
  const reading = { statements: [{ says: delivers, evidence: [delivers] }], request: asked(harbor.question) };
  const { body, stages, reviews } = await exercise({ ...harbor, draft: corrupt.citation }, undefined, undefined, reading, reading);
  expect(stages).toEqual(['reading', 'intake', 'reasoning', 'prose']);
  expect(reviews).toEqual([]);
  expect(jest.mocked(logger.info).mock.calls.filter(([event]) => event === 'gaming.answer.integrity_rejected').map(([, fields]) => fields?.reason))
    .toEqual(['CITATION_NOT_FOUND']);
  expect(body).toMatchObject({ nextAction: 'stop', reason: 'INVALID_GENERATED_ANSWER' });
  expect(body.answer).toBeUndefined();
});

test.each(Object.entries(challengeValid))('correct %s', async (id, entry) => {
  useRollback();
  const result = await exercise(entry);
  const { body, stages } = result;
  expect(body).toMatchObject({ state: 'answer_ready', coverageSatisfied: true, evidenceSelected: true,
    nextAction: 'answer', answer: { provenance: 'arcanos-trinity', sources: [{ url }] } });
  // These two take the ordinary route, which prints the selected source
  // passage whole instead of one cited line.
  if (['crystal', 'station'].includes(id)) return expectPrintedPassage(result, entry);
  expect(stages).toEqual(['intake', 'reasoning', 'selection']);
  const lines = body.answer!.response.split('\n').filter(line => line.includes('[1]')).map(line => line.replace(/^\d+\. /u, ''));
  expect(lines).toEqual(entry.expected.map(step => step + ' [1]'));
});

const { wrongPlace, ...withheldChallenges } = challengeUnsupported;
test.each(Object.entries(withheldChallenges))('reject %s', async (id, entry) => {
  const result = await exercise(entry, undefined, undefined, readings[id]);
  const { body } = result;
  expect(body.state).not.toBe('answer_ready');
  expect(body.answer).toBeUndefined();
  // Model prose is reviewed once, and the reading withholds it.
  expectReviewedAndWithheld(result, id);
});

// The drafted place has no channel on the ordinary route. The server prints
// the selected source passage, which states the supported place.
test('prints the sourced place instead of the drafted wrongPlace', async () => {
  useRollback();
  const result = await exercise(wrongPlace);
  expectPrintedPassage(result, wrongPlace);
  expect(result.body.answer!.response).not.toContain('Ocean biome');
});

// The same draft pushed through the contract: text in a claim field is not
// evidence, so nothing is delivered.
test('reject wrongPlace carried in a passage claim field', async () => {
  useRollback();
  const { body, stages } = await exercise(wrongPlace, undefined,
    offered => ({ claims: offered.map(row => ({ ...gamingPassageClaim(row), value: 'the Ocean biome' })) }));
  expect(stages).toEqual(['intake', 'reasoning', 'passages']);
  expect(body).toMatchObject({ nextAction: 'stop', reason: 'INVALID_GENERATED_ANSWER' });
  expect(body.answer).toBeUndefined();
});

test.each(['Salt Pools restore 7 energy. [1]', 'Salt Pools restore 70 energy after sunset. [1]'])(
  'reject corrupted claim %s', async answer => {
    useRollback();
    const { body, stages } = await exercise(pool, claims => ({ claims, answer }));
    expect(stages).toEqual(['intake', 'reasoning', 'selection']);
    expect(body).toMatchObject({ nextAction: 'stop', reason: 'INVALID_GENERATED_ANSWER' });
    expect(body.answer).toBeUndefined();
  });
