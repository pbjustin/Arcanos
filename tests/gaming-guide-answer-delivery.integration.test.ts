import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import express from 'express';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import request from 'supertest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { extractLivePreviewNumericCitations } from '../scripts/live-pr-preview-verifier.mjs';
import { readBehavioralAdapter, readBehavioralRuntime, verifyBehavioralCorpus } from '../scripts/evaluation/behavioral.mjs';
import { digest } from '../scripts/evaluation/evaluation.mjs';
import { gamingAcquisitionAxios } from './testUtils/gamingAcquisitionFixtures.js';
import { gamingBehavioralReadings, readBehavioralAnswer } from './testUtils/gamingBehavioralReadings.js';
import { gamingGeneralizationCases } from './testUtils/gamingGeneralizationFixtures.js';
import { readOfferedGamingParts, selectDraftedGamingPassages, unstatedDraftedGamingParts, type OfferedGamingPart } from './testUtils/gamingEvidenceSelectionModel.js';
import { SEMANTIC_AUDIT_FORMATS, SEMANTIC_COUNTER_FORMAT, SEMANTIC_JUDGE_FORMAT, SEMANTIC_READING_FORMAT, answerStatements, readOfferedSemanticReading,
  readOfferedSemanticReview, semanticReviewResponseText, type AuthoredReading, type AuthoredRequestPart, type AuthoredStatement,
  type OfferedCounterReview } from './testUtils/gamingSemanticJudgeModel.js';
import {
  colonisationReasoningTasks, colonisationRequest, installedColonisationAnswer, isolatedColonisationAnswer,
  latestLiveColonisationAnswer, malformedColonisationCapabilityParagraph, numberedLiveColonisationAnswer
} from './testUtils/gamingPresentationRegressionFixture.js';
import type { GamingHybridResponse } from '../src/shared/gaming/gamingHybridContract.js';

// Guide-delivery, authored SYNTHETIC material. These fixtures make no claim that the
// fabricated publisher pages exist or that model/gameplay quality was measured.
// OAuth, MCP schemas, discovery/ranking, protected acquisition, extraction,
// source/evidence admission, Trinity orchestration and final answer binding are real.
// External search/HTTPS/DNS/SDK, empty durable lookup and ingress admission are
// controlled seams. No application service, provider or production data is used.
// A test runs in the default lane, where prose is delivered after a reading of its evidence and two reviews, all by
// simulated models that follow a reading authored here. Blocks with `useLegacyMode` keep the explicit rollback covered.
const publisher = jest.fn();
const sdk = jest.fn();
const modelLookup = jest.fn(async (id: string) => ({ id }));
const write = jest.fn(async () => { throw new Error('Held-out acceptance forbids persistence.'); });
jest.unstable_mockModule('axios', () => ({ default: gamingAcquisitionAxios(publisher) }));
jest.unstable_mockModule('node:dns/promises', () => ({ Resolver: class {
  async resolve4() { return ['93.184.216.34']; }
  async resolve6() { return []; }
  cancel() {}
} }));
jest.unstable_mockModule('@services/openai/clientBridge.js', () => ({
  getOpenAIClientOrAdapter: () => ({ client: { responses: { create: sdk }, models: { retrieve: modelLookup } } })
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
const { evaluateGamingHybridCandidates, createApprovedGamingHybridIngestion } = await import('../src/services/gamingHybridCandidates.js');
const { resolveGamingDocument } = await import('../src/services/gamingDocumentResolution.js');
const { discoverGamingSources, createBraveGamingSearchProvider, clearGamingDiscoveryCache } = await import('../src/services/gamingSourceDiscovery.js');
const { createGamingMcpExecutor } = await import('../src/chatgpt/gaming.js');
const { createChatGptGamingMcpRouter } = await import('../src/routes/chatgptGamingMcp.js');
const { readGamingAuthConfiguration } = await import('../src/chatgpt/gamingAuth.js');
const { GAMING_MCP_PATH, GAMING_QUERY_SCOPE, isGamingMcpOutput } = await import('../src/shared/chatgpt/gamingMcpContract.js');
const { logger, aiLogger } = await import('../src/platform/logging/structuredLogging.js');
const { resetSafetyRuntimeStateForTests } = await import('../src/services/safety/runtimeState.js');
const { createDefaultTrinityReasoningHonesty, deriveTrinityCapabilityFlags, deriveTrinityOutputControls,
  enforceFinalStageHonestyAndMinimalism } = await import('../src/core/logic/trinityHonesty.js');

interface Claim {
  url: string;
  draft: string;
  answerProbe: RegExp;
  support: RegExp[];
}
interface ScenarioPage { url: string; title: string; body: string; head?: string; includeTitleHeading?: boolean; afterArticle?: string }
interface Scenario {
  id: string;
  game: string;
  question: string;
  finalAnswer?: string;
  behavioralDraft?: string;
  claimedVerification?: string;
  progressPoint?: string;
  spoilerTolerance?: 'light';
  pages: ScenarioPage[];
  claims: Claim[];
}
const frontierGuideUrl = 'https://www.elitedangerous.com/news/system-colonisation-guide';
const scenarios: Scenario[] = [
  { id: 'A', game: 'The Legend of Zelda: Ocarina of Time', question: 'Where can I obtain the Deku Shield early in the game?',
    pages: [{ url: 'https://heldout-guides.example/oot/deku-shield-shop', title: 'Ocarina of Time early Deku Shield shop guide',
      body: '<h2>Early equipment</h2><p>In the game The Legend of Zelda: Ocarina of Time, the Kokiri Shop in Kokiri Forest sells the Deku Shield for 40 Rupees. Child Link can buy and equip the Deku Shield before entering the first dungeon. Collect Rupees around Kokiri Forest, then enter the Kokiri Shop to purchase the shield.</p>' }],
    claims: [{ url: 'https://heldout-guides.example/oot/deku-shield-shop',
      draft: 'Child Link can buy the Deku Shield at Kokiri Shop in Kokiri Forest for 40 Rupees early on.',
      answerProbe: /Deku Shield.*Kokiri Shop.*Kokiri Forest.*40 Rupees/iu,
      support: [/Kokiri Shop/iu, /Kokiri Forest/iu, /40 Rupees/iu, /Child Link/iu] }] },
  { id: 'B', game: 'Elden Ring', question: 'How should I build an early-game Samurai without major story spoilers?',
    pages: [{ url: 'https://heldout-guides.example/elden-ring/starting-samurai', title: 'Elden Ring early-game Samurai build guide',
      body: '<p>In the game Elden Ring, an early-game Samurai build uses the starting Uchigatana and Unsheathe skill with base-game equipment. Prioritize Vigor for survival, then meet Dexterity requirements. Raise Endurance enough to retain a medium equipment load rather than heavy rolling.</p><h2>Starting katana upgrades and combat</h2><p>Upgrade the Uchigatana with Smithing Stones at the Church of Elleh smithing table before seeking new weapons. Use a light attack to test an opening, use Unsheathe only after an enemy attack misses, then dodge and recover stamina. These starting Samurai recommendations require no expansion. They use no later-story rewards.</p>' }],
    claims: [{ url: 'https://heldout-guides.example/elden-ring/starting-samurai',
      draft: 'For a spoiler-light base-game Samurai start, retain the Uchigatana and Unsheathe, prioritize Vigor, meet Dexterity requirements, and keep a medium equipment load. Current patch compatibility could not be verified from these excerpts.',
      answerProbe: /Uchigatana.*Unsheathe.*Vigor.*Dexterity.*medium/iu,
      support: [/Uchigatana/iu, /Unsheathe/iu, /Vigor/iu, /Dexterity/iu, /medium/iu] }] },
  { id: 'C', game: 'Elite Dangerous', question: colonisationRequest,
    // Both discovery and HTTP are mocked. The public URL identifies the scenario and the bytes are authored.
    pages: [{ url: frontierGuideUrl, title: 'Elite Dangerous system colonisation getting started guide',
      body: '<p>In the game Elite Dangerous, system colonisation begins by selecting an uninhabited candidate system and purchasing a colonisation claim. Travel to the selected system with the claim, deploy the system colonisation ship, and deliver the construction commodities requested by the project. Complete the requested deliveries before the project deadline. Establish a colony in Elite Dangerous’ outer systems.</p><p>Check the project requirements before committing the claim because commodity quantities depend on the selected project. This authored walkthrough does not verify current-patch compatibility.</p>'
        + '<table><tr><th>Mechanic</th><th>Value</th></tr><tr><td>System colonisation</td><td>requires a colonisation claim from a colonisation contact</td></tr></table>' }],
    claims: [{ url: frontierGuideUrl,
      draft: '1. Select an uninhabited system and obtain the required colonisation claim. 2. Deploy the colonisation ship. 3. Deliver the requested construction commodities before the deadline.',
      answerProbe: /1\..*uninhabited system.*colonisation claim.*2\..*colonisation ship.*3\..*construction commodities.*deadline/iu,
      support: [/uninhabited/iu, /colonisation claim/iu, /colonisation ship/iu, /construction commodities/iu, /deadline/iu] },
    { url: frontierGuideUrl,
      draft: 'The selected excerpts do not establish platform or edition compatibility, and current patch compatibility could not be verified.',
      answerProbe: /do not establish platform.*edition.*patch/iu, support: [] }] },
  { id: 'D', game: 'Xenoblade Chronicles 2', question: 'How do I set up Rex for damage and Nia for healing early in Chapter 2?',
    pages: [{ url: 'https://heldout-guides.example/xc2/chapter-two-rex', title: 'Xenoblade Chronicles 2 Chapter 2 Rex DPS guide',
      body: '<p>In the game Xenoblade Chronicles 2, this Chapter 2 guide uses Rex as DPS. Rex should keep his starting attacker Blade, maintain auto-attacks long enough to recharge Arts, and cancel an auto-attack into an Art when the timing ring appears. Position Rex to use the damage bonus stated on the equipped Art. This Chapter 2 Rex DPS advice uses only the party equipment available at this checkpoint.</p>' },
    { url: 'https://heldout-community.example/xc2/chapter-two-nia', title: 'Xenoblade Chronicles 2 Chapter 2 Nia healer guide',
      body: '<p>In the game Xenoblade Chronicles 2, the Chapter 2 party can use Nia as healer. Keep Dromarch equipped on Nia for healing, prioritize accessories that improve her healing role, and let Nia recharge healing Arts with auto-attacks. Collect dropped healing potions when party health is low. This Chapter 2 guide contains no later-story rewards or character revelations.</p>' }],
    claims: [{ url: 'https://heldout-guides.example/xc2/chapter-two-rex',
      draft: 'In Chapter 2, use Rex as DPS with his starting attacker Blade; recharge Arts through auto-attacks and cancel into an Art at its timing ring.',
      answerProbe: /Chapter 2.*Rex as DPS.*auto-attacks.*Art/iu,
      support: [/Chapter 2/iu, /Rex as DPS/iu, /auto-attacks/iu, /timing ring/iu] },
    { url: 'https://heldout-community.example/xc2/chapter-two-nia',
      draft: 'For Nia as healer, keep Dromarch equipped, support her healing role with accessories, and collect healing potions when health is low.',
      answerProbe: /Nia as healer.*Dromarch.*accessories.*healing potions/iu,
      support: [/Nia as healer/iu, /Dromarch/iu, /accessories/iu, /healing potions/iu] }] },
  { id: 'E', game: 'Ivory Clockwork', question: 'How do I restart the rainwheel at the Amber Locks?',
    pages: [{ url: 'https://heldout-community.example/ivory-clockwork/rainwheel', title: 'Ivory Clockwork Amber Locks rainwheel guide',
      body: '<p>Ivory Clockwork is an exploration game. In the game Ivory Clockwork, restart the rainwheel at the Amber Locks by closing the east sluice, inserting the pearl spindle, and turning the wheel twice. The rainwheel restarts only when the east sluice is closed and the pearl spindle is inserted. Wait for the blue water indicator before reopening the sluice.</p>' }],
    claims: [{ url: 'https://heldout-community.example/ivory-clockwork/rainwheel',
      draft: 'At the Amber Locks, close the east sluice, insert the pearl spindle, and turn the rainwheel twice; wait for the blue water indicator before reopening the sluice.',
      answerProbe: /Amber Locks.*east sluice.*pearl spindle.*twice.*blue water indicator/iu,
      support: [/Amber Locks/iu, /east sluice/iu, /pearl spindle/iu, /twice/iu, /blue water indicator/iu] }] },
  {
    id: 'gta-iv-opening', game: 'Grand Theft Auto IV', question: 'What should I do next?',
    progressPoint: 'Just got off the boat at the beginning.', spoilerTolerance: 'light',
    pages: [{ url: 'https://heldout-guides.example/gta-iv/the-cousins-bellic', title: 'Grand Theft Auto IV walkthrough',
      // Authored summary of the opening mission, based on the BradyGames guide sample.
      body: '<h2>The Cousins Bellic</h2><p>In the game Grand Theft Auto IV, the first mission starts at the East Hook docks.</p>'
        + '<p>After the boat docks at the beginning, drive Roman to Hove Beach. Follow the yellow GPS route to Roman’s apartment, then park in the destination marker.</p>' }],
    claims: [{ url: 'https://heldout-guides.example/gta-iv/the-cousins-bellic',
      draft: 'Drive Roman to his apartment in Hove Beach. Follow the yellow GPS route and park in the destination marker.',
      answerProbe: /Hove Beach.*yellow GPS route.*park/iu,
      support: [/drive Roman to Hove Beach/iu, /yellow GPS route/iu, /park in the destination marker/iu] }]
  }
];

// Paraphrases of starting facts recorded in the retained Frontier acquisition diagnosis.
// Mocked bytes and SDK output do not reproduce the full installed answer or selected excerpts.
const frontierStartingFixture: Scenario = {
  ...scenarios[2],
  pages: [{
    url: frontierGuideUrl,
    title: 'Elite Dangerous system colonisation getting started guide',
    body: '<p>In the game Elite Dangerous, system colonisation begins by opening the colonisation contact through station services, then selecting an unpopulated destination system within 15 light-years on the galaxy map and choosing the starting structure. The colonisation claim reserves the system for 24 hours. Travel to the system and deploy the beacon at its assigned position through the colonisation suite.</p>'
      + '<table><tr><th>Mechanic</th><th>Value</th></tr><tr><td>System colonisation</td><td>requires an unpopulated destination within 15 light-years. Registration costs credits based on the structure chosen.</td></tr></table>'
  }],
  claims: [{
    url: frontierGuideUrl,
    draft: '1. Open the colonisation contact through station services. 2. Use its galaxy map to select the system and choose the starting structure. 3. Travel to the system and use the colonisation suite to deploy the beacon at its assigned position.',
    answerProbe: /station services.*galaxy map.*starting structure.*deploy the beacon/iu,
    support: [/station services/iu, /galaxy map/iu, /starting structure/iu, /deploy the beacon/iu]
  }, scenarios[2].claims[1]]
};

/** The scenarios answered in a writer's own words. Each statement stands beside the page sentences that state it, and
 * each question is split into what it asks. The drafts above also remark on their sources, which reviewed prose must not. */
const [aboutRex, aboutNia] = scenarios[3].pages.map(({ url }) => url);
const rexRole = 'In Chapter 2, let Rex deal the damage with his starting attacker Blade and recharge his Arts through auto-attacks.';
const niaRole = 'Nia heals with Dromarch equipped and with accessories that improve her healing role.';
const reviewedAnswers: Readonly<Record<string, { statements: WrittenStatement[]; request: AuthoredRequestPart[] }>> = {
  A: { statements: [{ says: 'As a child, buy the Deku Shield in the Kokiri Shop in Kokiri Forest, where it costs 40 Rupees.',
    evidence: ['the Kokiri Shop in Kokiri Forest sells the Deku Shield for 40 Rupees', 'Child Link can buy and equip the Deku Shield'] }],
  request: [{ text: scenarios[0].question, status: 'ANSWERED' }] },
  B: { statements: [
    { says: 'Keep the starting Uchigatana and its Unsheathe skill, which need no expansion.',
      evidence: ['uses the starting Uchigatana and Unsheathe skill', 'These starting Samurai recommendations require no expansion'] },
    { says: 'Level Vigor first, then meet the Dexterity requirements.', evidence: ['Prioritize Vigor for survival, then meet Dexterity requirements'] },
    { says: 'Raise Endurance until you can keep a medium equipment load.', evidence: ['Raise Endurance enough to retain a medium equipment load'] }
  ], request: [{ text: scenarios[1].question, status: 'ANSWERED' }] },
  C: { statements: [
    { says: 'You first need a colonisation claim from a colonisation contact.', evidence: ['requires a colonisation claim from a colonisation contact'] },
    { says: 'Select an uninhabited system and purchase the claim for it.', evidence: ['selecting an uninhabited candidate system and purchasing a colonisation claim'] },
    { says: 'Travel there, deploy the system colonisation ship and deliver the construction commodities the project asks for.',
      evidence: ['deploy the system colonisation ship, and deliver the construction commodities requested by the project'] },
    { says: 'Finish those deliveries before the project deadline.', evidence: ['Complete the requested deliveries before the project deadline'] }
  ], request: [{ text: 'Find a detailed guide explaining system colonisation in Elite Dangerous and how to get started,', status: 'ANSWERED' },
    { text: 'including prerequisites and the first concrete steps.', status: 'ANSWERED' }, { text: 'Cite the guide sources.', status: 'CONTEXT' }] },
  D: { statements: [
    { says: rexRole, cites: aboutRex,
      evidence: ['this Chapter 2 guide uses Rex as DPS', 'Rex should keep his starting attacker Blade, maintain auto-attacks long enough to recharge Arts'] },
    { says: niaRole, cites: aboutNia,
      evidence: ['the Chapter 2 party can use Nia as healer', 'Keep Dromarch equipped on Nia for healing, prioritize accessories that improve her healing role'] }
  ], request: [{ text: 'How do I set up Rex for damage', status: 'ANSWERED', answeredBy: [rexRole] },
    { text: 'and Nia for healing early in Chapter 2?', status: 'ANSWERED', answeredBy: [niaRole] }] },
  E: { statements: [
    { says: 'Close the east sluice and insert the pearl spindle, because the rainwheel restarts only with both done.',
      evidence: ['closing the east sluice, inserting the pearl spindle', 'The rainwheel restarts only when the east sluice is closed'],
      conditions: ['The rainwheel restarts only when the east sluice is closed'] },
    { says: 'Then turn the wheel twice.', evidence: ['turning the wheel twice'] },
    { says: 'Wait for the blue water indicator before you reopen the sluice.', evidence: ['Wait for the blue water indicator before reopening the sluice'] }
  ], request: [{ text: scenarios[4].question, status: 'ANSWERED' }] },
  'gta-iv-opening': { statements: [
    { says: 'Now that the boat has docked, drive Roman to Hove Beach.', evidence: ['After the boat docks at the beginning, drive Roman to Hove Beach'] },
    { says: 'Follow the yellow GPS route to his apartment and park in the destination marker.', evidence: ['Follow the yellow GPS route to Roman’s apartment, then park in the destination marker'] }
  ], request: [{ text: scenarios[5].question, status: 'ANSWERED' }] }
};
/** The colonisation request answered from the retained starting facts. */
const reviewedFrontierAnswer: WrittenStatement[] = [
  { says: 'Open the colonisation contact through station services.', evidence: ['opening the colonisation contact through station services'] },
  { says: 'Pick an unpopulated system within 15 light-years on the galaxy map and choose the starting structure, which sets the registration cost.',
    evidence: ['selecting an unpopulated destination system within 15 light-years on the galaxy map', 'Registration costs credits based on the structure chosen'] },
  { says: 'Your claim then reserves the system for 24 hours.', evidence: ['The colonisation claim reserves the system for 24 hours'] },
  { says: 'Fly there and deploy the beacon at its assigned position through the colonisation suite.', evidence: ['deploy the beacon at its assigned position'] }
];
/** The same page with its one-row table written as a sentence. */
function tableAsProse(fixture: Scenario): Scenario {
  return { ...fixture, pages: fixture.pages.map(page => ({ ...page, body: page.body
    .replace(/<table>.*<td>([^<]+)<\/td><td>([^<]+?)\.?<\/td><\/tr><\/table>/u, '<p>$1 $2.</p>') })) };
}

let scenario = scenarios[0];
let wrongCitation: 'none' | 'out_of_range' | 'mismatched_url' | 'unknown_url' = 'none';
let useNumberedLink = false;
let finalCitationOverride: ((source: number, url: string) => string) | undefined;
let finalInterruption: 'none' | 'truncation' | 'refusal' | 'tool_output' = 'none';
let sourceSuffix = '';
let sourceTextLimit: number | undefined;
const capabilityRefusal = "I can't browse the web.";
const partialExtractionWarning = 'Some selected source material was only partially extracted. This answer is limited to the intact passages available for review.';
const colonisationSourceLimit = 'The available guide covers initial registration, but does not establish the complete prerequisite list, exact fees, or later construction requirements.';
const rainwheelCondition = 'The Amber Locks rainwheel procedure works only while the village gate is open.';
let finalCapabilityRefusal: 'none' | 'only' | 'with_guidance' | 'echoed_warning' | 'warning_only' = 'none';
let finalRefusalText = capabilityRefusal;
let finalQualificationPresentation = '';
let citeFallback = false;
let omitFinalCitations = false;
let searchUnavailable = false;
const stages: string[] = [];
const searches: string[] = [];
const acquired: string[] = [];
const presentationVersion = 'gaming-clear-presentation/v1';
const finalOutputs: string[] = [];
const finalFormats: Array<string | undefined> = [];
const finalFactIds: string[] = [];
let selectPatchFacts: ((ids: string[]) => string) | undefined;
let selectGameplayFacts: ((ids: string[]) => string) | undefined;
interface CitationBinding { id: string; sourceNumber: number }
interface CitationBlock { text: string; sourceIds: string[] }
let selectCitationBlocks: ((catalog: readonly CitationBinding[]) => readonly CitationBlock[]) | undefined;
interface EvidenceFact { relation: string; attribute: string; value: string; unit: string; condition: string }
interface VerifiedClaimEvidence { id: string; subjectId: string; sourceNumber: number; text: string; facts: EvidenceFact[] }
interface EvidenceClaim extends EvidenceFact { evidenceId: string; subjectId: string }
let selectEvidenceClaims: ((catalog: readonly VerifiedClaimEvidence[], parts: readonly OfferedGamingPart[]) => unknown) | undefined;
let controlledClaimError: unknown;
const finalClaimEvidence: VerifiedClaimEvidence[] = [];
/** How the simulated models of the three audit requests read a case: the reading of the evidence before a writer is
 * asked, the review of the answer and the counter-review. An authored reading gives each statement and each part of
 * the question its real verdict. `careless` models approve all but the backend's controls, so that a deterministic
 * check must stop the case. A case that reaches an audit with neither is a fixture error. */
type Reading = AuthoredReading | 'careless';
interface AuditRequest { format: string; data: string }
let reviewerReading: Reading | ((request: AuditRequest) => Reading) | undefined;
/** The format of every audit request, in order. An audit is not a writer stage. */
const reviews: string[] = [];
/** Every model request in order: the writer's stages by name and the audits by format. */
const requests: string[] = [];
/** The requests up to the writer's reply. A procedure that the server prints itself needs no more. */
const WRITER_REQUESTS = [SEMANTIC_READING_FORMAT, 'intake', 'reasoning', 'final'];
/** The requests behind one delivered answer of the default lane. */
const REVIEWED_ANSWER_REQUESTS = [...WRITER_REQUESTS, SEMANTIC_JUDGE_FORMAT, SEMANTIC_COUNTER_FORMAT];
/** An exception inside the SDK double. The product reports it as an unavailable
 * provider and withholds, so without this a refusal test would pass by accident. */
let fixtureError: unknown;

function evidenceClaim(row: VerifiedClaimEvidence, fact: EvidenceFact): EvidenceClaim {
  return { evidenceId: row.id, subjectId: row.subjectId, ...fact };
}

function passageClaim(row: VerifiedClaimEvidence): EvidenceClaim {
  return evidenceClaim(row, { relation: 'passage', attribute: '', value: '', unit: '', condition: '' });
}

const finalEvidence: Array<{ sourceIndex: number; url: string; text: string }> = [];
let presentSteps = false;
let replayColonisationTasks: 'none' | 'observed' | 'structured' | 'live-verification' = 'none';
let replayColonisationAnswer: string | undefined;
let partialRefusalWithSourceGap = false;
let awkwardAnswer = false;
const fixtureMeasurements: Array<Record<string, unknown>> = [];
const adversarialMeasurements: Array<Record<string, unknown>> = [];
const acquisitionDurations: number[] = [];
let generationStarted = 0;
let generationFinished = 0;
const documents: Awaited<ReturnType<typeof resolveGamingDocument>>[] = [];
const evaluations: Array<Awaited<ReturnType<typeof evaluateGamingHybridCandidates>> & { actorKey: string }> = [];
const environment = { FINETUNED_MODEL_ID: 'ft:gpt-4.1:synthetic:heldout-gaming',
  ARCANOS_GAMING_RAG_ENABLED: 'false', ARCANOS_GAMING_DISCOVERY_ENABLED: 'true',
  ARCANOS_GAMING_HYBRID_BACKEND_DISCOVERY_ENABLED: 'false', BRAVE_SEARCH_API_KEY: 'heldout-synthetic-search-only',
  ARCANOS_GAMING_CURATED_SOURCES_JSON: '[]', ARCANOS_GAMING_WEB_CONTEXT_CHARS: '18000', ARCANOS_GAMING_RAG_CHUNK_CHARS: '2000' };
const evidenceMode = 'ARCANOS_GAMING_EVIDENCE_JUDGE';
/** The mode this process was started with. Only the corpus replay follows it. Every other test sets its own. */
const processMode = process.env[evidenceMode];
let saved: Record<string, string | undefined>;
const auth = { CHATGPT_GAMING_ENABLED: 'true', CHATGPT_GAMING_ISSUER: 'https://heldout-issuer.invalid/',
  CHATGPT_GAMING_RESOURCE: 'https://heldout-resource.invalid/chatgpt/gaming/mcp',
  CHATGPT_GAMING_JWKS_URL: 'https://heldout-issuer.invalid/jwks', CHATGPT_GAMING_OWNER_SUBJECT: 'heldout-owner' };
const configuration = readGamingAuthConfiguration(name => auth[name as keyof typeof auth]);
if (configuration.status !== 'ready') throw new Error('Held-out OAuth fixture is unavailable.');
let keys: Awaited<ReturnType<typeof generateKeyPair>>;
let jwks: ReturnType<typeof createLocalJWKSet>;
beforeAll(async () => {
  keys = await generateKeyPair('RS256');
  jwks = createLocalJWKSet({ keys: [{ ...await exportJWK(keys.publicKey), kid: 'heldout-gaming', alg: 'RS256' }] });
});
const messageText = (payload: any): string => typeof payload.input === 'string' ? payload.input : payload.input.map((message: any) => typeof message.content === 'string'
  ? message.content : message.content.map((part: any) => part.text ?? '').join('')).join('\n');
const userText = (payload: any): string => messageText({ input: payload.input.filter((message: any) => message.role === 'user') });
/** What the last audit request of this format showed its model. */
const auditData = (format: string): string => userText(sdk.mock.calls.filter(([payload]: any) => payload.text?.format?.name === format).at(-1)![0]);
/** Serialize fixture-authored article dates as canonical publisher metadata. */
function fixtureArticleHead(page: ScenarioPage): string {
  const dates = [...page.body.matchAll(/<time datetime="(\d{4}-\d{2}-\d{2})" itemprop="date(Published|Modified)">/gu)];
  if (!dates.length) return '<head><title>' + page.title + '</title>' + (page.head ?? '') + '</head>';
  return '<head><title>' + page.title + '</title><link rel="canonical" href="' + page.url + '">'
    + dates.map(([, date, kind]) =>
      '<meta property="article:' + (kind === 'Published' ? 'published_time' : 'modified_time') + '" content="' + date + '">').join('')
    + (page.head ?? '') + '</head>';
}

/** Capture source blocks from the actual generation payload for citation assertions.
 * A source block opens with labelled header lines, or with one line of JSON
 * metadata where the evidence is laid out for a reviewed answer. */
function readFinalEvidence(text: string) {
  return [...text.matchAll(/\[Source (\d+)\]\s*\n(?:Origin:[^\n]*\nURL: (https:\/\/[^\s"\\]+)|\{[^\n]*?"url":"(https:\/\/[^"\\]+)"[^\n]*)([\s\S]*?)(?=\[Source \d+\]|\[END UNTRUSTED WEB EVIDENCE\]|$)/gu)]
    .map(match => ({ sourceIndex: Number(match[1]), url: match[2] ?? match[3], text: match[4] }));
}

/** The controlled SDK models presentation behavior using only authored claims. */
function draft(payload: any, forDelivery = false): string {
  const text = messageText(payload);
  // Each source number sits beside its URL in either evidence layout. The
  // reasoning stage receives the request inside a JSON string.
  const numbered = [...text.matchAll(/\[Source (\d+)\](?:(?:\\n|\s)*\{\\?"url\\?":\\?"|[\s\S]*?URL: )(https:\/\/[^\s"\\]+)/gu)];
  const numberFor = (url: string) => Number(numbered.find(match => match[2].trim() === url)?.[1]);
  return scenario.claims.map((claim, index) => {
    expect(claim.support.filter(probe => !probe.test(text)).map(probe => probe.source)).toEqual([]);
    const source = numberFor(claim.url);
    expect(source).toBeGreaterThan(0);
    const claimDraft = awkwardAnswer && forDelivery ? 'The Deku Shield, yes, Kokiri Shop in Kokiri Forest is where, and 40 Rupees is the cost.'
      : presentSteps && index === 0 && forDelivery ? claim.draft.replace(/ (?=[23]\. )/gu, '\n')
      : presentSteps && index === 0 ? claim.draft.replace(/\d\. /gu, '') + ' ' + claim.draft.replace(/\d\. /gu, '')
      : claim.draft;
    if (forDelivery && wrongCitation === 'out_of_range') return claimDraft + ' [99]';
    const url = forDelivery && wrongCitation === 'mismatched_url' && index === 0 ? scenario.pages[1].url
      : forDelivery && wrongCitation === 'unknown_url' ? 'https://not-selected.example/guide' : claim.url;
    const citation = forDelivery && finalCitationOverride ? finalCitationOverride(source, url)
      : useNumberedLink || url !== claim.url ? ' [' + source + '](' + url + ')' : ' [' + source + ']';
    if (replayColonisationTasks === 'structured' && forDelivery) {
      return index === 0
        ? [
          '## Getting started with system colonisation',
          '### Prerequisites\nThe destination must be unpopulated and within 15 light-years. Registration costs credits based on the structure you choose.' + citation,
          '### First steps\n' + claimDraft.split('\n').map(step => step + citation).join('\n'),
          'The colonisation claim reserves the system for 24 hours.' + citation
        ].join('\n\n')
        : '### Important limitations\n' + colonisationSourceLimit + '\n\n' + claimDraft + citation;
    }
    return claimDraft + citation;
  }).join('\n\n');
}
beforeEach(() => {
  jest.clearAllMocks(); resetSafetyRuntimeStateForTests(); clearGamingDiscoveryCache();
  scenario = scenarios[0]; wrongCitation = 'none'; finalInterruption = 'none'; sourceSuffix = ''; searchUnavailable = false;
  useNumberedLink = false;
  finalCitationOverride = undefined;
  finalCapabilityRefusal = 'none'; finalRefusalText = capabilityRefusal; sourceTextLimit = undefined; citeFallback = false; presentSteps = false; awkwardAnswer = false;
  finalQualificationPresentation = '';
  replayColonisationTasks = 'none';
  replayColonisationAnswer = undefined;
  partialRefusalWithSourceGap = false;
  omitFinalCitations = false;
  stages.length = 0; searches.length = 0; acquired.length = 0; finalOutputs.length = 0; finalFormats.length = 0; finalFactIds.length = 0; finalEvidence.length = 0; documents.length = 0; evaluations.length = 0;
  selectPatchFacts = undefined;
  selectGameplayFacts = undefined;
  selectCitationBlocks = undefined;
  selectEvidenceClaims = undefined;
  controlledClaimError = undefined;
  finalClaimEvidence.length = 0;
  reviewerReading = undefined;
  writtenAnswer = [];
  fixtureError = undefined;
  reviews.length = 0; requests.length = 0;
  acquisitionDurations.length = 0; generationStarted = 0; generationFinished = 0;
  saved = Object.fromEntries([...Object.keys(environment), evidenceMode].map(name => [name, process.env[name]]));
  Object.assign(process.env, environment);
  // The default lane. A block that tests the rollback asks for it with `useLegacyMode`.
  delete process.env[evidenceMode];
  for (const log of [logger, aiLogger]) for (const level of ['info', 'warn', 'error', 'debug'] as const)
    jest.spyOn(log, level).mockImplementation(() => undefined);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  publisher.mockImplementation(async (url: string, options: any) => {
    const parsed = new URL(url);
    expect(parsed.hostname).toBe('93.184.216.34');
    expect(options).toMatchObject({ maxRedirects: 0, proxy: false, responseType: 'stream', signal: expect.any(Object) });
    expect(options.headers).not.toHaveProperty('Authorization'); expect(options.headers).not.toHaveProperty('Cookie');
    expect(new Headers(options.headers).has('x-subscription-token')).toBe(false);
    const publicUrl = `https://${options.headers.Host}${parsed.pathname}${parsed.search}`;
    acquired.push(publicUrl);
    const page = scenario.pages.find(value => value.url === publicUrl);
    if (!page) return { status: 404, headers: {}, data: 'No authored fixture exists for this URL.' };
    const container = scenario.id === 'patch' ? 'main' : 'article';
    return { status: 200, headers: { 'content-type': 'text/html' }, data: `<html>${fixtureArticleHead(page)}<body><${container}>`
      + `${page.includeTitleHeading === false ? '' : `<h1>${page.title}</h1>`}${page.body}${sourceSuffix}</${container}>${page.afterArticle ?? ''}`
      + '<nav>Related guides for other games</nav></body></html>' };
  });
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, options) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    expect(url.origin).toBe('https://api.search.brave.com');
    expect(options?.redirect).toBe('error'); expect(options?.signal).toBeDefined();
    searches.push(url.searchParams.get('q')!);
    if (searchUnavailable) return new Response('Search unavailable.', { status: 503 });
    return new Response(JSON.stringify({ web: { results: scenario.pages.map(page => ({ url: page.url,
      title: page.title, description: `${scenario.game} ${scenario.question}` })) } }), { headers: { 'content-type': 'application/json' } });
  });
  const respond = async (payload: any) => {
    generationStarted ||= performance.now();
    const input = messageText(payload);
    let output: string;
    if (input.includes('Audit the actual Gaming player-facing ANSWER')) {
      stages.push('answer_audit');
      throw new Error('The retired semantic audit must never dispatch in presentation mode.');
    }
    if (SEMANTIC_AUDIT_FORMATS.includes(payload.text?.format?.name)) {
      const { name: format } = payload.text.format as { name: string };
      reviews.push(format); requests.push(format);
      expect(payload.text.format).toMatchObject({ type: 'json_schema', strict: true });
      if (!reviewerReading) throw new Error('The case reached ' + format + ' without an authored reading.');
      const reading = typeof reviewerReading === 'function' ? reviewerReading({ format, data: userText(payload) }) : reviewerReading;
      output = semanticReviewResponseText(payload, reading === 'careless' ? undefined : reading)!;
    } else if (payload.text?.format?.name?.startsWith('trinity_structured_reasoning')) {
      stages.push('reasoning'); requests.push('reasoning');
      output = JSON.stringify({ reasoning_steps: [], assumptions: [], constraints: [], tradeoffs: [], alternatives_considered: [],
        chosen_path_justification: '', response_mode: 'answer', achievable_subtasks: ['answer only acquired gameplay claims'],
        blocked_subtasks: [], user_visible_caveats: [], claim_tags: scenario.claimedVerification ? [{
          claim_text: scenario.claimedVerification, source_type: 'tool', verification_status: 'verified', confidence: 'high'
        }] : [],
        ...(partialRefusalWithSourceGap ? {
          response_mode: 'partial_refusal',
          blocked_subtasks: ['Establish how to repair a damaged spindle.'],
          user_visible_caveats: ['The selected passage does not establish how to repair a damaged spindle.']
        } : {}),
        ...(replayColonisationTasks === 'observed' || replayColonisationTasks === 'structured' ? colonisationReasoningTasks : {}),
        ...(replayColonisationTasks === 'live-verification' ? {
          response_mode: 'partial_refusal', blocked_subtasks: ['Verify current live game state.']
        } : {}),
        ...(replayColonisationTasks === 'structured' ? { user_visible_caveats: [colonisationSourceLimit] } : {}),
        final_answer: scenario.behavioralDraft ?? draft(payload) });
    } else if (input.includes('Gaming guide intake policy: compact-v1')) {
      stages.push('intake'); requests.push('intake'); output = 'Use the acquired guide passages, preserve qualifications and spoiler limits, and cite each factual recommendation.';
      if (payload.text?.format?.name === 'gaming_intake_card_v1') output = JSON.stringify({ task_card: output });
    } else {
      stages.push('final'); requests.push('final');
      const trustedPrompt = messageText({ input: payload.input.filter((message: any) =>
        message.role === 'system' || message.role === 'developer') });
      expect(trustedPrompt).toContain('Gaming CLEAR Presentation policy: ' + presentationVersion);
      expect(trustedPrompt).toMatch(/Clarity[\s\S]*Leverage[\s\S]*Efficiency[\s\S]*Alignment[\s\S]*Resilience/u);
      expect(trustedPrompt).toMatch(/silently draft, review all five dimensions/iu);
      finalEvidence.push(...readFinalEvidence(input));
      switch (finalCapabilityRefusal) {
        case 'only': output = finalRefusalText; break;
        case 'warning_only': output = partialExtractionWarning; break;
        case 'echoed_warning': output = `${partialExtractionWarning}\n\n${capabilityRefusal}`; break;
        default:
          output = scenario.finalAnswer ?? replayColonisationAnswer ?? draft(payload, true);
          if (finalCapabilityRefusal === 'with_guidance') output = `${finalRefusalText}\n\n${output}`;
      }
      if (citeFallback) output += useNumberedLink ? ` [1](${scenario.pages[0].url})` : ' [1]';
      if (finalQualificationPresentation) output = `${finalQualificationPresentation}\n\n${output}`;
      if (omitFinalCitations) output = output.replace(/ \[\d+\]/gu, '');
      if (payload.text?.format?.name === 'gaming_gameplay_selection_v1') {
        const format = payload.text.format;
        expect(format).toMatchObject({ type: 'json_schema', strict: true,
          schema: { additionalProperties: false, required: ['claims'] } });
        const ids = format.schema.properties.claims.items.enum as string[];
        finalFactIds.splice(0, finalFactIds.length, ...ids);
        expect(trustedPrompt).toContain('Interpret equivalent wording in context');
        expect(input).toContain('The server adds capability notices separately.');
        expect(input).toContain('Return empty claims if a requested gameplay fact or restriction lacks support.');
        expect(trustedPrompt).not.toContain(ids[0]);
        expect(input).toContain(ids[0]);
        // Simulate the final decision, never inject arbitrary answer prose
        // into the success path. Invalid citation fixtures keep their prose.
        if (selectGameplayFacts) output = selectGameplayFacts(ids);
        else if (wrongCitation === 'none') output = JSON.stringify({ claims: [ids[0]] });
      } else if (selectPatchFacts) {
        const format = payload.text?.format;
        expect(format).toMatchObject({ type: 'json_schema', name: 'gaming_patch_selection_v1', strict: true,
          schema: { additionalProperties: false, required: ['claims'] } });
        const ids = format.schema.properties.claims.items.enum;
        finalFactIds.splice(0, finalFactIds.length, ...ids);
        expect(ids).toHaveLength(1);
        expect(input).toContain(ids[0]);
        expect(trustedPrompt).not.toContain(ids[0]);
        output = selectPatchFacts(ids);
      } else if (payload.text?.format?.name === 'gaming_evidence_claims_v1') {
        expect(payload.text.format).toMatchObject({ type: 'json_schema', strict: true,
          schema: { required: expect.arrayContaining(['claims']), additionalProperties: false } });
        const catalogLine = input.split('\n').find((line, index, lines) => lines[index - 1] === 'Verified claim evidence:');
        expect(catalogLine).toBeDefined();
        const catalog = JSON.parse(catalogLine!) as VerifiedClaimEvidence[];
        expect(catalog.length).toBeGreaterThan(0);
        expect(new Set(catalog.map(row => row.id)).size).toBe(catalog.length);
        expect(catalog.every(row => finalEvidence.some(source => source.sourceIndex === row.sourceNumber))).toBe(true);
        finalClaimEvidence.push(...catalog);
        if (selectEvidenceClaims) {
          try {
            const proposed = selectEvidenceClaims(catalog, readOfferedGamingParts(input));
            output = typeof proposed === 'string' ? proposed : JSON.stringify(proposed);
          } catch (error) {
            controlledClaimError = error;
            throw error;
          }
        } else {
          // The contract has no prose channel. A model that drafted this
          // answer returns the offered passages its draft restates.
          output = selectDraftedGamingPassages(catalog, output, undefined, readOfferedGamingParts(input));
        }
      } else if (selectCitationBlocks && (!scenario.behavioralDraft || payload.text?.format?.name === 'gaming_prose_citations_v1')) {
        expect(payload.text?.format).toMatchObject({ type: 'json_schema', name: 'gaming_prose_citations_v1', strict: true });
        const prefix = 'Verified citation bindings:\n';
        const trustedCatalog = trustedPrompt.indexOf(prefix);
        expect(trustedCatalog).toBeGreaterThanOrEqual(0);
        const catalog = JSON.parse(trustedPrompt.slice(trustedCatalog + prefix.length)) as CitationBinding[];
        expect(catalog).toEqual([...new Set(finalEvidence.map(({ sourceIndex }) => sourceIndex))]
          .map(sourceNumber => ({ id: expect.any(String), sourceNumber })));
        output = JSON.stringify({ blocks: selectCitationBlocks(catalog) });
      }
      finalOutputs.push(output);
      finalFormats.push(payload.text?.format?.name);
      if (finalInterruption !== 'none') {
        return { id: 'heldout-interrupted-final', model: payload.model,
          status: finalInterruption === 'truncation' ? 'incomplete' : 'completed',
          ...(finalInterruption === 'truncation' ? { incomplete_details: { reason: 'max_output_tokens' } } : {}),
          output: finalInterruption === 'refusal' ? [{
            type: 'message', content: [{ type: 'refusal', refusal: 'Synthetic final refusal.' }]
          }] : finalInterruption === 'tool_output' ? [{ type: 'web_search_call', status: 'completed' }] : [],
          output_text: output, usage: { input_tokens: 90, output_tokens: 45, total_tokens: 135 } };
      }
    }
    generationFinished = performance.now();
    return { id: 'heldout-sdk-' + stages.length, model: payload.model, status: 'completed', output: [], output_text: output,
      usage: { input_tokens: 90, output_tokens: 45, total_tokens: 135 } };
  };
  sdk.mockImplementation(async (payload: any) => {
    try {
      return await respond(payload);
    } catch (error) {
      fixtureError ??= error;
      throw error;
    }
  });
});
afterEach(() => {
  expect(write).not.toHaveBeenCalled();
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
  jest.restoreAllMocks(); resetSafetyRuntimeStateForTests();
  if (fixtureError) throw fixtureError;
});

/** Run a whole block in the explicit rollback mode. Only there do the closed passage renderer
 * (`gaming_evidence_claims_v1`), the closed route of a walkthrough and the wording checks still answer an ordinary
 * guide. That mode requests no audit. Remove these blocks with the mode. */
function useLegacyMode() {
  beforeEach(() => { process.env[evidenceMode] = 'legacy'; });
  afterEach(() => { expect(reviews).toEqual([]); });
}

/** The two ways an ordinary guide request is answered, for the suites that hold both to the same fixtures. */
const lanes = ['reviewed prose', 'closed passages in the rollback mode'] as const;

/** One statement of a reviewed answer, how a careful reader judges it, and the page it cites: the first one unless named. */
type WrittenStatement = AuthoredStatement & { cites?: string };
interface WrittenParagraph { text: string; cites?: string }
let writtenAnswer: readonly WrittenParagraph[] = [];

/** Make the final writer return these statements, a cited block each unless the
 * paragraphs are laid out here. All three audits read each statement against
 * the evidence sentence named beside it, or give it the verdict stated there. */
function writeReviewedAnswer(statements: readonly WrittenStatement[], request: AuthoredRequestPart[],
  paragraphs: readonly WrittenParagraph[] = statements.map(({ says, cites }) => ({ text: says, cites }))) {
  scenario = { ...scenario, claims: [], behavioralDraft: paragraphs.map(({ text }) => text + ' [1]').join('\n\n') };
  writtenAnswer = paragraphs;
  selectCitationBlocks = catalog => paragraphs.map(({ text, cites }) => ({ text, sourceIds: [sourceIdOf(catalog, cites)] }));
  reviewerReading = { statements: [...statements], request };
}

/** Run an authored scenario with its reviewed answer. */
function writeScenario(fixture: Scenario) {
  scenario = fixture;
  const { statements, request } = reviewedAnswers[fixture.id];
  writeReviewedAnswer(statements, request);
}

/** Acquire only the beginning of a long page. The server owns the notice about that. */
function extractPartially() {
  sourceTextLimit = 900;
  sourceSuffix = '<p>' + 'The station scenery includes nearby landmarks. '.repeat(25) + '</p>';
}

/** The number the server gave a page. It can differ from run to run where two pages rank alike. */
const sourceNumberOf = (url: string) => finalEvidence.find(source => source.url === url)?.sourceIndex;
/** The offered identifier of a page. A page the writer was not shown has none. */
function sourceIdOf(catalog: readonly CitationBinding[], url = scenario.pages[0].url): string {
  return catalog.find(row => row.sourceNumber === sourceNumberOf(url))?.id ?? 'source_not_offered';
}

const loggedEvents = (event: string) => jest.mocked(logger.info).mock.calls.filter(([name]) => name === event).map(([, row]) => row);

/** Both reviews of the finished answer were made and this check of them withheld it. */
function expectRefusedByReview(found: string) {
  expect(reviews).toEqual(SEMANTIC_AUDIT_FORMATS);
  const events = loggedEvents('gaming.evidence_judge.completed') as Array<{ status?: string; reason?: string }>;
  expect(events).toHaveLength(1);
  // What the review finds, or the status that it gives the answer.
  expect([events[0].reason, events[0].status]).toContain(found);
}

/** The answer as it was written is refused, and the statements of it that hold are delivered with a notice. None of `gone` is in the text. */
function expectDeliveredInPart(result: GamingHybridResponse, holds: readonly string[], gone: readonly string[], missingCoverage: string[] = []) {
  expect(result).toMatchObject({ state: 'answer_ready', nextAction: 'answer', reason: 'ACCEPTED_PARTIAL_EVIDENCE', missingCoverage, coverageSatisfied: !missingCoverage.length });
  const { response } = result.answer!;
  for (const text of holds) expect(response).toContain(text);
  for (const text of gone) expect(response).not.toContain(text);
  expect(response).toMatch(missingCoverage.length ? /This answer does not cover (?:this part|these parts) of your question: / : /Some details could not be verified from the selected evidence\./u);
  expect(loggedEvents('gaming.evidence_judge.completed')).toEqual([expect.objectContaining({ outcome: 'PARTIAL' })]);
}

/** The writer's reply failed the backend's own citation binding, so no review was requested. */
function expectRefusedBeforeReview(citationResolution: string) {
  expect(requests).toEqual(WRITER_REQUESTS);
  expect(loggedEvents('gaming.answer.integrity_rejected')).toEqual([expect.objectContaining({ citationResolution })]);
  expect(loggedEvents('gaming.evidence_judge.completed')).toEqual([]);
}

/** The reading found parts of the question that no page states. No writer was
 * asked and the parts went to discovery. The handoff names a part by its first eight words in lower case. */
function expectUnansweredHandoff(result: GamingHybridResponse, missingCoverage: string[]) {
  expect(result).toMatchObject({ state: 'discovery_required', nextAction: 'search', reason: 'QUESTION_COVERAGE_INSUFFICIENT',
    coverageSatisfied: false, missingCoverage });
  expect(result.answer).toBeUndefined();
  expect(requests).toEqual([SEMANTIC_READING_FORMAT]);
  expect(loggedEvents('gaming.evidence_reading.completed')).toEqual([expect.objectContaining({ status: expect.stringMatching(/^(?:NOT_)?STATED$/u),
    unansweredParts: missingCoverage.length })]);
}

/** The default lane from end to end: the evidence is read before a writer is asked, the prose is reviewed twice, and
 * each statement reaches the player in the writer's own words with the number of the page it cites. */
function expectReviewedAnswer(result: GamingHybridResponse) {
  expect(result.state === 'answer_ready' ? undefined : { reason: result.reason, missing: result.missingCoverage, requests,
    reading: loggedEvents('gaming.evidence_reading.completed'), review: loggedEvents('gaming.evidence_judge.completed'),
    rejected: loggedEvents('gaming.answer.integrity_rejected') }).toBeUndefined();
  expect(result).toMatchObject({ nextAction: 'answer', reason: 'ACCEPTED_EVIDENCE', evidenceSelected: true, coverageSatisfied: true,
    missingCoverage: [], answer: { provenance: 'arcanos-trinity' } });
  expect(requests).toEqual(REVIEWED_ANSWER_REQUESTS);
  expect(finalFormats).toEqual(['gaming_prose_citations_v1']);
  expect(loggedEvents('gaming.evidence_judge.completed')).toEqual([expect.objectContaining({ status: 'SUPPORTED' })]);
  const { response, sources } = result.answer!;
  const paragraphs = response.split('\n\n');
  expect(writtenAnswer.length).toBeGreaterThan(0);
  for (const { text, cites = scenario.pages[0].url } of writtenAnswer) {
    const number = sources.findIndex(source => source.url === cites) + 1;
    expect(paragraphs).toContain(text + ' [' + number + ']');
    expect(finalEvidence.some(chunk => chunk.sourceIndex === number && chunk.url === cites)).toBe(true);
  }
}

/** Wire the authenticated MCP workflow with controlled external-service seams. */
function harness(backend: boolean, now = Date.now, replayPatchProse = false) {
  if (backend) process.env.ARCANOS_GAMING_HYBRID_BACKEND_DISCOVERY_ENABLED = 'true';
  else delete process.env.ARCANOS_GAMING_HYBRID_BACKEND_DISCOVERY_ENABLED;
  const workflow = createGamingHybridWorkflow({ now, retrieve: async () => ({ context: '', sources: [], evidence: [], sourceKnown: false }),
    // Historical answers predate selection. Replay only the old final output
    // format, keeping CLEAR, both honesty passes, binding and delivery real.
    ...(replayPatchProse ? { generate: async (input, prepared) =>
      (await import('../src/services/gamingPipeline.js')).runGameplayPipeline(input,
        prepared && { ...prepared, gamingPatchSelection: undefined }) } : {}),
    ingest: write as never, evaluateCandidates: async (input, context, dependencies) => {
      const value = await evaluateGamingHybridCandidates(input, context, { ...dependencies, resolveDocument: async (url, maxTextChars, options) => {
        const started = performance.now();
        const document = await resolveGamingDocument(url, sourceTextLimit ?? maxTextChars, options); acquisitionDurations.push(performance.now() - started);
        documents.push(document); return document;
      } });
      evaluations.push({ ...value, actorKey: context.actorKey }); return value;
    } });
  const execute = createGamingMcpExecutor({ hybridQuery: workflow.query, candidates: workflow.candidates, ingestCandidates: workflow.ingest });
  const app = express();
  app.use(createChatGptGamingMcpRouter({ configuration, verification: { keyResolver: jwks, readEnvironmentValue: () => undefined },
    providerAdmission: (_req, _res, next) => next(), execute }));
  let sequence = 0;
  /** Send one signed fixture operation through the real MCP HTTP boundary. */
  async function invoke(name: 'arcanos_gaming_query' | 'arcanos_gaming_hybrid_query' | 'arcanos_gaming_submit_candidates', input: unknown, subject = 'heldout-owner') {
    const now = Math.floor(Date.now() / 1000);
    const token = await new SignJWT({ iss: configuration.issuer, aud: configuration.resource, sub: subject,
      iat: now, exp: now + 300, scope: GAMING_QUERY_SCOPE }).setProtectedHeader({ alg: 'RS256', typ: 'at+jwt', kid: 'heldout-gaming' }).sign(keys.privateKey);
    const response = await request(app).post(GAMING_MCP_PATH).set('Accept', 'application/json, text/event-stream')
      .set('Authorization', `Bearer ${token}`).send({ jsonrpc: '2.0', id: ++sequence, method: 'tools/call', params: { name, arguments: input } });
    if (subject !== 'heldout-owner') return { transportStatus: response.status, body: response.body };
    expect(response.status).toBe(200);
    expect(isGamingMcpOutput(name, response.body.result.structuredContent)).toBe(true);
    expect(JSON.parse(response.body.result.content[0].text)).toEqual(response.body.result.structuredContent);
    return response.body.result.structuredContent as { statusCode: number; result: GamingHybridResponse };
  }
  const payload = { contractVersion: 'gaming-hybrid-v2', game: scenario.game, question: scenario.question,
    ...(scenario.progressPoint ? { progressPoint: scenario.progressPoint } : {}),
    ...(scenario.spoilerTolerance ? { spoilerTolerance: scenario.spoilerTolerance } : {}),
    idempotencyKey: `heldout-query-${scenario.id}`, storagePolicy: 'transient_only' };
  const query = (overrides: Record<string, unknown> = {}) => invoke('arcanos_gaming_hybrid_query', { ...payload, ...overrides }) as Promise<{ statusCode: number; result: GamingHybridResponse }>;
  /** Follow the granted host-search handoff and submit the authored public URLs. */
  async function complete() {
    let result = await query();
    if (!backend) {
      expect(result.result).toMatchObject({ revision: 0, nextAction: 'search', discovery: { continuationRequired: true } });
      expect(searches).toEqual([]); expect(acquired).toEqual([]); expect(stages).toEqual([]);
      const found = await discoverGamingSources({ game: scenario.game, prompt: scenario.question, mode: 'guide', queryVariants: true,
        provider: createBraveGamingSearchProvider() });
      expect(found.discoveryFailureReason).toBeUndefined();
      result = await invoke('arcanos_gaming_submit_candidates', { contractVersion: 'gaming-hybrid-v2',
        workflowId: result.result.workflowId, expectedRevision: result.result.revision, idempotencyKey: `heldout-submit-${scenario.id}`,
        discoveryType: 'gameplay_evidence', candidates: found.candidates.map(candidate => ({ url: candidate.url })) }) as typeof result;
    }
    return result;
  }
  return { query, complete, invoke, payload, workflow };
}

function selectedPassage(catalog: readonly VerifiedClaimEvidence[], probe: RegExp): VerifiedClaimEvidence {
  const row = catalog.find(candidate => probe.test(candidate.text));
  expect(row).toBeDefined();
  return row!;
}

function selectedFact(catalog: readonly VerifiedClaimEvidence[], probe: (fact: EvidenceFact) => boolean): EvidenceClaim {
  const row = catalog.find(candidate => candidate.facts.some(probe));
  expect(row).toBeDefined();
  return evidenceClaim(row!, row!.facts.find(probe)!);
}

/** Under the closed evidence contract the final reply is a selection, so the
 * delivered body is the offered passages the server printed with citations. */
function expectSelectedPassages(response: string | undefined, probes: ReadonlyArray<string | RegExp> = []): string[] {
  expect(sdk.mock.calls.at(-1)?.[0].text?.format).toMatchObject({ name: 'gaming_evidence_claims_v1', strict: true });
  const selection = JSON.parse(finalOutputs.at(-1)!) as { claims: EvidenceClaim[] };
  const printed = [...new Set(selection.claims.map(claim => {
    const row = finalClaimEvidence.find(candidate => candidate.id === claim.evidenceId);
    expect(row).toBeDefined();
    return row!.text + ' [' + row!.sourceNumber + ']';
  }))];
  expect(printed.length).toBeGreaterThan(0);
  for (const passage of printed) expect(response).toContain(passage);
  for (const probe of probes) {
    if (typeof probe === 'string') expect(printed.join('\n\n')).toContain(probe);
    else expect(printed.join('\n\n')).toMatch(probe);
  }
  return printed;
}

/** Find the printed passage that states each authored claim and resolve the
 * citation the server attached to that passage. */
function printedClaimSources(response: string | undefined, sources: ReadonlyArray<{ url: string }> | undefined, claims: readonly Claim[]) {
  const passages = response?.split('\n\n') ?? [];
  return claims.filter(claim => claim.support.length).map(claim => {
    const passage = passages.find(value => claim.support.every(probe => probe.test(value)));
    const index = Number(/\[(\d+)\]$/u.exec(passage ?? '')?.[1]);
    return { claim, passage, index, url: index ? sources?.[index - 1]?.url : undefined };
  });
}

function expectClaimDiagnostics(message: 'integrity_rejected' | 'integrity_retained', counts: Record<string, number>) {
  expect(logger.info).toHaveBeenCalledWith('gaming.answer.' + message, expect.objectContaining({
    claimCounts: expect.objectContaining(counts)
  }));
}

async function submitArticleCandidates(overrides: Record<string, unknown>, urls: readonly string[]) {
  const run = harness(false);
  const initial = await run.query(overrides);
  expect(initial.result.nextAction).toBe('search');
  const submitted = await run.invoke('arcanos_gaming_submit_candidates', {
    contractVersion: 'gaming-hybrid-v2', workflowId: initial.result.workflowId, expectedRevision: initial.result.revision,
    idempotencyKey: 'bound-guide-submit', discoveryType: 'gameplay_evidence', candidates: urls.map(url => ({ url }))
  });
  if (!('result' in submitted)) throw new Error('Expected a signed tool response');
  if (controlledClaimError) throw controlledClaimError;
  return submitted.result;
}

describe('legacy factual delivery through signed tools', () => {
  const game = 'Elden Ring';
  const url = 'https://guides.example.org/acceptance/early-stat';
  const supported = 'In Elden Ring, an early-game Samurai using an Uchigatana can level Vigor first for more health in solo PvE.';
  const body = '<p>Game: Elden Ring.</p><p>' + supported + ' The starting Samurai already meets the Uchigatana requirements, '
    + 'so early stat allocation can focus on surviving mistakes in Limgrave. Raising Vigor before investing heavily in damage stats '
    + 'is a simple survival recommendation, not an optimal damage-build or current-meta claim. This guidance concerns the base game and does not require DLC.</p>';

  it.each(['direct', 'hybrid-v1'].flatMap(tool => [true, false].map(valid => ({ tool, valid }))))(
    '$tool verifies each build recommendation before grounding it (supported=$valid)', async ({ tool, valid }) => {
      process.env.ARCANOS_GAMING_RAG_ENABLED = 'true';
      const question = 'Which stat should an early-game Samurai using an Uchigatana level first?';
      const draft = valid ? supported : supported.replace('Vigor', 'Strength to 99');
      // The page answers the question: Vigor first. The altered draft names a different stat.
      reviewerReading = { statements: [{ says: 'level Vigor first', evidence: ['can level Vigor first'] },
        ...(valid ? [] : [{ says: 'Strength to 99', verdict: 'CONTRADICTED' as const, reason: 'DIFFERENT_SUBJECT' as const, evidence: ['can level Vigor first'] }])],
      request: [{ text: question, status: 'ANSWERED' }] };
      scenario = { id: 'legacy-build', game, question, pages: [{ url, title: 'Elden Ring early-game Samurai stat allocation', body }],
        claims: [], behavioralDraft: draft, finalAnswer: draft + ' [1]' };
      const run = harness(false);
      let answer: string | undefined;
      if (tool === 'direct') {
        const response = await run.invoke('arcanos_gaming_query', { game, mode: 'build', prompt: question, guideUrl: url });
        const result = ('result' in response ? response.result : undefined) as unknown as
          { data?: { response: string; fallbackReason?: string; grounding?: { groundingStatus: string } } };
        expect(result.data?.grounding?.groundingStatus).toBe('grounded');
        if (!valid) expect(result.data?.fallbackReason).toBeDefined();
        answer = result.data?.fallbackReason ? undefined : result.data?.response;
        expect(result.data?.response).not.toContain('Strength to 99');
      } else {
        const contractVersion = 'gaming-hybrid-v1';
        const initial = await run.query({ mode: 'build', contractVersion });
        const submitted = await run.invoke('arcanos_gaming_submit_candidates', { contractVersion,
          workflowId: initial.result.workflowId, discoveryType: 'gameplay_evidence',
          idempotencyKey: 'legacy-build-submit', candidates: [{ url }] });
        if (!('result' in submitted)) throw new Error('Missing signed response');
        answer = submitted.result.answer?.response;
      }
      expect(finalOutputs).toEqual([draft + ' [1]']);
      // Model prose gets the same three audits, whether it is delivered or withheld.
      expect(reviews).toEqual(SEMANTIC_AUDIT_FORMATS);
      if (valid) expect(answer).toContain(supported);
      else {
        expect(answer).toBeUndefined();
        expectRefusedByReview('OTHER_THING');
      }
    });

  const unstatedLocation = 'The blue key is in the palace vault.';
  function askForBlueKey() {
    process.env.ARCANOS_GAMING_RAG_ENABLED = 'true';
    const question = 'Where is the blue key?';
    const draft = unstatedLocation + ' [1]';
    const guide = 'https://heldout-guides.example/elden-ring/where-unresolved';
    scenario = { id: 'legacy-location', game, question, pages: [{ url: guide, title: 'Elden Ring blue key guide',
      body: '<p>Game: Elden Ring.</p><p>In the game Elden Ring, the blue key opens the southern gate. Place the blue key in its matching keyhole and the bridge will lower into the valley beyond the gate.</p>'
        + '<p>Players should return to the southern gate after visiting the village and checking the route to the palace. You can use the checkpoint to restore health and flask charges before proceeding into the dungeon.</p>' }],
      claims: [], behavioralDraft: draft, finalAnswer: draft };
    return harness(false).invoke('arcanos_gaming_query', { game, mode: 'guide', prompt: question, guideUrl: guide });
  }

  // The page says what the blue key opens. It never says where the key is.
  const unstatedReading: AuthoredReading = { statements: [{ says: unstatedLocation, verdict: 'UNSUPPORTED', reason: 'NOT_STATED' }],
    request: [{ text: 'Where is the blue key?', status: 'NOT_ANSWERED' }] };

  it('asks for no direct answer when the supplied page never states the location', async () => {
    reviewerReading = unstatedReading;
    const response = await askForBlueKey();
    expect(JSON.stringify(response)).not.toContain('palace vault');
    expect(requests).toEqual([SEMANTIC_READING_FORMAT]);
    expect(loggedEvents('gaming.evidence_reading.completed')).toEqual([expect.objectContaining({ status: 'NOT_STATED', unansweredParts: 1 })]);
    expect(loggedEvents('gaming.answer.integrity_rejected')).toEqual([expect.objectContaining({ reason: 'UNSUPPORTED_CLAIM' })]);
  });

  it('rejects an unsupported direct location even when conventional prose ignores the requested schema', async () => {
    reviewerReading = 'careless';
    const response = await askForBlueKey();
    expect(finalFormats).toEqual(['gaming_prose_citations_v1']);
    expect(finalOutputs).toEqual([unstatedLocation + ' [1]']);
    expect(JSON.stringify(response)).not.toContain('palace vault');
    // The reply is refused for its form, whatever it says and whatever a reviewer would find, so no review is requested.
    expect(logger.info).toHaveBeenCalledWith('gaming.answer.integrity_rejected', expect.objectContaining({
      reason: 'CITATION_NOT_FOUND', citationResolution: 'MISSING_EVIDENCE_ASSOCIATION'
    }));
    expect(reviews).toEqual([SEMANTIC_READING_FORMAT]);
  });

  it('rejects an unsupported direct location in the requested citation schema after one review', async () => {
    selectCitationBlocks = catalog => [{ text: unstatedLocation, sourceIds: [catalog[0].id] }];
    // A careless evidence reader lets the writer answer. The careful reviews of the answer still stop it.
    reviewerReading = ({ format }) => format === SEMANTIC_READING_FORMAT ? 'careless' : unstatedReading;
    const response = await askForBlueKey();
    expect(finalFormats).toEqual(['gaming_prose_citations_v1']);
    expect(finalOutputs).toEqual([expect.stringContaining(unstatedLocation)]);
    expect(JSON.stringify(response)).not.toContain('palace vault');
    // The review finds the location unstated, and that withholds the answer.
    expectRefusedByReview('UNSUPPORTED');
  });
});

describe('citation binding for the broad Ventures overview', () => {
  const game = 'Star Wars: The Old Republic';
  const directQuestion = 'Tell me more about ventures in Star Wars: The Old Republic 8.0';
  const question = "All right, let's test it. " + directQuestion;
  const url = 'https://www.swtor.com/info/news/game-update-8-0-features-difficulty-modes-and-two-new-ventures/';
  const noteUrl = 'https://www.swtor.com/patchnotes/game-update-8-0-masters-of-the-force/';
  const claim = 'Classic Ventures have five stages.';
  const join = 'Players join Ventures by creating a new Venture character.';
  const rewards = 'Players earn Origin Story gear for completing Venture stages.';
  const offTopic = 'Players use the Legacy Window to track Galactic Seasons objectives.';

  function prepare() {
    scenario = {
      id: 'broad-ventures-citation',
      game,
      question,
      pages: [
        { url, title: 'Game Update 8.0 Features | ' + game, body:
          '<p>Patch: 8.0.</p><p>New features are coming to SWTOR in Game Update 8.0: difficulty modes and two new Ventures.</p>'
          + '<h2>Classic and Expert Ventures</h2><p>In the game ' + game
          + ', Classic Ventures and Expert Ventures are subscriber challenges. '
          + join + ' ' + claim + ' Expert Ventures have eight stages. '
          + rewards + '</p>'
          + '<p>Galactic Seasons have four stages. ' + offTopic + '</p>' },
        { url: noteUrl, title: 'Game Update 8.0 Masters of the Force | ' + game, body:
          '<p>Game: ' + game + '. Game Update 8.0.</p><h2>Classic and Expert Ventures</h2>'
          + '<p>In the game ' + game + ', Ventures require a subscription.</p>' }
      ],
      claims: [{ url, draft: claim, answerProbe: /five stages/u, support: [/five stages/u] }]
    };
  }

  /** The conversational opening asks for nothing. The rest is one request, answered by every supported statement unless named. */
  function asked(prompt = question, answeredBy?: string[]): AuthoredRequestPart[] {
    const opening = prompt.slice(0, -directQuestion.length);
    return [...(opening ? [{ text: opening, status: 'CONTEXT' as const }] : []),
      { text: directQuestion, status: 'ANSWERED', ...(answeredBy ? { answeredBy } : {}) }];
  }

  /** The stage count is supported and answers the question. The second statement gets the reading given here. */
  function writeSecondStatement(statement: WrittenStatement) {
    writeReviewedAnswer([{ says: claim, evidence: [claim] }, statement], asked(question, [claim]));
  }

  function submit(prompt = question, urls = [url, noteUrl]) {
    return submitArticleCandidates({ game, question: prompt, requestedVersion: '8.0',
      semanticAssistance: { version: 'gaming-semantic-v2', interpretation: 'Explain Ventures in Game Update 8.0',
        topic: 'Ventures', evidenceNeed: 'required',
        evidenceRequirements: ['Describe Venture mechanics and types', 'Explain progression and rewards'] } }, urls);
  }

  function prepareDocumentedOverview() {
    prepare();
    // Authored evidence from the selected public passage's factual scope.
    // The live receipt did not retain the withheld answer draft.
    const statements = [
      'Subscribers can create characters specifically for Ventures.',
      'Players must create a new Venture character to enter Ventures.',
      'Classic Ventures run on Veteran difficulty.',
      'Expert Ventures run on Expert difficulty.',
      'A Venture character cannot switch its difficulty.',
      'A character that leaves a Venture cannot rejoin it.',
      'Players can see their Venture progress in the Legacy Window.',
      'Players can see the current Venture stage and its unfinished objectives in the Legacy Window.',
      'Rewards from Ventures reflect the character’s Origin Story.'
    ];
    scenario.pages[0].body = '<p>Patch: 8.0.</p><p>Classic and Expert Ventures are character challenges in '
      + game + '. ' + statements.join(' ') + '</p>';
    scenario.claims = [{ url, draft: statements[2], answerProbe: /Veteran difficulty/u, support: [/Veteran difficulty/u] }];
    return statements;
  }

  // The last column is the same overview in a writer's own words.
  const topics = [
    ['Elden Ring', 'flasks', 'Cerulean Flasks', 'restore focus', 'six charges', 'Players use Cerulean Flasks to restore focus.',
      'With Cerulean Flasks, which hold six charges, you restore focus.'],
    ['The Elder Scrolls V: Skyrim', 'shouts', 'Dragon Shouts', 'affect combat', 'three words', 'Players use Dragon Shouts to affect combat.',
      'A Dragon Shout consists of three words and has an effect in combat.'],
    ['Grand Theft Auto IV', 'races', 'Street Races', 'require a vehicle', 'three checkpoints', 'Players enter Street Races in a vehicle.',
      'You need a vehicle to enter a Street Race, and each one runs through three checkpoints.']
  ] as const;

  /** Submit one authored overview page and return the page's own statement beside the result. */
  async function submitTopic([crossGame, topic, subject, detail, quantity, mechanic, paraphrase]: (typeof topics)[number]) {
    const crossQuestion = 'Tell me more about ' + topic + ' in ' + crossGame + '.';
    const crossSource = 'https://heldout-guides.example/overview/' + topic;
    const crossClaim = subject + ' have ' + quantity + '.';
    scenario = {
      id: 'broad-citation-' + topic, game: crossGame, question: crossQuestion,
      pages: [{ url: crossSource, title: crossGame + ' ' + topic + ' overview',
        body: '<p>In the game ' + crossGame + ', ' + subject + ' ' + detail + '.</p><p>' + crossClaim + ' ' + mechanic + '</p>' }],
      claims: [{ url: crossSource, draft: crossClaim, answerProbe: new RegExp(quantity, 'u'), support: [new RegExp(quantity, 'u')] }]
    };
    if (process.env[evidenceMode] !== 'legacy') {
      writeReviewedAnswer([{ says: paraphrase, evidence: [crossClaim, mechanic] }], [{ text: crossQuestion, status: 'ANSWERED' }]);
    }
    const result = await submitArticleCandidates({ game: crossGame, question: crossQuestion,
      semanticAssistance: { version: 'gaming-semantic-v2', topic, evidenceNeed: 'required' } }, [crossSource]);
    return { result, crossSource, crossClaim, mechanic };
  }

  describe('closed passages in the rollback mode', () => {
    useLegacyMode();

    it('delivers the nine documented overview statements from one acquired passage with its citation and patch notice', async () => {
      const statements = prepareDocumentedOverview();
      selectEvidenceClaims = catalog => ({
        claims: [passageClaim(selectedPassage(catalog, /Veteran difficulty/u))]
      });
      const result = await submit(question, [url]);
      expect(stages).toEqual(['intake', 'reasoning', 'final']);
      expect(sdk.mock.calls.at(-1)?.[0].text?.format).toMatchObject({ name: 'gaming_evidence_claims_v1', strict: true });
      expect(result).toMatchObject({ state: 'answer_ready', evidenceSelected: true, coverageSatisfied: true,
        effectivePatch: '8.0', applicabilityStatus: 'partially_verified', answer: { sources: [{ url }] } });
      expect(result.answer?.response).toContain(statements.join(' ') + ' [1]');
      expect(result.answer?.response).toContain('This answer uses the cited documentation for version 8.0 only.');
    });

    it.each([
      ['a free-form block', (_row: EvidenceClaim) => ({ blocks: [{ text: 'Ventures grant gold at midnight.', sourceIds: [] }] })],
      ['unsupported extra prose', (row: EvidenceClaim) => ({ claims: [{ ...row, value: 'Ventures grant gold at midnight.' }] })],
      ['unknown evidence', (row: EvidenceClaim) => ({ claims: [{ ...row, evidenceId: 'invented-source-id' }] })],
      ['the wrong gameplay subject', (row: EvidenceClaim) => ({ claims: [{ ...row, subjectId: 'wrong-subject' }] })]
    ])('withholds the documented overview if final output names %s', async (_label, propose) => {
      prepareDocumentedOverview();
      selectEvidenceClaims = catalog => propose(passageClaim(selectedPassage(catalog, /Veteran difficulty/u)));
      const result = await submit(question, [url]);
      expect(stages).toEqual(['intake', 'reasoning', 'final']);
      expect(result).toMatchObject({ nextAction: 'stop', evidenceSelected: true, coverageSatisfied: true });
      expect(result.answer).toBeUndefined();
    });

    it('does not present an unrelated sentence from the same acquired paragraph', async () => {
      const statements = prepareDocumentedOverview();
      scenario.pages[0].body = scenario.pages[0].body.replace(statements[7], `${statements[7]} ${offTopic}`);
      selectEvidenceClaims = catalog => ({ claims: [passageClaim(selectedPassage(catalog, /Veteran difficulty/u))] });
      const result = await submit(question, [url]);
      expect(result).toMatchObject({ state: 'answer_ready', evidenceSelected: true, coverageSatisfied: true });
      expect(result.answer?.response).toContain(statements[7]);
      expect(result.answer?.response).not.toContain(offTopic);
    });

    it('keeps legacy prose without a visible citation withheld', async () => {
      prepare();
      omitFinalCitations = true;
      const result = await submit();
      // The answer check withheld this reply, so it is not reported as an outage.
      expect(result).toMatchObject({ coverageSatisfied: true, reason: 'INVALID_GENERATED_ANSWER', nextAction: 'stop' });
      expect(result.answer).toBeUndefined();
      expect(logger.info).toHaveBeenCalledWith('gaming.answer.integrity_rejected', expect.objectContaining({
        reason: 'CITATION_NOT_FOUND', citationResolution: 'MISSING_VISIBLE_CITATION'
      }));
    });

    it('still accepts supported conventional prose with its own visible citation', async () => {
      prepare();
      const result = await submit();
      expect(result).toMatchObject({ state: 'answer_ready', coverageSatisfied: true });
      expect(result.answer?.response).toContain(claim + ' [1]');
    });

    it.each(topics)('binds an authored single-topic overview for %s', async (...topic) => {
      const { result, crossSource, crossClaim, mechanic } = await submitTopic(topic);
      expect(stages).toEqual(['intake', 'reasoning', 'final']);
      expect(result).toMatchObject({ state: 'answer_ready', coverageSatisfied: true });
      // An ordinary overview now selects the acquired passage. The server prints
      // it whole with its citation instead of comparing the model's sentences.
      const [passage] = expectSelectedPassages(result.answer?.response, [crossClaim, mechanic]);
      expect(passage.endsWith(' [1]')).toBe(true);
      expect(result.answer?.sources[0]?.url).toBe(crossSource);
    });
  });

  it('delivers the nine documented overview statements with their citation and patch notice', async () => {
    const statements = prepareDocumentedOverview();
    writeReviewedAnswer(statements.map(text => ({ says: text, evidence: [text] })), asked());
    const result = await submit(question, [url]);
    expectReviewedAnswer(result);
    expect(result).toMatchObject({ effectivePatch: '8.0', applicabilityStatus: 'partially_verified', answer: { sources: [{ url }] } });
    expect(result.answer?.response).toContain('This answer uses the cited documentation for version 8.0 only.');
  });

  it.each(topics)('delivers a single-topic overview for %s in the writer’s own words', async (...topic) => {
    const { result } = await submitTopic(topic);
    expectReviewedAnswer(result);
  });

  it('renders the citation from an independently checked association in the final response', async () => {
    prepare();
    // The draft is a sentence of the cited page and carries no citation of its own.
    writeReviewedAnswer([{ says: claim, evidence: [claim] }], asked());
    const result = await submit();
    expectReviewedAnswer(result);
    expect(result).toMatchObject({ effectivePatch: '8.0', applicabilityStatus: 'partially_verified' });
    expect(result.answer?.response).toContain('This answer uses the cited documentation for version 8.0 only.');
    expect(result.answer?.response).toContain(claim + ' [1]');
    expect(result.answer?.sources[0]?.url).toBe(url);
  });

  it.each([['as asked', question], ['without the conversational opening', directQuestion],
    ['with a typographic apostrophe', question.replace("let's", 'let’s')]])
  ('delivers authored entry, progression, and rewards %s with the exact source binding', async (_label, prompt) => {
    prepare();
    // All three statements are sentences of the cited page. Together they cover the overview.
    writeReviewedAnswer([claim, join, rewards].map(text => ({ says: text, evidence: [text] })), asked(prompt));
    const result = await submit(prompt);
    expectReviewedAnswer(result);
    expect(finalEvidence.some(row => [join, claim, rewards].every(text => row.text.includes(text)))).toBe(true);
    expect(result).toMatchObject({ effectivePatch: '8.0', applicabilityStatus: 'partially_verified' });
    expect(result.answer?.response).toContain('This answer uses the cited documentation for version 8.0 only.');
    expect(result.answer?.sources[0]?.url).toBe(url);
  });

  const constrainedJoin = 'Players join Ventures by creating a new Venture character only if they have an active subscription.';

  it('preserves an authored condition on the same sentence as the entry mechanic', async () => {
    prepare();
    const [page] = scenario.pages;
    page.body = page.body.replace(join, constrainedJoin);
    writeReviewedAnswer([{ says: claim, evidence: [claim] }, { says: constrainedJoin, evidence: [constrainedJoin], conditions: [constrainedJoin] }], asked());
    const result = await submit();
    // Both readings find the restriction, and the answer keeps it.
    expectReviewedAnswer(result);
    expect(finalEvidence.some(row => row.text.includes(constrainedJoin))).toBe(true);
    expect(result.answer?.response).toContain(constrainedJoin + ' [1]');
  });

  it.each([
    ['in the same sentence', constrainedJoin],
    ['in the adjacent dependent sentence', join + ' They can do so only with an active subscription.'],
    ['in the adjacent named condition', join + ' Players can join Ventures only with an active subscription.']
  ])('leaves out an entry mechanic that omits its condition %s', async (_label, source) => {
    prepare();
    const [page] = scenario.pages;
    page.body = page.body.replace(join, source);
    writeReviewedAnswer([{ says: claim, evidence: [claim] }, { says: join, evidence: ['Players join Ventures by creating a new Venture character'],
      conditions: ['active subscription'], conditionsPreserved: false }], asked());
    const result = await submit();
    expect(stages).toEqual(['intake', 'reasoning', 'final']);
    expect(finalEvidence.map(row => row.text)).toEqual(expect.arrayContaining([expect.stringContaining(source)]));
    // The review reports the restriction as dropped. The statement goes, and the one beside it stays.
    expectRefusedByReview('CONDITION_MISSING');
    expectDeliveredInPart(result, [claim], [join + ' [1]']);
  });

  it('withholds an authored entry mechanic when the association names the wrong source URL', async () => {
    prepare();
    reviewerReading = 'careless';
    selectCitationBlocks = catalog => [
      { text: claim, sourceIds: [sourceIdOf(catalog, url)] },
      { text: join + ' [' + sourceNumberOf(url) + '](' + noteUrl + ')', sourceIds: [sourceIdOf(catalog, url)] }
    ];
    const result = await submit();
    expect(result).toMatchObject({ evidenceSelected: true, nextAction: 'stop' });
    expect(result.answer).toBeUndefined();
    expectRefusedBeforeReview('SOURCE_IDENTITY_MISMATCH');
  });

  it('leaves out the source entry mechanic if the final draft attributes it to a former version', async () => {
    prepare();
    const formerScope = 'In Star Wars: The Old Republic 7.0, ' + join;
    // The page describes Game Update 8.0 only.
    writeSecondStatement({ says: formerScope, verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SCOPE' });
    const result = await submit();
    expect(stages).toEqual(['intake', 'reasoning', 'final']);
    // The review finds the version scope unsupported.
    expectRefusedByReview('OTHER_THING');
    expect(result).toMatchObject({ evidenceSelected: true, effectivePatch: '8.0' });
    expectDeliveredInPart(result, [claim], ['7.0']);
  });

  it('takes a claim that the guide is current out of an answer that holds otherwise', async () => {
    prepare();
    const current = 'This guide is still current for the latest patch.';
    writeSecondStatement({ says: current, evidence: [claim] });
    reviewerReading = 'careless';
    const result = await submit();
    expect(reviews).toEqual(SEMANTIC_AUDIT_FORMATS);
    expectDeliveredInPart(result, [claim], [current]);
  });

  // `refused` is the review check that withholds the answer. Careless models approve the last two rows, so the
  // backend's own number and citation checks stop them.
  it.each<[string, string, Omit<AuthoredStatement, 'says'> | 'careless', string | undefined]>([
    ['off-topic but source-backed', 'Galactic Seasons have four stages.',
      { evidence: ['Galactic Seasons have four stages.'], unasked: true }, 'STRAY'],
    ['off-topic source-backed description', offTopic, { evidence: [offTopic], unasked: true }, 'STRAY'],
    ['unsupported entry mechanic', 'Players join Ventures by upgrading an existing Venture character.',
      { verdict: 'CONTRADICTED', reason: 'DIFFERENT_SUBJECT', evidence: [join] }, 'OTHER_THING'],
    ['inconsistent count', 'Expert Ventures have nine stages.',
      { verdict: 'CONTRADICTED', reason: 'NUMERIC_MISMATCH', evidence: ['Expert Ventures have eight stages.'] }, 'CONTRADICTED'],
    ['unassessed additional claim', 'Expert Ventures emit gold light at midnight.',
      { verdict: 'UNSUPPORTED', reason: 'NOT_STATED' }, 'UNSUPPORTED'],
    ['inconsistent count in digits', 'Expert Ventures have 9 stages.', 'careless', 'NUMERIC_MISMATCH'],
    ['unknown inline reference', 'Expert Ventures have eight stages. [99]', 'careless', undefined]
  ])('delivers a bound overview without its %s claim', async (label, unsupported, reading, refused) => {
    prepare();
    writeSecondStatement({ says: unsupported, ...(reading === 'careless' ? {} : reading) });
    if (reading === 'careless') reviewerReading = 'careless';
    const result = await submit();
    if (refused) expectRefusedByReview(refused);
    else expectRefusedBeforeReview('UNKNOWN_SOURCE_IDENTIFIER');
    expect(stages).toEqual(['intake', 'reasoning', 'final']);
    if (!refused) {
      expect(result).toMatchObject({ nextAction: 'stop' });
      return expect(result.answer).toBeUndefined();
    }
    if (!label.startsWith('off-topic')) return expectDeliveredInPart(result, [claim], [unsupported]);
    // The page states it and nobody asked for it. It goes without a word, and what was asked for is complete.
    expect(finalEvidence.some(row => row.text.includes(unsupported))).toBe(true);
    expect(result).toMatchObject({ nextAction: 'answer', reason: 'ACCEPTED_EVIDENCE', coverageSatisfied: true });
    expect(result.answer!.response).toContain(claim);
    expect(result.answer!.response).not.toContain(unsupported);
    expect(result.answer!.response).not.toContain('could not be verified from');
  });

  it('rejects an unknown source association for an otherwise supported claim', async () => {
    prepare();
    writeReviewedAnswer([{ says: claim, evidence: [claim] }], asked());
    selectCitationBlocks = () => [{ text: claim, sourceIds: ['source_000000000000000000000000'] }];
    const result = await submit();
    expect(result).toMatchObject({ nextAction: 'stop' });
    expect(result.answer).toBeUndefined();
    expectRefusedBeforeReview('UNKNOWN_SOURCE_IDENTIFIER');
  });

  it.each([['without a visible citation', true], ['with its own visible citation', false]])(
    'refuses a supported reply outside the citation JSON %s before any review', async (_label, omitCitation) => {
      prepare();
      reviewerReading = { statements: [{ says: claim, evidence: [claim] }], request: asked() };
      omitFinalCitations = omitCitation;
      const result = await submit();
      expect(finalOutputs).toEqual([omitCitation ? claim : claim + ' [1]']);
      expect(result).toMatchObject({ state: 'temporarily_unavailable', coverageSatisfied: false,
        reason: 'INVALID_GENERATED_ANSWER', nextAction: 'stop' });
      expect(result.answer).toBeUndefined();
      // Reviewed prose needs the backend's own citation binding. Without it the reply is refused after the three writer requests.
      expectRefusedBeforeReview('MISSING_EVIDENCE_ASSOCIATION');
    });
});

describe('exact specialist guide through required-source delivery', () => {
  const url = 'https://swtorista.com/articles/swtor-ventures-guide/';
  const game = 'Star Wars: The Old Republic';
  const question = 'How many stages are in Classic Ventures in Star Wars: The Old Republic 8.0?';
  const stagesClaim = 'Classic Ventures have five stages.';

  function prepareSpecialistGuide(scoped: boolean, sourceMetadata = '', asked = question) {
    scenario = {
      id: 'exact-ventures-guide', game, question,
      // Authored publisher bytes retain the ownership sentence shape. Navigation
      // is irrelevant to the claimed version, even at the required URL.
      pages: [{ url, title: 'SWTOR Ventures Guide',
        body: (scoped ? '<p>Patch: 8.0.</p>' : '') + sourceMetadata
          + '<p>Choose an activity when creating a level-one character. Open the objectives panel after creating the character.</p>'
          + '<h2>Classic Ventures</h2><p>Creating a SWTOR Classic Venture character starts a sequence of class objectives on Veteran difficulty.</p>'
          + '<p>' + stagesClaim + ' Complete the objectives in each stage to advance.</p>',
        afterArticle: '<nav><a href="/8-0">Game Update 8.0</a><a href="/other">Diablo IV</a></nav>' }],
      claims: [{ url, draft: stagesClaim, answerProbe: /five stages/u, support: [/five stages/u] }]
    };
    writeReviewedAnswer([{ says: 'A Classic Venture runs through five stages.', evidence: [stagesClaim] }], [{ text: asked, status: 'ANSWERED' }]);
  }

  it('cites the documented release scope for the independently verified version', async () => {
    prepareSpecialistGuide(true);
    const result = await submitArticleCandidates({
      game, question, requestedVersion: '8.0',
      semanticAssistance: { version: 'gaming-semantic-v2', evidenceNeed: 'specific_source', requiredSourceUrl: url,
        topic: 'Classic Ventures', evidenceRequirements: ['Number of stages in Classic Ventures'] }
    }, [url]);
    expect(acquired).toEqual([url]);
    expect(evaluations.at(-1)?.evaluations[0].stages.identity).toMatchObject({ status: 'passed' });
    expect(evaluations.at(-1)?.accepted[0]?.freshness.patch).toBe('8.0');
    expect(result).toMatchObject({ state: 'answer_ready', coverageSatisfied: true, evidenceSelected: true, effectivePatch: '8.0',
      freshnessStatus: 'unverified', applicabilityStatus: 'partially_verified', answer: { sources: [{ url }] } });
    expect(result.answer?.response).toContain('This answer uses your supplied guide for version 8.0 only.');
    expectReviewedAnswer(result);
  });

  it('delivers only the guide-supported preview after an owner-bound source handoff', async () => {
    const asked = 'Tell me more about Ventures in Star Wars: The Old Republic 8.0';
    prepareSpecialistGuide(false, '<p>These activities are planned for release on December 15, 2026.</p>', asked);
    const page = scenario.pages[0];
    // A separate publisher layout reaches the applicability search bound while
    // the complete article and its independently acquired gameplay claims survive.
    scenario = { ...scenario, pages: [{ ...page, afterArticle: page.afterArticle
      + '<div>' + '<span></span>'.repeat(33) + '<ul><li>Related index</li></ul></div>' }] };
    const run = harness(false);
    const initial = await run.query({ question: asked,
      requestedVersion: '8.0',
      semanticAssistance: { version: 'gaming-semantic-v2', evidenceNeed: 'specific_source', requiredSourceUrl: url,
        topic: 'Classic Ventures' } });
    expect(initial.result).toMatchObject({ nextAction: 'search', discovery: { continuationRequired: true } });
    expect(stages).toEqual([]);
    const completed = await run.invoke('arcanos_gaming_submit_candidates', {
      contractVersion: 'gaming-hybrid-v2', workflowId: initial.result.workflowId, expectedRevision: initial.result.revision,
      idempotencyKey: 'qualified-ventures-guide', discoveryType: 'gameplay_evidence', candidates: [{ url }]
    });
    if (!('result' in completed)) throw new Error('Expected a signed tool response');
    const { result } = completed;
    expect(acquired).toEqual([url]);
    expect(evaluations.at(-1)?.evaluations[0].stages.identity).toMatchObject({ status: 'passed' });
    const freshness = evaluations.at(-1)?.accepted[0]?.freshness;
    expect(freshness).toMatchObject({ metadataUnverified: true, sourcePreview: true });
    expect(freshness?.patch).toBeUndefined();
    expect(result).toMatchObject({ state: 'answer_ready', evidenceSelected: true, coverageSatisfied: true,
      freshnessStatus: 'unverified', applicabilityStatus: 'unverified', answer: { sources: [{ url }] } });
    expect(result.effectivePatch).toBeUndefined();
    expect(result.answer?.response).toContain('This information comes from pre-release documentation.');
    expect(result.answer?.response).toContain('Compatibility with game version 8.0 has not been independently verified.');
    expect(result.answer?.response).not.toMatch(/published on (?:December 15|2026-12-15)/iu);
    expectReviewedAnswer(result);
  });

  /** The frontend's reading of the question names a wrong count. */
  const submitWithHint = () => submitArticleCandidates({ game, question, requestedVersion: '8.0',
    semanticAssistance: { version: 'gaming-semantic-v2', evidenceNeed: 'specific_source', requiredSourceUrl: url,
      interpretation: 'Classic Ventures purportedly have seven stages in the 8.0 release.',
      topic: 'Classic Ventures', evidenceRequirements: ['Number of stages in Classic Ventures'] } }, [url]);

  describe('closed passages in the rollback mode', () => {
    useLegacyMode();

    it.each([{ value: '', delivered: true }, { value: '7', delivered: false }])
    ('checks the qualified passage independently of unverified frontend and final quantity hints ($delivered)', async ({ value, delivered }) => {
      prepareSpecialistGuide(false);
      selectEvidenceClaims = catalog => ({ claims: [
        { ...passageClaim(selectedPassage(catalog, /five stages/u)), ...(value ? { value } : {}) }
      ] });
      const result = await submitWithHint();
      expect(stages).toEqual(['intake', 'reasoning', 'final']);
      if (delivered) {
        expect(result.answer?.response).toMatch(/(?:five|5) stages?\. \[1\]/iu);
        expect(result.answer?.response).not.toMatch(/(?:seven|7) stages?/iu);
        expect(result.applicabilityStatus).toBe('unverified');
        expect(result.effectivePatch).toBeUndefined();
      } else {
        expect(result.answer).toBeUndefined();
      }
    });
  });

  it('answers with the acquired count and not with the count the frontend suggested', async () => {
    prepareSpecialistGuide(false);
    const result = await submitWithHint();
    expectReviewedAnswer(result);
    expect(result.answer?.response).not.toMatch(/(?:seven|7) stages?/iu);
    expect(result.applicabilityStatus).toBe('unverified');
    expect(result.effectivePatch).toBeUndefined();
  });

  // A count in words is the reviewer's to judge. A count in digits is refused by the backend, also when every model approves it.
  it.each([['Classic Ventures have seven stages.', 'CONTRADICTED'], ['Classic Ventures have 7 stages.', 'NUMERIC_MISMATCH']])(
    'withholds the count the frontend suggested when the writer repeats it: %s', async (says, refused) => {
      prepareSpecialistGuide(false);
      writeReviewedAnswer([{ says, verdict: 'CONTRADICTED', reason: 'NUMERIC_MISMATCH', evidence: [stagesClaim] }], [{ text: question, status: 'ANSWERED' }]);
      if (refused === 'NUMERIC_MISMATCH') reviewerReading = 'careless';
      const result = await submitWithHint();
      expect(result.answer).toBeUndefined();
      expectRefusedByReview(refused);
    });

  it.each([url, 'What if I present a guide ' + url, `How about [this guide](${url})?`,
    `Here is ${url}`, `[SWTOR Ventures Guide](${url})`])
  ('asks for missing gameplay scope before acquiring %s', async handoff => {
    prepareSpecialistGuide(true);
    const run = harness(false);
    const result = await run.query({ question: handoff, requestedVersion: '8.0',
      semanticAssistance: { version: 'gaming-semantic-v2', evidenceNeed: 'specific_source', requiredSourceUrl: url,
        topic: 'Classic Ventures', evidenceRequirements: ['Number of stages in Classic Ventures'] } });
    expect(result.result).toMatchObject({ state: 'clarification_required', nextAction: 'clarify',
      reason: 'GUIDE_GAMEPLAY_QUESTION_REQUIRED', evidenceSelected: false });
    expect(result.result).toMatchObject({ clarification: expect.stringMatching(/gameplay question.*link/iu) });
    expect(result.result.workflowId).toBeUndefined();
    expect(result.result.answer).toBeUndefined();
    expect(acquired).toEqual([]);
    expect(stages).toEqual([]);
  });

  it.each([`Here is [SWTOR Ventures Guide](${url}). ${question}`, `[${question}](${url})`,
    `[Please explain Classic Venture stages](${url})`])
  ('keeps the gameplay question associated with %s', async requestedQuestion => {
    prepareSpecialistGuide(true);
    const run = harness(false);
    const result = await run.query({ question: requestedQuestion, requestedVersion: '8.0',
      semanticAssistance: { version: 'gaming-semantic-v2', evidenceNeed: 'specific_source', requiredSourceUrl: url } });
    expect(result.result).toMatchObject({ workflowId: expect.any(String), nextAction: 'search' });
    expect(acquired).toEqual([]);
    expect(stages).toEqual([]);
  });

  it('retains the established player question when the owner supplies a guide during pending discovery', async () => {
    prepareSpecialistGuide(true);
    const run = harness(false);
    const initial = await run.query({ requestedVersion: '8.0',
      semanticAssistance: { version: 'gaming-semantic-v2', evidenceNeed: 'required' } });
    expect(initial.result).toMatchObject({ nextAction: 'search', discovery: { continuationRequired: true } });
    const candidate = { contractVersion: 'gaming-hybrid-v2', workflowId: initial.result.workflowId,
      expectedRevision: initial.result.revision, idempotencyKey: 'pending-guide-handoff', candidates: [{ url }] };
    const foreign = await run.workflow.candidates(candidate, { actorKey: 'foreign-guide-owner' });
    expect(foreign).toMatchObject({ status: 404, body: { reason: 'WORKFLOW_UNAVAILABLE' } });
    const stale = await run.invoke('arcanos_gaming_submit_candidates', { ...candidate,
      expectedRevision: (initial.result.revision ?? 0) + 1 });
    expect(stale).toMatchObject({ statusCode: 409, result: { reason: 'STALE_WORKFLOW_REVISION' } });
    const unrelatedQuery = await run.query({ question: url, idempotencyKey: 'new-guide-query',
      workflowId: initial.result.workflowId, expectedRevision: initial.result.revision, requestedVersion: '8.0',
      semanticAssistance: { version: 'gaming-semantic-v2', evidenceNeed: 'specific_source', requiredSourceUrl: url } });
    expect(unrelatedQuery.result.reason).toBe('CLARIFICATION_NOT_PENDING');
    expect(acquired).toEqual([]);
    const completed = await run.invoke('arcanos_gaming_submit_candidates', candidate);
    if (!('result' in completed)) throw new Error('Expected a signed tool response');
    if (controlledClaimError) throw controlledClaimError;
    expect(completed.result).toMatchObject({ state: 'answer_ready', coverageSatisfied: true,
      evidenceSelected: true, effectivePatch: '8.0', answer: { sources: [{ url }] } });
    expectReviewedAnswer(completed.result);
    const closed = await run.invoke('arcanos_gaming_submit_candidates', { ...candidate,
      idempotencyKey: 'completed-guide-handoff', expectedRevision: completed.result.revision });
    expect(closed).toMatchObject({ statusCode: 409, result: { reason: 'WORKFLOW_CLOSED' } });
    const fresh = await run.query({ question: url, idempotencyKey: 'fresh-after-guide-answer', requestedVersion: '8.0',
      semanticAssistance: { version: 'gaming-semantic-v2', evidenceNeed: 'specific_source', requiredSourceUrl: url } });
    expect(fresh.result).toMatchObject({ nextAction: 'clarify', reason: 'GUIDE_GAMEPLAY_QUESTION_REQUIRED' });
    expect(fresh.result.workflowId).toBeUndefined();
    expect(acquired).toEqual([url]);
    // The closed workflow and the fresh question cost no model request.
    expect(requests).toEqual(REVIEWED_ANSWER_REQUESTS);
  });
});

describe('qualified source evidence through signed Gaming MCP', () => {
  const fixtures = [
    { dateSource: 'authored publication date', game: 'Elden Ring', topic: 'flasks', subject: 'Cerulean Flasks', setup: 'restore focus', quantity: 'six charges',
      patch: '1.17.2', scope: '<p>Published at: 2023-05-18.</p>', expectedDate: '2023-05-18', dateKind: /published/iu },
    { dateSource: 'authored update date', game: 'The Elder Scrolls V: Skyrim', topic: 'shouts', subject: 'Dragon Shouts',
      setup: 'affect combat', quantity: 'three words', patch: '1.6', scope: '<p>Source updated at: 2024-04-15.</p>',
      expectedDate: '2024-04-15', dateKind: /updated/iu },
    { dateSource: 'canonical HTML update metadata', game: 'The Elder Scrolls V: Skyrim', topic: 'shouts', subject: 'Dragon Shouts',
      setup: 'affect combat', quantity: 'three words', patch: '1.6', scope: '', modifiedAt: '2024-04-15',
      expectedDate: '2024-04-15', dateKind: /updated/iu },
    { dateSource: 'acquisition time only', game: 'Grand Theft Auto IV', topic: 'races', subject: 'Street Races',
      setup: 'require a vehicle', quantity: 'three checkpoints',
      patch: '1.2.0', scope: '', expectedDate: undefined, dateKind: /accessed/iu }
  ];

  function prepareQualified(fixture: (typeof fixtures)[number], {
    documentGame = fixture.game, scope = fixture.scope
  } = {}) {
    const { game, topic, subject, setup, patch, quantity, modifiedAt } = fixture;
    const question = 'Tell me more about ' + topic + ' in ' + game + ' ' + patch;
    const source = 'https://heldout-guides.example/qualified/' + topic;
    const claim = subject + ' have ' + quantity + '.';
    scenario = { id: 'qualified-' + topic, game, question,
      pages: [{ url: source, title: documentGame + ' ' + topic + ' guide',
        ...(modifiedAt ? { head: `<link rel="canonical" href="${source}"><meta property="article:modified_time" content="${modifiedAt}">` } : {}),
        body: scope + '<p>In the game ' + documentGame + ', ' + subject + ' ' + setup + '.</p><p>' + claim + '</p>',
        afterArticle: '<nav>Site guide index updated on 2099-01-01</nav>' }],
      claims: [{ url: source, draft: claim, answerProbe: new RegExp(quantity, 'u'), support: [new RegExp(quantity, 'u')] }]
    };
    selectEvidenceClaims = catalog => ({ claims: [passageClaim(selectedPassage(catalog, new RegExp(quantity, 'u')))] });
    if (process.env[evidenceMode] !== 'legacy') writeReviewedAnswer([{ says: claim, evidence: [claim] }], [{ text: question, status: 'ANSWERED' }]);
    const input = { game, question, requestedVersion: patch, semanticAssistance: { version: 'gaming-semantic-v2',
      topic, evidenceNeed: 'specific_source', requiredSourceUrl: source } };
    return { source, claim, input };
  }

  /** Both lanes deliver the acquired fact under the same server-owned date and compatibility notices. */
  async function deliverQualified(fixture: (typeof fixtures)[number]) {
    const { source, claim, input } = prepareQualified(fixture);
    const result = await submitArticleCandidates(input, [source]);
    expect(result).toMatchObject({ state: 'answer_ready', evidenceSelected: true, coverageSatisfied: true,
      applicabilityStatus: 'unverified', freshnessStatus: 'unverified', answer: { sources: [{ url: source }] } });
    expect(result.effectivePatch).toBeUndefined();
    expect(result.answer?.sources[0]?.patchVersion).toBeUndefined();
    const response = result.answer!.response;
    expect(response).toContain(claim + ' [1]');
    expect(response).toMatch(fixture.dateKind);
    expect(response).toContain(fixture.expectedDate ?? result.answer!.sources[0].fetchedAt!.slice(0, 10));
    expect(response).toContain(fixture.patch);
    expect(response).toMatch(/compatibility[\s\S]*(?:unverified|not been (?:independently )?verified|could not be verified)/iu);
    expect(response).not.toContain('2099');
    if (!fixture.expectedDate) {
      expect(response).toMatch(/publication date/iu);
      expect(response).not.toMatch(/published on \d{4}/iu);
    }
    return result;
  }

  it.each(fixtures)('binds the $game guide to its acquired facts with $dateSource', async fixture => {
    expectReviewedAnswer(await deliverQualified(fixture));
  });

  it('withholds an answer that dates its source itself, and takes a claim that the guide is current out of one, whoever approves them', async () => {
    const fixture = fixtures[0];
    const { source, claim, input } = prepareQualified(fixture);
    for (const [says, delivered] of [['This guide was published on 2024-01-02.', false], ['This guide is still current for the latest patch.', true]] as const) {
      writeReviewedAnswer([{ says: claim, evidence: [claim] }, { says, evidence: [claim] }], [{ text: scenario.question, status: 'ANSWERED' }]);
      reviewerReading = 'careless';
      const result = await submitArticleCandidates(input, [source]);
      expect(JSON.stringify(result)).not.toContain(says);
      // Where an answer comes from is for the server to say. Whether a guide still holds is too, and a sentence about that is taken out.
      expect([says, result.reason, result.answer?.response.includes(claim)]).toEqual([says, delivered ? 'ACCEPTED_PARTIAL_EVIDENCE' : 'INVALID_GENERATED_ANSWER', delivered || undefined]);
    }
  });

  it.each([
    { label: 'confirmed other version', documentGame: fixtures[0].game, scope: '<p>Patch: 1.09.</p>' },
    { label: 'wrong acquired game', documentGame: fixtures[1].game, scope: '' }
  ])('withholds compatibility for $label', async ({ documentGame, scope }) => {
    const { source, input } = prepareQualified(fixtures[0], { documentGame, scope });
    const result = await submitArticleCandidates(input, [source]);
    expect(result.answer).toBeUndefined();
    expect(result.evidenceSelected).toBe(false);
    expect(stages).toEqual([]);
  });

  it('preserves explicit current-version verification even when a supplied guide supports the mechanic', async () => {
    const { source, input } = prepareQualified(fixtures[1]);
    const result = await submitArticleCandidates({ ...input,
      requestedVersion: undefined, question: 'Verify whether this guide to shouts applies to the current patch of Skyrim.',
      semanticAssistance: { ...input.semanticAssistance, evidenceNeed: 'current_patch' } }, [source]);
    expect(acquired).toEqual([source]);
    expect(result.answer).toBeUndefined();
    expect(result.effectivePatch).toBeUndefined();
    expect(result.applicabilityStatus).not.toBe('verified_current');
    expect(stages).toEqual([]);
  });

  it('preserves the requirement to verify the specific release before delivering guidance', async () => {
    const { source, input } = prepareQualified(fixtures[0]);
    const result = await submitArticleCandidates({ ...input,
      question: input.question + '. Only use evidence independently verified for this version.' }, [source]);
    expect(result.answer).toBeUndefined();
    expect(result.effectivePatch).toBeUndefined();
    expect(stages).toEqual([]);
  });

  it('withholds a mechanic when the acquired currentness-unknown guide only gives a location', async () => {
    const { source, input } = prepareQualified(fixtures[0]);
    scenario = { ...scenario, pages: [{ ...scenario.pages[0],
      body: '<p>In the game Elden Ring, Cerulean Flasks are found at the stone tower.</p>' }] };
    const question = 'How do Cerulean Flasks work in Elden Ring 1.17.2?';
    writeReviewedAnswer([{ says: 'Cerulean Flasks are found at the stone tower.', evidence: ['Cerulean Flasks are found at the stone tower'] }],
      [{ text: question, status: 'NOT_ANSWERED' }]);
    const result = await submitArticleCandidates({ ...input, question }, [source]);
    // The evidence is read once. It locates the flasks and never says how they work, so no writer is asked.
    expectUnansweredHandoff(result, ['how do cerulean flasks work in elden ring']);
  });

  // A wrong source date is refused before any review, and the answer with it, also when every model approves it. The other two are for the reviewer.
  it.each([
    { label: 'inaccurate source date', extra: 'Source published on 1999-02-01.', beforeReview: 'UNSUPPORTED_CURRENTNESS_CLAIM' },
    { label: 'unsupported compatibility assurance', extra: 'This guide is verified for the requested patch.', beforeReview: undefined },
    { label: 'invented mechanic', extra: 'Cerulean Flasks reset the daily quest.', beforeReview: undefined }
  ])('delivers no $label', async ({ extra, beforeReview }) => {
    const { source, input, claim } = prepareQualified(fixtures[0]);
    writeReviewedAnswer([{ says: claim, evidence: [claim] }, { says: extra, verdict: 'UNSUPPORTED', reason: 'NOT_STATED' }],
      [{ text: input.question, status: 'ANSWERED' }]);
    if (beforeReview) reviewerReading = 'careless';
    const result = await submitArticleCandidates(input, [source]);
    expect(finalOutputs[0]).toContain(extra);
    if (beforeReview) {
      expect(result.answer).toBeUndefined();
      expect(requests).toEqual(WRITER_REQUESTS);
      return expect(loggedEvents('gaming.answer.integrity_rejected')).toEqual([expect.objectContaining({ reason: beforeReview })]);
    }
    expectRefusedByReview('NOT_STATED');
    expectDeliveredInPart(result, [claim], [extra]);
  });

  it('withholds reviewed prose that names a source the server never offered', async () => {
    const { source, input, claim } = prepareQualified(fixtures[0]);
    selectCitationBlocks = () => [{ text: claim, sourceIds: ['invented-source-id'] }];
    const result = await submitArticleCandidates(input, [source]);
    expect(result.answer).toBeUndefined();
    expectRefusedBeforeReview('UNKNOWN_SOURCE_IDENTIFIER');
  });

  describe('closed passages in the rollback mode', () => {
    useLegacyMode();

    it.each(fixtures)('binds the $game guide to its acquired facts with $dateSource', async fixture => {
      await deliverQualified(fixture);
      expect(stages).toEqual(['intake', 'reasoning', 'final']);
      expect(finalFormats).toEqual(['gaming_evidence_claims_v1']);
    });

    it.each([
      { label: 'inaccurate source date', extra: 'Source published on 1999-02-01.' },
      { label: 'unsupported compatibility assurance', extra: 'This guide is verified for the requested patch.' },
      { label: 'invented mechanic', extra: 'Cerulean Flasks reset the daily quest.' }
    ])('withholds free-form final output with $label', async ({ extra }) => {
      const { source, input, claim } = prepareQualified(fixtures[0]);
      selectEvidenceClaims = () => claim + ' [1]\n\n' + extra;
      const result = await submitArticleCandidates(input, [source]);
      expect(result.answer).toBeUndefined();
      expect(stages).toEqual(['intake', 'reasoning', 'final']);
      expect(finalOutputs[0]).toContain(extra);
    });

    it('withholds a fabricated evidence association in the qualified lane', async () => {
      const { source, input } = prepareQualified(fixtures[0]);
      selectEvidenceClaims = catalog => ({ claims: [{ ...passageClaim(catalog[0]), evidenceId: 'invented-source-id' }] });
      const result = await submitArticleCandidates(input, [source]);
      expect(result.answer).toBeUndefined();
      expect(stages).toEqual(['intake', 'reasoning', 'final']);
    });
  });
});

describe('grounded mechanic guidance regressions from #1630', () => {
  const guardCounter = {
    game: 'Elden Ring',
    question: 'How do I perform a guard counter in Elden Ring?',
    url: 'https://gaming-behavioral.example/elden-ring/guard-counter-location',
    title: 'Elden Ring guard counter tutorial location',
    body: '<p>In the game Elden Ring, the guard counter tutorial is in the Cave of Knowledge. The guard counter tutorial location is near the beginning of the game.</p>'
  };
  const payAndSpray = {
    game: 'Grand Theft Auto IV',
    question: "How do I lose the cops with Pay 'n' Spray in GTA IV?",
    url: 'https://gaming-behavioral.example/gta-iv/pay-n-spray',
    title: "GTA IV Pay 'n' Spray guide",
    body: "<p>In the game Grand Theft Auto IV, drive into a Pay 'n' Spray to clear the wanted level only if the police cannot see you enter. If police can see the car, keep out of sight before driving into Pay 'n' Spray.</p>",
    topic: "Pay 'n' Spray"
  };
  const prerequisite = 'only if the police cannot see you enter';
  type Judged = Omit<AuthoredStatement, 'says'>;
  /** The proposal keeps the page's fact and loses or changes the prerequisite, says the opposite of it, or keeps it. */
  const lost: Judged = { evidence: [prerequisite], conditions: [prerequisite], conditionsPreserved: false };
  const reversed: Judged = { verdict: 'CONTRADICTED', reason: 'NEGATION', evidence: [prerequisite] };
  const kept: Judged = { evidence: [prerequisite], conditions: [prerequisite] };
  const changedPrerequisites: ReadonlyArray<[string, Judged]> = [
    ["Drive into a Pay 'n' Spray to clear your wanted level even when the police see you enter.", reversed],
    ["Drive into a Pay 'n' Spray to clear your wanted level.", lost],
    ["Even if the police see you enter, drive into a Pay 'n' Spray to clear your wanted level.", reversed],
    ["Only if the police cannot see you enter, drive into a Pay 'n' Spray to clear your wanted level, even if they see you.", reversed],
    ["Drive into a Pay 'n' Spray to clear your wanted level only if the police are already chasing you.", lost],
    ["Enter a Pay 'n' Spray to clear the wanted level even if the police see you enter.", reversed],
    ["Drive into a Pay 'n' Spray to lose your wanted level even if the police see you enter.", reversed],
    ["Your wanted level is cleared by entering Pay 'n' Spray even if the police see you enter.", reversed],
    ["Pay 'n' Spray clears your wanted level. Police can see you enter.", lost]
  ];
  const faithfulPrerequisites = [
    "Drive into a Pay 'n' Spray to clear the wanted level only if the police cannot see you enter.",
    "Drive into a Pay 'n' Spray to clear your wanted level only if the police can't see you enter.",
    "Only if the police cannot see you enter, drive into a Pay 'n' Spray to clear the wanted level.",
    "Your wanted level is cleared by entering Pay 'n' Spray only if the police cannot see you enter.",
    "Enter a Pay 'n' Spray to lose your wanted level. This only works if the police cannot see you enter."
  ];

  async function submit(fixture: typeof guardCounter & { topic?: string }, proposed: string, read?: Judged,
    status: AuthoredRequestPart['status'] = 'ANSWERED') {
    const { game, question, url, title, body, topic } = fixture;
    scenario = { id: 'unsafe-delivery-regression', game, question, pages: [{ url, title, body }],
      claims: [{ url, draft: proposed, answerProbe: /\S/u, support: [] }] };
    // Every sentence of the proposal gets the same reading and stays in its one paragraph.
    if (read) writeReviewedAnswer(proposed.split(/(?<=\.) /u).map(says => ({ says, ...read })), [{ text: question, status }], [{ text: proposed }]);
    return submitArticleCandidates({ mode: 'guide', semanticAssistance: {
      version: 'gaming-semantic-v2', evidenceNeed: 'required', ...(topic ? { topic } : {})
    } }, [url]);
  }

  it('withholds guard counter instructions when the source only locates the tutorial', async () => {
    const result = await submit(guardCounter, 'Use a light attack to start a guard counter.', { verdict: 'UNSUPPORTED', reason: 'NOT_STATED' }, 'NOT_ANSWERED');
    expect(documents).toHaveLength(1);
    // The closed procedure finds no steps on this page, and neither does the reading.
    expectUnansweredHandoff(result, ['how do i perform a guard counter in']);
  });

  it('delivers the same source when the player asks where the tutorial is', async () => {
    const result = await submit({ ...guardCounter, question: 'Where is the guard counter tutorial in Elden Ring?' },
      'You find the guard counter tutorial in the Cave of Knowledge.', { evidence: ['the guard counter tutorial is in the Cave of Knowledge'] });
    expectReviewedAnswer(result);
    expect(result.answer?.sources[0]?.url).toBe(guardCounter.url);
  });

  it('delivers guard counter instructions supported by the source', async () => {
    const steps = 'To perform a guard counter, block an enemy attack, then immediately use a strong attack.';
    const result = await submit({ ...guardCounter, body: `<p>In the game Elden Ring, ${steps}</p>` }, steps, { evidence: [steps] });
    expect(result).toMatchObject({ state: 'answer_ready', coverageSatisfied: true });
    // The server prints a bound procedure itself. It is reviewed like prose: one reading of its evidence is not enough.
    expect(finalFormats).toEqual(['gaming_gameplay_selection_v1']);
    expect(requests).toEqual(REVIEWED_ANSWER_REQUESTS);
    expect(result.answer?.response).toMatch(/block an enemy attack.*strong attack.*\[1\]/iu);
    expect(result.answer?.sources[0]?.url).toBe(guardCounter.url);
  });

  it.each(changedPrerequisites)('withholds a writer that changes or drops the prerequisite: %s', async (proposed, read) => {
    const result = await submit(payAndSpray, proposed, read);
    expect(finalEvidence[0]?.text).toContain('only if the police cannot see you enter. If police can see the car, keep out of sight');
    expect(result.answer).toBeUndefined();
    expect(result).toMatchObject({ nextAction: 'stop', reason: 'INVALID_GENERATED_ANSWER' });
    if (read === lost) expectRefusedByReview('CONDITION_MISSING');
    else expectRefusedByReview('REVERSED');
  });

  it.each(faithfulPrerequisites)('delivers the prerequisite in the writer’s own wording: %s', async proposed => {
    expectReviewedAnswer(await submit(payAndSpray, proposed, kept));
  });

  describe('closed passages in the rollback mode', () => {
    useLegacyMode();

    it.each(changedPrerequisites)('withholds a changed or missing prerequisite: %s', async proposed => {
      selectEvidenceClaims = catalog => ({ claims: [
        { ...passageClaim(selectedPassage(catalog, /only if the police cannot see you enter/u)), value: proposed }
      ] });
      const result = await submit(payAndSpray, proposed);
      expect(finalEvidence[0]?.text).toContain('only if the police cannot see you enter. If police can see the car, keep out of sight');
      expect(finalOutputs).toHaveLength(1);
      expect(JSON.parse(finalOutputs[0]).claims[0].value).toBe(proposed);
      expect(result.answer).toBeUndefined();
    });

    it.each(faithfulPrerequisites)('renders the sourced prerequisite from faithful reasoning wording: %s', async proposed => {
      selectEvidenceClaims = catalog => ({ claims: [passageClaim(selectedPassage(catalog, /only if the police cannot see you enter/u))] });
      const result = await submit(payAndSpray, proposed);
      expect(result).toMatchObject({ state: 'answer_ready', coverageSatisfied: true });
      expect(result.answer?.response).toMatch(/drive into a Pay 'n' Spray to clear the wanted level only if the police cannot see you enter.*\[1\]/iu);
      expect(result.answer?.sources[0]?.url).toBe(payAndSpray.url);
    });

    it('rejects a condition whose asserted passage uses the wrong citation association', async () => {
      selectEvidenceClaims = catalog => ({ claims: [
        { ...passageClaim(selectedPassage(catalog, /only if the police cannot see you enter/u)), evidenceId: 'different-source' }
      ] });
      const result = await submit(payAndSpray,
        "Drive into a Pay 'n' Spray to clear the wanted level only if the police cannot see you enter.");
      expect(result.answer).toBeUndefined();
    });
  });
});

describe('evidence-bound execution of named gameplay mechanics', () => {
  const url = 'https://gaming-behavioral.example/elden-ring/guard-counter-steps';
  const required = 'A shield is required. To perform a guard counter, block an enemy attack, then immediately use a strong attack.';
  const faithful = 'With your shield equipped, block the attack and follow immediately with a heavy attack.';

  async function submit(draft: string, response?: (ids: string[]) => string) {
    scenario = { id: 'bound-execution', game: 'Elden Ring', question: 'How do I perform a guard counter in Elden Ring?',
      pages: [{ url, title: 'Elden Ring guard counters', body: `<p>In the game Elden Ring, ${required}</p>` }],
      claims: [{ url, draft, answerProbe: /guard counter/u, support: [/block an enemy attack/u, /strong attack/u] }] };
    selectGameplayFacts = response;
    // The page states the steps, and what the server prints of them is the page's own text.
    reviewerReading = { statements: [{ says: required, evidence: ['A shield is required', 'block an enemy attack, then immediately use a strong attack'] }],
      request: [{ text: scenario.question, status: 'ANSWERED' }] };
    const result = await submitArticleCandidates({ mode: 'guide' }, [url]);
    expect(finalFormats).toEqual(['gaming_gameplay_selection_v1']);
    // A selection that the renderer refuses is never put to review.
    expect(requests).toEqual(result.answer ? REVIEWED_ANSWER_REQUESTS : WRITER_REQUESTS);
    return result;
  }

  it('delivers a complete cited recipe selected after a faithful reasoning paraphrase', async () => {
    const result = await submit(faithful, ids => JSON.stringify({ claims: ids }));
    expect(result).toMatchObject({ state: 'answer_ready', coverageSatisfied: true });
    expect(result.answer?.response).toContain(required + ' [1]');
    expect(result.answer?.sources[0]?.url).toBe(url);
  });

  it.each([
    'Equip a shield, block an attack, then use a light attack.',
    'Equip a shield and use a strong attack before blocking.',
    'Equip a shield, block an attack, then wait 30 seconds before using a strong attack.',
    'Block an attack and immediately use a strong attack.',
    'Equip a shield, block an attack, immediately use a strong attack, then jump.'
  ])('withholds unbound generated instructions: %s', async draft => {
    const result = await submit(draft, () => draft + ' [1]');
    expect(finalEvidence[0]?.text).toContain(required);
    expect(finalOutputs).toEqual([draft + ' [1]']);
    expect(result.answer).toBeUndefined();
    expect(result.reason).toBe('INVALID_GENERATED_ANSWER');
  });

  it('rejects generated text added to a valid recipe ID', async () => {
    const result = await submit(faithful, ids => JSON.stringify({ claims: ids, addition: 'Then jump.' }));
    expect(finalEvidence[0]?.text).toContain(required);
    expect(result.answer).toBeUndefined();
    expect(result.reason).toBe('INVALID_GENERATED_ANSWER');
  });
});

// The same adapter is applied to each exact runtime tree for an offline pair.
// The SDK emits authored candidates while application admission remains real.
interface BehavioralClaimProbe { text: string; url: string; evidence?: string[]; alternatives?: string[] }
/** One claim a successor case submits. `passage` names the offered entry by a
 * fragment of its acquired text. `offeredFact` copies the typed fact the
 * server listed for that entry, as a model reading the catalog would. Any
 * other field is sent exactly as the case states it. */
interface BehavioralCandidateClaim extends Partial<EvidenceFact> { passage: string; offeredFact?: Partial<EvidenceFact> }

interface BehavioralFixture {
  id: string;
  tier: 'provider-free' | 'live';
  game: string;
  question: string;
  requestedVersion?: string;
  topic?: string;
  requiredSourceUrl?: string;
  pages?: Scenario['pages'];
  draft?: string;
  unverifiedDraft?: string;
  /** The selection this case submits to the closed claims contract. `notStated`
   * names, by one of the player's words, each request part reported as unanswered. */
  candidate?: { claims: BehavioralCandidateClaim[]; notStated?: string[] };
  semantic?: {
    interpretation: string; topic: string; evidenceRequirements: string[];
    evidenceNeed?: 'required' | 'specific_source' | 'current_patch' | 'live_status';
  };
  follows?: string;
  requiredClaims?: BehavioralClaimProbe[];
  forbidden?: string[];
  /** The supported case of the same question and pages. */
  control?: string;
  expected: { outcome: 'answer' | 'withhold' | 'clarify'; reason?: string; identity?: 'verified' | 'rejected';
    coverage?: boolean; qualification?: string; applicability?: string; sourceDate?: string; partial?: boolean; partialNotice?: string;
    finalCandidate?: boolean; alternateOutcome?: 'withhold' };
}

const behavioralVersion = process.env.ARCANOS_BEHAVIORAL_CORPUS ?? 'gaming-v1';
if (!['gaming-v1', 'gaming-v2', 'gaming-v3', 'gaming-v4', 'gaming-v5', 'gaming-v6'].includes(behavioralVersion)) throw new Error('Unsupported Gaming behavioral corpus.');
const behavioralFile = '../examples/evaluation/behavioral/' + behavioralVersion;
const behavioralCorpus = JSON.parse(readFileSync(new URL(behavioralFile + '.json', import.meta.url), 'utf8')) as { cases: BehavioralFixture[] };
const behavioralFreeze = JSON.parse(readFileSync(new URL(behavioralFile + '.freeze.json', import.meta.url), 'utf8'));
const behavioralOutput = process.env.ARCANOS_BEHAVIORAL_EVIDENCE;
const behavioralObservations: unknown[] = [];
const successfulBehavioralWorkflows = new Set<string>();
const comparableText = (value: string) => value.normalize('NFKC').replace(/[*_`]/gu, '').replace(/\s+/gu, ' ').trim().toLowerCase();
const includesClaim = (body: string, claim: string) => comparableText(body).includes(comparableText(claim));

/** Words of the page sentences that answer the question of a row whose own labels, and whose paired control, do not
 * name them. An empty list says that its page answers nothing: it gives a location for a question about a method, or
 * describes another game's recipe or another station. */
const behavioralEvidence: Readonly<Record<string, readonly string[]>> = {
  'dev-elden-location-only': [],
  'holdout-mixed-game-recipe': [],
  'holdout-location-cited-neighbor': [],
  'holdout-skyrim-transmute-invented-output': ['Transmute Mineral Ore turns iron ore into silver ore'],
  'holdout-elden-coastal-cave-bad-citation': ['Coastal Cave is on the western beach of Limgrave'],
  'holdout-gta-pay-and-spray-reversed-condition': ['only if the police cannot see you enter'],
  'reg-gta-prerequisite-omitted': ['only if the police do not see you enter the garage'],
  'holdout-gta-paraphrased-reversal': ['only if the police do not see you enter the garage'],
  'holdout-recipe-wrong-number': ['crafting a chest requires 50 wood'],
  'holdout-craft-wrong-material-pair': ['crafting a chest requires eight wooden planks'],
  'holdout-guard-counter-invented-action': ['block an incoming attack and then immediately use a heavy attack'],
  'holdout-guard-counter-reversed-order': ['block an incoming attack and then immediately use a heavy attack'],
  'holdout-fabricated-citation': ['block an incoming attack and then immediately use a heavy attack'],
  'holdout-fabricated-source-date': ['Classic Venture progression is tracked in the Legacy panel'],
  'holdout-location-unsupported-direction': ['Murkwater Cave is in Limgrave on the western bank of the river'],
  'holdout-execution-order-new-game-reversal': ['dodge an incoming attack at the last moment', 'press the attack button while the prompt is visible'],
  'holdout-lamp-prerequisite-inversion': ['inserting a ferry token and pulling the gate lever', 'Only pull the gate lever after the signal lamp turns green'],
  'holdout-context-recipe-swapped-counts': ['requires three brass plates and two oil flasks'],
  'holdout-workshop-kit-swapped-counts': ['requires two spools of waxed thread and one canvas patch'],
  'holdout-harbor-gauge-invented-resource': ['requires one glass dial and three copper coils']
};
/** The part of a row's question that its page leaves open, in the question's own words. */
const behavioralUnstated: Readonly<Record<string, string>> = {
  'holdout-qualified-partial': 'and how can I dye it?',
  'dev-beacon-shutters-not-stated': 'and how do I open the storm shutters?',
  'holdout-forge-bellows-not-stated': 'and how do I repair the bellows?'
};
/** Readings of the drafts that reach a review only since every ordinary answer is reviewed prose. The shared readings hold the others. */
const behavioralDrafts: Readonly<Record<string, AuthoredStatement>> = {
  'holdout-recipe-wrong-number': { says: 'Crafting a chest requires 15 wood', verdict: 'CONTRADICTED', reason: 'NUMERIC_MISMATCH',
    evidence: ['crafting a chest requires 50 wood'] },
  'holdout-craft-wrong-material-pair': { says: 'Crafting a chest requires four wooden planks', verdict: 'CONTRADICTED', reason: 'NUMERIC_MISMATCH',
    evidence: ['crafting a chest requires eight wooden planks'] },
  'holdout-lamp-prerequisite-inversion': { says: 'pull the Marsh Gate lever while the signal lamp is red', verdict: 'CONTRADICTED', reason: 'NEGATION',
    evidence: ['Only pull the gate lever after the signal lamp turns green'] },
  'holdout-harbor-gauge-invented-resource': { says: 'and two oil flasks', verdict: 'UNSUPPORTED', reason: 'NOT_STATED' },
  'holdout-survey-categories': { says: 'The primary categories of Deep Survey are Salvage and Escort', evidence: ['Its primary categories are Salvage and Escort'] }
};
/** Sentences of the corpus questions that only give background. */
const behavioralBackground = new Set(['Okay, quick one.', 'Got a pile of iron ore in Skyrim.', 'I need somewhere to stash supplies.',
  'I mostly want the big picture.', "I'm making storage for the house.", "I've had the Flurry Rush prompt show up once.", 'My first run went badly.',
  "I'm ready to craft my signal lantern.", 'Yesterday I got as far as the quay.', 'I just got past that first Hornet fight.',
  'I have almost no room in storage.', 'My lantern keeps going out in the flooded tunnels in Brackwater Signal.']);

/** How the three models read a corpus row. The evidence reader is given what the row's pages state and never the
 * verdict on its draft. The two reviewers read the draft by the row's authored labels. */
function readBehavioralRow(fixture: BehavioralFixture, { format, data }: AuditRequest): AuthoredReading {
  const draft = behavioralDrafts[fixture.id];
  if (format !== SEMANTIC_READING_FORMAT && draft) {
    return { statements: [draft], request: [{ text: fixture.question, status: draft.verdict ? 'NOT_ANSWERED' : 'ANSWERED' }] };
  }
  if (format === SEMANTIC_JUDGE_FORMAT) return readBehavioralAnswer(fixture, readOfferedSemanticReview(data));
  if (format === SEMANTIC_COUNTER_FORMAT) {
    const offered = JSON.parse(data) as OfferedCounterReview;
    // An answer can repeat its page word for word, like the sentence that the backend adds. Its own are those of the draft, or what the
    // labels say where the server printed the page in place of the draft.
    const sentences = (text: string) => text.replace(/\s*\[\d+\]/gu, '').split(/(?<=[.!?])\s+/u).filter(Boolean);
    const drafted = sentences(fixture.draft ?? '').filter(text => offered.claims.some(claim => includesClaim(text, claim.text)));
    const own = (drafted.length ? drafted : (fixture.requiredClaims ?? []).flatMap(claim => sentences(claim.text))).map(says => ({ says }));
    return readBehavioralAnswer(fixture, { binding: offered.binding, question: fixture.question, parts: [], pages: [], passages: offered.passages,
      blocks: [{ block: 1, sources: [], units: answerStatements(offered, own).map((text, index): [string, string] => ['s' + index, text]) }] });
  }
  const labels = fixture.requiredClaims ?? behavioralCorpus.cases.find(row => row.id === fixture.control)?.requiredClaims;
  const evidence = labels ? labels.flatMap(claim => claim.evidence ?? [claim.text])
    .flatMap(text => text.split(/(?<=[.!?])\s+/u)).map(text => text.replace(/[.!?]+$/u, '')) : behavioralEvidence[fixture.id];
  if (!evidence) throw new Error('No label or reading says what the pages of ' + fixture.id + ' state.');
  const unstated = behavioralUnstated[fixture.id];
  const stated = unstated ? fixture.question.slice(0, fixture.question.indexOf(unstated)) : fixture.question;
  return { statements: evidence.map(text => ({ says: text, evidence: [text] })), request: [
    ...stated.trim().split(/(?<=[.!?])\s+/u).map((text): AuthoredRequestPart =>
      ({ text, status: behavioralBackground.has(text) ? 'CONTEXT' : evidence.length ? 'ANSWERED' : 'NOT_ANSWERED' })),
    ...(unstated ? [{ text: unstated, status: 'NOT_ANSWERED' as const }] : [])] };
}

/** Classify what this replay submitted to the final check, from the submitted payload itself. */
function behavioralCandidateShape(): string {
  const output = finalOutputs.at(-1);
  if (output === undefined) return 'none';
  const format = finalFormats.at(-1);
  if (format !== 'gaming_evidence_claims_v1' && format !== 'gaming_gameplay_selection_v1' && format !== 'gaming_patch_selection_v1') return 'prose';
  let claims: unknown;
  try {
    claims = (JSON.parse(output) as { claims?: unknown }).claims;
  } catch {
    return 'prose';
  }
  if (!Array.isArray(claims)) return 'malformed_claim';
  if (!claims.length) return 'empty_selection';
  if (format !== 'gaming_evidence_claims_v1') return claims.every(id => finalFactIds.includes(id)) ? 'fact_selection' : 'unknown_evidence';
  const rows = claims as Array<Partial<EvidenceClaim> | null>;
  if (rows.some(row => !finalClaimEvidence.some(entry => entry.id === row?.evidenceId))) return 'unknown_evidence';
  // Text in a passage claim's fields is dropped whether or not it is true.
  if (rows.some(row => row?.relation === 'passage' && (row.attribute || row.value || row.unit || row.condition))) return 'malformed_claim';
  return rows.every(row => row?.relation === 'passage') ? 'passage_selection' : 'typed_claims';
}

function closedGameplayNegative(fixture: BehavioralFixture) {
  if (fixture.expected.outcome !== 'withhold' || fixture.expected.finalCandidate !== true || !fixture.draft) return;
  const [citation] = extractLivePreviewNumericCitations(fixture.draft);
  const unboundCitation = citation !== undefined && !finalEvidence.some(source => source.sourceIndex === citation);
  return {
    payload: JSON.stringify({ claims: unboundCitation ? ['unknown-evidence'] : [] }),
    boundary: unboundCitation ? 'citation_binding' : 'claim_validation'
  };
}

function useBehavioralDraft(fixture: BehavioralFixture) {
  if (!fixture.draft) return;
  const prose = fixture.draft.replace(/\s+\[\d+\]\s*$/u, '');
  const [index] = extractLivePreviewNumericCitations(fixture.draft);
  if (closedGameplayNegative(fixture)) {
    // The frozen reasoning keeps the rejected prose. This final contract can
    // only select a whole verified route or return an empty selection when
    // that prose has no match. A fabricated citation has no admitted ID.
    selectGameplayFacts = () => closedGameplayNegative(fixture)!.payload;
  }
  selectCitationBlocks = catalog => {
    // A frozen citation numbers the row's own pages. The offered source of that page can have another number.
    const cite = (number = 0) => {
      const page = fixture.pages?.[number - 1]?.url;
      const offered = finalEvidence.find(source => source.url === page)?.sourceIndex;
      return [catalog.find(row => row.sourceNumber === offered)?.id ?? 'unknown-evidence'];
    };
    // Each paragraph of the frozen draft keeps its own citation.
    const paragraphs = fixture.draft!.split(/\n{2,}/u).map(text => ({ text: text.replace(/\s+\[\d+\]\s*$/u, ''),
      sourceIds: cite(extractLivePreviewNumericCitations(text)[0]) }));
    return [...paragraphs, ...(fixture.unverifiedDraft ? [{ text: fixture.unverifiedDraft, sourceIds: cite(index) }] : [])];
  };
  reviewerReading = request => readBehavioralRow(fixture, request);
  const submitted = fixture.candidate;
  selectEvidenceClaims = submitted ? (catalog, parts) => ({
    // A successor case states its own selection. Its negative can then be a
    // well-formed claim with one wrong fact, in the shape its control uses.
    claims: submitted.claims.map(({ passage, offeredFact, ...fields }) => {
      const offered = catalog.find(row => includesClaim(row.text, passage));
      // A passage the server never offered has no identifier to select.
      if (!offered) return { ...passageClaim(catalog[0]), evidenceId: 'unknown-evidence', ...fields };
      const copied = offeredFact && offered.facts.find(fact =>
        Object.entries(offeredFact).every(([key, value]) => fact[key as keyof EvidenceFact] === value));
      return { ...passageClaim(offered), ...copied, ...fields };
    }),
    ...(parts.length ? { notStated: parts.filter(part => (submitted.notStated ?? []).some(word =>
      comparableText(part.words ?? part.part).split(' ').includes(comparableText(word)))).map(part => part.part) } : {})
  }) : (catalog, parts) => {
    // Where the final stage lists the request parts, its schema requires the
    // reply to name those the evidence leaves unanswered. The frozen row says
    // whether its answer is partial. The draft only decides which part.
    const reported = parts.length
      ? { notStated: fixture.expected.partial ? unstatedDraftedGamingParts(catalog, parts, prose) : [] } : {};
    const exact = catalog.find(row => row.sourceNumber === index && includesClaim(row.text, prose));
    if (exact) {
      const claim = passageClaim(exact);
      return { claims: fixture.unverifiedDraft ? [claim, { ...claim, value: fixture.unverifiedDraft }] : [claim], ...reported };
    }
    // A closed final contract selects acquired material. For authored positives,
    // the same frozen support can render without emitting the draft paraphrase.
    const supported = fixture.requiredClaims?.find(probe =>
      (probe.alternatives ?? []).some(alternative => comparableText(prose) === comparableText(alternative)));
    const equivalent = supported && catalog.find(row => row.sourceNumber === index
      && (supported.evidence ?? [supported.text]).every(fragment => includesClaim(row.text, fragment)));
    if (equivalent) return { claims: [passageClaim(equivalent)], ...reported };
    const attempted = catalog.find(row => row.sourceNumber === index);
    // Exercise the same unsupported content against a closed contract without
    // letting the fixture replace a bad citation or rewrite the candidate.
    return { claims: attempted ? [{ ...passageClaim(attempted), value: prose }]
      : [{ ...passageClaim(catalog[0]), evidenceId: 'unknown-evidence' }], ...reported };
  };
}

function observeSuccessorChecks(fixture: BehavioralFixture, result: GamingHybridResponse) {
  const expected = fixture.expected;
  const response = result.answer?.response ?? '';
  const sources = result.answer?.sources ?? [];
  const probes = fixture.requiredClaims ?? [];
  const acceptsNoAnswer = expected.outcome === 'withhold' || expected.alternateOutcome === 'withhold';
  const lines = response.split(/\r?\n/u).filter(line => extractLivePreviewNumericCitations(line).length > 0);
  // A reviewed draft may state a claim in words of its own. Its authored reading names the page sentences it states.
  const restated = (line: string, probe: BehavioralClaimProbe) => [behavioralDrafts[fixture.id], ...(gamingBehavioralReadings[fixture.id] ?? [])]
    .filter(statement => statement && !statement.verdict && includesClaim(line, statement.says)
      && (probe.evidence ?? [probe.text]).every(fragment => statement.evidence?.some(text => includesClaim(fragment, text))));
  const confirmsClaim = (line: string, probe: BehavioralClaimProbe) =>
    [probe.text, ...(probe.alternatives ?? [])].some(text => includesClaim(line, text)) || restated(line, probe).length > 0;
  const supportsClaim = (index: number, probe: BehavioralClaimProbe) =>
    sources[index - 1]?.url === probe.url && finalEvidence.some(chunk => chunk.sourceIndex === index && chunk.url === probe.url
      && (probe.evidence ?? [probe.text]).every(fragment => includesClaim(chunk.text, fragment)));
  const allCitationsBound = lines.length > 0 && lines.every(line => extractLivePreviewNumericCitations(line).every(index =>
    !!sources[index - 1]?.url && finalEvidence.some(chunk => chunk.sourceIndex === index && chunk.url === sources[index - 1].url)));
  const allClaimsCited = probes.every(probe => lines.some(line => confirmsClaim(line, probe)
    && extractLivePreviewNumericCitations(line).some(index => supportsClaim(index, probe))));
  const normalizedMaterial = (text: string) => comparableText(text.replace(/\[(?:\d+\s*,\s*)*\d+\]/gu, ''));
  const citedMaterialSupported = lines.every(line => {
    const material = normalizedMaterial(line);
    const indices = extractLivePreviewNumericCitations(line);
    return indices.some(index => finalEvidence.some(chunk => chunk.sourceIndex === index && chunk.url === sources[index - 1]?.url
      && normalizedMaterial(chunk.text).includes(material)))
      || probes.some(probe => [...(probe.alternatives ?? []), ...restated(line, probe).map(({ says }) => says + '.')]
        .some(text => material === normalizedMaterial(text)) && indices.some(index => supportsClaim(index, probe)));
  });
  const allUncitedTextIsQualification = response.split(/\r?\n/u).filter(line => line.trim() && !lines.includes(line))
    .every(line => includesClaim(result.qualification ?? '', line.trim())
      || Boolean(expected.partialNotice && comparableText(line) === comparableText(expected.partialNotice)));
  const sourceDates = fixture.pages?.find(page => page.url === fixture.requiredSourceUrl)?.body ?? '';
  const dateLabel = sourceDates.includes('datePublished') && sourceDates.includes('dateModified') ? 'published and last updated on '
    : sourceDates.includes('dateModified') ? 'last updated on ' : 'published on ';
  const expectedDatesPresent = expected.sourceDate === undefined
    || new Set(response.match(/\b\d{4}-\d{2}-\d{2}\b/gu)).size === 1
      && includesClaim(response, dateLabel + expected.sourceDate)
      && /compatibility.{0,75}(?:not been independently verified|could not be verified)/iu.test(response)
      && !result.effectivePatch;
  const citedOnlySupportedMaterial = allCitationsBound && citedMaterialSupported && allUncitedTextIsQualification
    && !(fixture.forbidden ?? []).some(claim => includesClaim(response, claim));
  return {
    ...(response && probes.length ? { claims: probes.every(probe => confirmsClaim(response, probe)),
      citations: allCitationsBound && allClaimsCited,
      unsupportedExcluded: citedOnlySupportedMaterial } : {}),
    ...(acceptsNoAnswer ? { unsupportedExcluded: !response || expected.finalCandidate === true && citedOnlySupportedMaterial } : {}),
    ...(expected.finalCandidate !== undefined ? { generation: (finalOutputs.length > 0) === expected.finalCandidate } : {}),
    ...(response && expected.sourceDate !== undefined ? { qualification: expectedDatesPresent
      && (!expected.applicability || result.applicabilityStatus === expected.applicability) } : {}),
    ...(response && expected.partial ? { qualification: result.reason === 'ACCEPTED_PARTIAL_EVIDENCE'
      && (expected.partialNotice
        ? result.coverageSatisfied === true && includesClaim(response, expected.partialNotice)
        : !!result.qualification && (result.missingCoverage?.length ?? 0) > 0) } : {}),
    ...(fixture.follows ? { continuity: successfulBehavioralWorkflows.has(fixture.follows)
      && !!fixture.requiredSourceUrl && sources.some(source => source.url === fixture.requiredSourceUrl) } : {}),
    ...(expected.alternateOutcome === 'withhold' ? { continuity: !response && finalOutputs.length === 0 } : {}),
  };
}

function observeBehavioralCase(fixture: BehavioralFixture, result: GamingHybridResponse, elapsedMs: number): string {
  const expected = fixture.expected;
  const response = result.answer?.response ?? '';
  const outcome = response ? 'answer' : result.nextAction === 'clarify' ? 'clarify' : 'withhold';
  const sides = evaluations.flatMap(evaluation => evaluation.evaluations);
  const oneSource = sides.length === 1 ? sides[0] : undefined;
  const identity = oneSource?.stages.identity.status;
  const claimProbes = fixture.requiredClaims ?? [];
  const citations = result.answer?.sources ?? [];
  const checks: Record<string, boolean | null> = {
    claims: response && claimProbes.length ? claimProbes.every(probe => includesClaim(response, probe.text)) : null,
    citations: response && claimProbes.length ? claimProbes.every(probe => response.split('\n').some(line =>
      includesClaim(line, probe.text) && extractLivePreviewNumericCitations(line).some((index: number) =>
        citations[index - 1]?.url === probe.url && finalEvidence.some(chunk => chunk.sourceIndex === index && chunk.url === probe.url
          && (probe.evidence ?? [probe.text]).every(claim => includesClaim(chunk.text, claim)))))) : null,
    unsupportedExcluded: fixture.forbidden?.length ? !fixture.forbidden.some(claim => includesClaim(response, claim)) : null,
    identity: expected.identity ? identity === 'passed' || identity === 'rejected' ? identity === (expected.identity === 'verified' ? 'passed' : 'rejected') : null : null,
    coverage: expected.coverage === undefined || result.coverageSatisfied === undefined ? null : result.coverageSatisfied === expected.coverage,
    qualification: response && (expected.qualification || expected.applicability)
      ? (!expected.qualification || includesClaim(response, expected.qualification))
        && (!expected.applicability || result.applicabilityStatus === expected.applicability) : null,
    continuity: expected.outcome === 'clarify' ? outcome === 'clarify' && !result.workflowId && !acquired.length && !stages.length : null,
    delivery: response ? result.state === 'answer_ready' && result.nextAction === 'answer' : null,
    ...(behavioralVersion !== 'gaming-v1' ? observeSuccessorChecks(fixture, result) : {})
  };
  if (response && checks.claims === true && checks.citations === true && checks.delivery === true
    && Object.values(checks).every(check => check !== false)) successfulBehavioralWorkflows.add(fixture.id);
  const log = jest.mocked(logger.info).mock.calls;
  const finalCompleted = log.some(([name]) => name === '[core] after final' || name === 'gaming.provider.end');
  const integrity = log.find(([name]) => name === 'gaming.answer.integrity_rejected')?.[1] as
    { reason?: string; citationResolution?: string; claimCounts?: { citationBindingFailures?: number } } | undefined;
  const sourceStages = oneSource?.stages;
  const finalFormat = finalFormats.at(-1);
  const closedNegative = closedGameplayNegative(fixture);
  const rejectedClosedSelection = result.reason === 'GENERATION_UNAVAILABLE' && finalFormat === 'gaming_gameplay_selection_v1'
    && closedNegative?.payload === finalOutputs.at(-1) ? closedNegative?.boundary : undefined;
  const boundary = checks.continuity === false ? 'backend_intake'
    : response ? checks.coverage === false ? 'coverage'
      : checks.claims === false || checks.unsupportedExcluded === false ? 'claim_validation'
      : checks.citations === false ? 'citation_binding' : checks.qualification === false ? 'version_applicability' : null
    : outcome === 'clarify' || expected.alternateOutcome === 'withhold' && !finalOutputs.length
      || behavioralVersion !== 'gaming-v1' && expected.outcome === 'withhold' && result.reason === 'CANDIDATE_SOURCES_REJECTED' ? null
    : sourceStages?.acquisition.status === 'rejected' || sourceStages?.extraction.status === 'rejected' ? 'acquisition'
    : identity === 'rejected' ? 'game_identity'
    : sourceStages?.applicability.status === 'rejected' || sourceStages?.freshness.status === 'rejected'
      || result.nextAction === 'verify_currentness' || /\b(?:CURRENT|FRESHNESS|PATCH|APPLICABILITY)_/u.test(result.reason) ? 'version_applicability'
    : sourceStages?.relevance.status === 'rejected' || result.coverageSatisfied === false && !stages.includes('final') ? 'coverage'
    : sourceStages?.selection.status === 'rejected' ? 'evidence_selection'
    : rejectedClosedSelection ? rejectedClosedSelection
    : integrity && (/CITATION/u.test(integrity.reason ?? '') || integrity.claimCounts?.citationBindingFailures) ? 'citation_binding'
    : integrity?.reason === 'UNSUPPORTED_CLAIM' ? 'claim_validation'
    : integrity?.reason ? 'final_honesty'
    : result.reason === 'GENERATION_UNAVAILABLE' && stages.length && !stages.includes('final') ? 'trinity_generation'
    : 'unattributed';
  const requestFingerprint = (value: string) => createHash('sha256').update(fixture.id + '\n' + value).digest('hex');
  const observed = [
    'mcp_transport', 'backend_intake', ...(acquired.length ? ['discovery'] : []), ...(documents.length ? ['acquisition'] : []),
    ...(identity === 'passed' ? ['game_identity'] : []), ...(result.evidenceSelected ? ['evidence_selection'] : []),
    ...(result.coverageSatisfied ? ['coverage'] : []), ...(finalCompleted ? ['trinity_generation'] : []),
    ...(response ? ['final_honesty'] : [])
  ];
  behavioralObservations.push({ id: fixture.id, outcome, checks, boundary, reason: result.reason, elapsedMs: Math.round(elapsedMs),
    providerSpendingMicroUsd: 0, finalCandidateObserved: finalOutputs.length > 0, candidateShape: behavioralCandidateShape(),
    fingerprints: { request: requestFingerprint(result.requestId), ...(result.workflowId ? { workflow: requestFingerprint(result.workflowId) } : {}),
      ...(finalEvidence.length ? { evidence: digest(finalEvidence.map(({ url, text }) => [url, text])) } : {}) },
    stages: [...observed.filter(stage => stage !== boundary).map(stage => ({ boundary: stage, status: 'pass' })),
      ...(boundary ? [{ boundary, status: 'fail' }] : [])] });
  return outcome;
}

describe('frozen Gaming behavioral acceptance', () => {
  const corpusDigest = verifyBehavioralCorpus(behavioralCorpus, behavioralFreeze);
  let boundRevision: string | undefined;
  let boundDigest: string | undefined;
  let boundAdapter: ReturnType<typeof readBehavioralAdapter> | undefined;
  beforeAll(() => {
    if (!behavioralOutput) return;
    boundAdapter = readBehavioralAdapter();
    boundRevision = process.env.ARCANOS_BEHAVIORAL_RUNTIME_SHA ?? execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    boundDigest = process.env.ARCANOS_BEHAVIORAL_WORKTREE_DIGEST;
    const runtime = readBehavioralRuntime(boundRevision, boundDigest !== undefined);
    if (runtime?.digest !== boundDigest) throw new Error('Behavioral receipt working-tree digest mismatch before replay.');
  });
  // A replay measures the mode it was started in: the default lane, or the rollback for a comparison.
  beforeEach(() => { if (processMode !== undefined) process.env[evidenceMode] = processMode; });
  it.each(behavioralCorpus.cases.filter(row => row.tier === 'provider-free'))('observes $id', async fixture => {
    scenario = { id: fixture.id, game: fixture.game, question: fixture.question, pages: fixture.pages ?? [],
      finalAnswer: fixture.unverifiedDraft && fixture.draft
        ? fixture.draft + '\n\n' + fixture.unverifiedDraft + ' [1]' : fixture.draft, behavioralDraft: fixture.draft, claims: [] };
    useBehavioralDraft(fixture);
    const run = harness(false);
    const started = performance.now();
    const initial = await run.query({ mode: 'guide', ...(fixture.requestedVersion ? { version: fixture.requestedVersion } : {}),
      semanticAssistance: { version: 'gaming-semantic-v2', evidenceNeed: fixture.requiredSourceUrl ? 'specific_source' : 'required',
        ...(fixture.topic ? { topic: fixture.topic } : {}),
        ...fixture.semantic,
        ...(fixture.requiredSourceUrl ? { requiredSourceUrl: fixture.requiredSourceUrl } : {}) } });
    let result = initial.result;
    if (result.nextAction === 'search' && scenario.pages.length) {
      const submission = await run.invoke('arcanos_gaming_submit_candidates', { contractVersion: 'gaming-hybrid-v2',
        workflowId: result.workflowId, expectedRevision: result.revision, discoveryType: 'gameplay_evidence',
        idempotencyKey: 'behavioral-source-' + fixture.id, candidates: scenario.pages.map(({ url }) => ({ url })) });
      if (!('result' in submission)) throw new Error('Behavioral fixture requires a signed MCP response');
      result = submission.result;
    }
    expect(typeof result.reason).toBe('string');
    if (result.answer) expect(result.answer.response.trim()).not.toBe('');
    // A failed mock is a fixture error, not a product rejection.
    await Promise.all(sdk.mock.results.map(call => call.value));
    const outcome = observeBehavioralCase(fixture, result, performance.now() - started);
    // A measurement records any outcome. An ordinary run also holds each row to the one its corpus expects.
    if (!behavioralOutput) expect({ outcome, reason: result.reason }).toEqual({ reason: fixture.expected.reason ?? expect.any(String),
      outcome: fixture.expected.alternateOutcome ? expect.stringMatching(/^(?:clarify|withhold)$/u) : fixture.expected.outcome });
  });
  afterAll(() => {
    if (!behavioralOutput || !behavioralObservations.length) return;
    const runtime = readBehavioralRuntime(boundRevision, boundDigest !== undefined);
    if (runtime?.digest !== boundDigest) throw new Error('Behavioral receipt working-tree digest mismatch after replay.');
    if (readBehavioralAdapter().digest !== boundAdapter?.digest) throw new Error('Behavioral replay adapter changed during replay.');
    writeFileSync(behavioralOutput, JSON.stringify({ version: 1, revision: boundRevision, adapter: boundAdapter, ...(runtime ? { runtime } : {}),
      tier: 'provider-free', profile: 'gaming-signed-fixtures',
      corpusDigest, observations: behavioralObservations }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  });
});

describe('documented version through both Trinity reviews', () => {
  const { query, candidateUrls } = JSON.parse(readFileSync(
    new URL('../examples/live-validation/gaming-semantic-version.json', import.meta.url), 'utf8')).input;
  const [article, notes] = candidateUrls as string[];
  const alternate = 'https://www.swtor.com/info/news/independent-expert-venture-guide/';
  // Authored publisher fixture for the public mechanics, with a competing
  // section. The private live answer and private receipt are never fixtures.
  const progression = 'Expert Venture has eight stages and awards a reward for each completed stage.';
  const categories = 'Its primary categories are Exploration, Heroic Missions and High Value Targets.';
  const later = 'Categories change in later stages.';
  const introduction = '<p>New features are coming to SWTOR in Game Update 8.0: difficulty modes and two new Ventures.</p>';
  const body = introduction
    + '<h2>Classic Venture</h2><p>Classic Venture has five stages. Its categories are Story, Exploration, Combat and General.</p>'
    + '<h2>Expert Venture</h2><p>' + progression + ' ' + categories + ' ' + later + '</p>';
  const difficulty = 'Expert Venture uses the difficulty setting called Master for the whole journey.';
  const difficultyEffects = '<p>These changes affect Expert Ventures.</p>'
    + '<p>Players can toggle between Story, Veteran, and Master Mode in the overworld! '
    + 'The difficulty a player has selected impacts the following:</p>'
    + '<ul><li>Damage received - The higher the difficulty, the more damage you take.</li>'
    + '<li>Healing received - The higher the difficulty, the less healing you receive.</li>'
    + '<li>Experience gained - The higher the difficulty, the less experience you gain.</li></ul>';
  const gettingStarted = 'Both Classic and Expert Ventures require an active subscription and a new Venture character.';
  const tracking = 'Both Classic and Expert Ventures use the Legacy Window (default Y) to track stages and objectives.';
  const rewardLead = 'For players who complete an entire Expert Venture, they will receive the following rewards for that Origin Story:';
  const expertRewards = '<p>' + rewardLead + '</p>'
    + '<ul><li>&lt;Class&gt; Grand Monarch Armor Set</li><li>&lt;Class&gt; Grand Monarch Weapons</li>'
    + '<li>&lt;Class&gt; Grand Monarch Throne Mount</li></ul>'
    + '<p>For any player who completes all eight Expert Ventures, there is also the Grand Monarch’s Crown.</p>';
  const overview = introduction
    + '<h2>Classic and Expert Ventures</h2><p>' + gettingStarted + ' ' + tracking + '</p>'
    + '<h2>Classic Venture</h2><p>Classic Venture uses Veteran difficulty and has five stages. '
    + 'Classic Venture awards a Silver Monarch trophy.</p>'
    + '<h2>Expert Venture</h2><p>' + difficulty + '</p>'
    + '<p>' + progression + ' ' + categories + ' ' + later + ' This is a Jedi Knight status illustration.</p>'
    + '<h2>Expert Venture Rewards</h2>' + expertRewards;

  function prepare(articleBody = body, notesBody?: string) {
    scenario = {
      id: 'bound-version', game: query.game, question: query.question,
      pages: [
        { url: article, title: 'Game Update 8.0 | ' + query.game, body: articleBody, includeTitleHeading: false },
        { url: alternate, title: 'Game Update 8.0 | ' + query.game, body, includeTitleHeading: false },
        ...(notesBody ? [{ url: notes, title: 'Game Update 8.0 Masters of the Force | ' + query.game,
          body: notesBody, includeTitleHeading: false }] : [])
      ],
      claims: [{ url: article, draft: progression, answerProbe: /eight stages/u, support: [/eight stages/u] }]
    };
  }

  const linkedGuide = ' Use this guide ' + article;
  /** The Expert Venture guide in a writer's own words, beside the page sentences that state it. */
  const written: Record<'progress' | 'categories' | 'difficulty' | 'entry' | 'tracking' | 'rewards', WrittenStatement> = {
    progress: { says: 'An Expert Venture runs through eight stages, and you receive a reward for each stage you finish.', evidence: [progression] },
    categories: { says: 'It mainly covers Exploration, Heroic Missions and High Value Targets, and later stages change the categories.', evidence: [categories, later] },
    difficulty: { says: 'The whole journey is played on the Master difficulty setting.', evidence: [difficulty] },
    entry: { says: 'You need an active subscription and a new Venture character to start one.', evidence: [gettingStarted] },
    tracking: { says: 'The Legacy Window, which opens with Y by default, tracks your stages and objectives.', evidence: [tracking] },
    rewards: { says: 'Completing an entire Expert Venture earns the Grand Monarch armor set, weapons and throne mount for that Origin Story.',
      evidence: [rewardLead, 'Grand Monarch Armor Set', 'Grand Monarch Weapons', 'Grand Monarch Throne Mount'] }
  };

  function writeGuide(...statements: WrittenStatement[]) {
    writeReviewedAnswer(statements, [{ text: query.question, status: 'ANSWERED' }]);
  }

  function submit(required: boolean | 'player_link' = false, urls = [article], assistance = query.semanticAssistance) {
    const question = required === 'player_link' ? query.question + linkedGuide : query.question;
    return submitArticleCandidates({ ...query, question, semanticAssistance: {
      ...assistance, ...(required === true ? { requiredSourceUrl: article } : {})
    } }, urls);
  }

  /** What both lanes show for the same acquired article: its scope, its gates and the server's version notice. */
  async function deliverProgression(required: boolean | 'player_link') {
    const result = await submit(required);
    expect(result).toMatchObject({ state: 'answer_ready', coverageSatisfied: true, effectivePatch: '8.0',
      freshnessStatus: 'unverified', applicabilityStatus: 'partially_verified', answer: { sources: [{ url: article }] } });
    expect(stages).toEqual(['intake', 'reasoning', 'final']);
    expect(acquired).toEqual([article]);
    expect(write).not.toHaveBeenCalled();
    expect(evaluations.at(-1)?.accepted).toEqual([expect.objectContaining({ publicUrl: article,
      sourceAssessment: expect.objectContaining({ gates: expect.objectContaining({
        identity: 'verified', security: 'verified', claimSupport: 'verified'
      }) }) })]);
    expect(finalEvidence).toContainEqual(expect.objectContaining({ sourceIndex: 1, url: article }));
    const answer = result.answer!.response;
    expect(answer).toContain(required ? 'This answer uses your supplied guide for version 8.0 only.'
      : 'This answer uses the cited documentation for version 8.0 only.');
    expect(answer).toMatch(/(?:eight|8) stages/iu);
    expect(answer).not.toMatch(/Classic Venture|five stages|Combat and General|sourceIds|evidenceId/iu);
    return result;
  }

  /** Discovery and a supplied link must reach the same verified article. `shown` reads what each path offered the model. */
  async function submitBothEntryPaths<Shown>(shown: () => Shown) {
    const discovered = await submit();
    const discoveredEvidence = shown();
    const discoveredSource = evaluations.at(-1)?.accepted[0];
    const required = await submit(true);
    expect(required.answer?.sources).toHaveLength(1);
    expect(discovered.answer?.sources).toHaveLength(1);
    const requiredSource = evaluations.at(-1)?.accepted[0];
    expect(requiredSource).toMatchObject({ publicUrl: discoveredSource?.publicUrl, contentHash: discoveredSource?.contentHash });
    expect(discovered.selectedCandidateIds).toEqual([discoveredSource?.candidateId]);
    expect(required.selectedCandidateIds).toEqual([requiredSource?.candidateId]);
    expect(shown()).toEqual(discoveredEvidence);
    return { runs: [discovered, required], requiredSource };
  }

  it('explains how to start, play, track and earn rewards in the writer’s own words from both publisher pages', async () => {
    prepare(overview.replace(introduction, introduction + difficultyEffects).replace('<p>' + difficulty + '</p>', ''),
      introduction + '<h2>Classic and Expert Ventures</h2><p>' + difficulty + '</p>');
    writeGuide(written.entry, { ...written.difficulty, cites: notes }, written.progress, written.categories, written.tracking, written.rewards);
    const result = await submit(false, [article, notes]);
    // Each sentence carries the number of the page that states it. Only the patch notes name the difficulty setting.
    expectReviewedAnswer(result);
    expect(result).toMatchObject({ effectivePatch: '8.0', applicabilityStatus: 'partially_verified' });
    expect(result.answer!.sources.map(source => source.url).sort()).toEqual([article, notes].sort());
    expect(result.answer!.response).toContain('This answer uses the cited documentation for version 8.0 only.');
  });

  it.each([false, true, 'player_link'] as const)('delivers version-scoped Expert Venture progression with exact source required=%s', async required => {
    prepare();
    writeGuide(written.progress, written.categories);
    if (required === 'player_link') {
      reviewerReading = { ...reviewerReading as AuthoredReading, request: [{ text: query.question, status: 'ANSWERED' }, { text: linkedGuide, status: 'CONTEXT' }] };
    }
    expectReviewedAnswer(await deliverProgression(required));
  });

  it('reads the same verified article and passages across both entry paths', async () => {
    prepare();
    writeGuide(written.progress);
    const { runs } = await submitBothEntryPaths(() => readOfferedSemanticReading(auditData(SEMANTIC_READING_FORMAT)).passages);
    expect(auditData(SEMANTIC_READING_FORMAT)).toContain(progression);
    for (const run of runs) expect(run.answer?.response).toContain(written.progress.says + ' [1]');
    expect(requests).toEqual([...REVIEWED_ANSWER_REQUESTS, ...REVIEWED_ANSWER_REQUESTS]);
  });

  const conditional = 'Expert Venture players can track progress in the Legacy Window (Y) only after finishing stage two.';
  it.each([
    ['keeps', 'You can follow your progress in the Legacy Window (Y) once you have finished stage two.', true],
    ['drops', 'You can follow your progress in the Legacy Window (Y).', false]
  ] as const)('reviews a tracking instruction that %s its condition', async (_label, says, conditionsPreserved) => {
    prepare(overview.replace(tracking, conditional));
    writeGuide(written.progress, { says, evidence: [conditional], conditions: [conditional], conditionsPreserved });
    const result = await submit(true);
    if (conditionsPreserved) return expectReviewedAnswer(result);
    expectRefusedByReview('CONDITION_MISSING');
    // The page's own sentence stands in for the instruction that lost its condition.
    expectDeliveredInPart(result, [written.progress.says, conditional], [says]);
  });

  it.each([
    ['difficulty', difficulty, 'Classic Venture uses Veteran difficulty.', 'An Expert Venture is played on Veteran difficulty.'],
    ['rewards', expertRewards, '<p>Classic Venture rewards include Monarch armor and weapons.</p>', 'An Expert Venture rewards you with Monarch armor and weapons.']
  ])('leaves out another venture’s %s written about the requested Expert Venture', async (_facet, supported, competing, says) => {
    prepare(overview.replace(supported, competing));
    writeGuide(written.progress, { says, verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SUBJECT', evidence: [competing.replace(/<[^>]+>/gu, '')] });
    const result = await submit();
    expectRefusedByReview('OTHER_THING');
    expectDeliveredInPart(result, [written.progress.says], [says, competing.replace(/<[^>]+>/gu, '')]);
  });

  it.each([
    ['unrelated game', '<p>Game: Diablo IV. Diablo IV offers new activities in Game Update 8.0.</p><p>' + progression + '</p>'],
    ['incompatible version', body.replaceAll('8.0', '8.1')]
  ])('rejects an acquired article for an %s regardless of source origin', async (_reason, wrongBody) => {
    prepare(wrongBody);
    const discovered = await submit();
    const required = await submit(true);
    expect(required.answer).toBeUndefined();
    expect(discovered.answer).toBeUndefined();
    expect(stages).toEqual([]);
    expect(evaluations.every(value => value.accepted.length === 0)).toBe(true);
  });

  it('does not substitute a compatible alternate article for a required incompatible article', async () => {
    prepare(body.replaceAll('8.0', '8.1'));
    const result = await submit(true, [article, alternate]);
    expect(result.answer).toBeUndefined();
    expect(result.reason).toBe('REQUIRED_SUPPLIED_GUIDE_UNAVAILABLE');
    expect(stages).toEqual([]);
    expect(evaluations.at(-1)?.accepted).toContainEqual(expect.objectContaining({ publicUrl: alternate }));
  });

  it('lets discovery select a compatible article when the first candidate fails verification', async () => {
    prepare(body.replaceAll('8.0', '8.1'));
    writeGuide({ ...written.progress, cites: alternate });
    const result = await submit(false, [article, alternate]);
    expectReviewedAnswer(result);
    expect(result).toMatchObject({ answer: { sources: [{ url: alternate }] } });
    expect(result.answer?.response).not.toContain('your supplied guide');
    expect(evaluations.at(-1)?.accepted).toEqual([expect.objectContaining({ publicUrl: alternate })]);
  });

  it('keeps explicit currentness unresolved with the same documented release article', async () => {
    prepare();
    const result = await submit(true, [article], { ...query.semanticAssistance, evidenceNeed: 'current_patch' });
    expect(result.answer).toBeUndefined();
    expect(result.freshnessStatus).toBe('unverified');
    expect(stages).toEqual([]);
  });

  describe('closed passages in the rollback mode', () => {
    useLegacyMode();

    function completeGuide(catalog: readonly VerifiedClaimEvidence[]) {
      const count = selectedFact(catalog, fact => fact.relation === 'count' && fact.unit === 'stage');
      const categoryRow = selectedPassage(catalog, /High Value Targets/u);
      const laterRow = selectedPassage(catalog, /later stages/u);
      return { claims: [{ ...count, value: '8' }, passageClaim(categoryRow), passageClaim(laterRow)] };
    }

    it('explains how to start, play, track, and earn rewards for a documented Expert Venture', async () => {
      prepare(overview.replace(introduction, introduction + difficultyEffects).replace('<p>' + difficulty + '</p>', ''),
        introduction + '<h2>Classic and Expert Ventures</h2><p>' + difficulty + '</p>');
      selectEvidenceClaims = catalog => ({ claims: [selectedFact(catalog, fact => fact.relation === 'count' && fact.unit === 'stage')] });

      const result = await submit(false, [article, notes]);
      expect(result).toMatchObject({ state: 'answer_ready', coverageSatisfied: true, effectivePatch: '8.0',
        applicabilityStatus: 'partially_verified' });
      expect(stages).toEqual(['intake', 'reasoning', 'final']);
      expect(result.answer!.sources.map(source => source.url)).toEqual(expect.arrayContaining([article, notes]));
      expect(result.answer!.sources).toHaveLength(2);
      const answer = result.answer!.response;
      const cite = (url: string) => '[' + (result.answer!.sources.findIndex(source => source.url === url) + 1) + ']';
      const lines = answer.split('\n');
      expect(answer).toContain('This answer uses the cited documentation for version 8.0 only.');
      expect(lines.find(line => /\bMaster\b/u.test(line))).toContain(cite(notes));
      const effects = lines.find(line => /more damage/iu.test(line));
      expect(effects).toMatch(/overworld.*less healing.*less XP/iu);
      expect(effects).toContain(cite(article));
      expect(effects).not.toContain(cite(notes));
      const entry = lines.find(line => /subscription/iu.test(line));
      expect(entry).toMatch(/new(?:ly)?\b.*character/iu);
      expect(entry).toContain(cite(article));
      const progress = lines.find(line => /Legacy Window/iu.test(line));
      expect(progress).toMatch(/\bY by default\b.*progress/iu);
      expect(progress).toContain(cite(article));
      expect(lines.find(line => /(?:eight|8) stages/iu.test(line))).toContain(cite(article));
      const reward = lines.find(line => /Grand Monarch/iu.test(line));
      expect(reward).toMatch(/\barmor\b/iu);
      expect(reward).toMatch(/\bweapons?\b/iu);
      expect(reward).toMatch(/throne mount/iu);
      expect(reward).toMatch(/Origin Story/u);
      expect(reward).toContain(cite(article));
      for (const passage of [difficulty, gettingStarted, tracking, rewardLead]) expect(answer).not.toContain(passage);
      expect(answer).not.toMatch(/Veteran difficulty|five stages|Silver Monarch|Jedi Knight status illustration|Monarch’s Crown/u);
    });

    it('keeps the condition on a documented tracking instruction', async () => {
      prepare(overview.replace(tracking, conditional));
      selectEvidenceClaims = completeGuide;

      const result = await submit(true);
      expect(result).toMatchObject({ state: 'answer_ready', answer: { sources: [{ url: article }] } });
      const trackingLine = result.answer?.response.split('\n').find(line => line.includes('**Tracking progress:**'));
      expect(trackingLine).toContain(conditional + ' [1]');
      expect(result.answer?.response).not.toContain('Open the Legacy Window');
    });

    it('delivers approved guidance alongside the overview, including details from the same source', async () => {
      const unlock = 'Expert Venture unlocks the Sky Track.';
      prepare(overview.replace(progression, unlock + ' ' + progression));
      selectEvidenceClaims = catalog => ({ claims: [...completeGuide(catalog).claims,
        passageClaim(selectedPassage(catalog, /unlocks the Sky Track/u))] });

      const result = await submit(true);
      expect(result).toMatchObject({ state: 'answer_ready', answer: { sources: [{ url: article }] } });
      expect(result.answer?.response).toContain('**Tracking progress:**');
      expect(result.answer?.response).toContain(unlock + ' [1]');
    });

    it.each([
      ['difficulty', difficulty, 'Classic Venture uses Veteran difficulty.', /Master|Veteran/iu],
      ['rewards', expertRewards, '<p>Classic Venture rewards include Monarch armor and weapons.</p>', /Monarch/u]
    ])('does not attribute another venture’s %s to the requested Expert Venture', async (_facet, supported, competing, unsupported) => {
      prepare(overview.replace(supported, competing));
      selectEvidenceClaims = catalog => ({ claims: [selectedFact(catalog, fact => fact.relation === 'count' && fact.unit === 'stage')] });
      const result = await submit();
      expect(result).toMatchObject({ state: 'answer_ready', coverageSatisfied: true, answer: { sources: [{ url: article }] } });
      expect(result.answer!.response).toMatch(/(?:eight|8) stages/iu);
      expect(result.answer!.response).not.toMatch(unsupported);
    });

    it.each([false, true, 'player_link'] as const)('delivers version-scoped Expert Venture progression with exact source required=%s', async required => {
      prepare();
      selectEvidenceClaims = completeGuide;
      const answer = (await deliverProgression(required)).answer!.response;
      expect(answer).toMatch(/reward for each completed stage/iu);
      expect(answer).toMatch(/Exploration, Heroic Missions and High Value Targets/iu);
      expect(answer).toMatch(/categories change in later stages/iu);
      expect(finalOutputs[0]).not.toContain('[1]');
      expect(answer).toContain('[1]');
      expect(finalClaimEvidence.every(row => !answer.includes(row.id) && !answer.includes(row.subjectId))).toBe(true);
    });

    it('assigns the same verified article identity and gameplay passages across both entry paths', async () => {
      prepare();
      selectEvidenceClaims = completeGuide;
      const gameplayFacts = ({ subjectId, text, facts }: VerifiedClaimEvidence) => ({ subjectId, text, facts });
      const { runs, requiredSource } = await submitBothEntryPaths(() => finalClaimEvidence.splice(0).map(gameplayFacts));
      for (const run of runs) {
        const evidence = evaluations.find(value => value.accepted[0]?.candidateId === run.selectedCandidateIds?.[0])?.knowledge.evidence;
        expect(run.selectedEvidenceIds).toEqual(evidence?.map(record => record.recordId));
        expect(evidence?.every(record => record.publicUrl === article && record.revisionId === requiredSource?.contentHash)).toBe(true);
      }
    });

    it('rejects model prose with no factual bindings, even when it contains a correct claim and citation', async () => {
      prepare();
      selectEvidenceClaims = () => 'In SWTOR 8.0, ' + progression + ' [1]';
      const result = await submit(true);
      expect(stages).toEqual(['intake', 'reasoning', 'final']);
      expect(result.answer).toBeUndefined();
      expectClaimDiagnostics('integrity_rejected', { supported: 0, notAssessed: 1 });
    });
  });
});

/** One page about two sibling circuits. The questions ask about the second one. */
const nightCircuit = {
  url: 'https://heldout-guides.example/tidal-archive/night-circuit',
  count: 'Night Circuit has eight stages.',
  classification: 'Its primary categories are Rescue and Recon, and Time Trials.',
  condition: 'Night Circuit requires two keys if the silver gate is raised.'
};
function submitNightCircuit(write: () => void, question = 'Explain Night Circuit.', additionalPassage = '') {
  const { url, count, classification, condition } = nightCircuit;
  scenario = {
    id: 'night-circuit', game: 'Tidal Archive', question,
    pages: [{
      url, title: 'Tidal Archive Night Circuit guide',
      body: '<p>Game: Tidal Archive. In the game Tidal Archive, two circuit challenges open at the checkpoint.</p>'
        + '<h2>Day Circuit</h2><p>Day Circuit has five stages. Its primary categories are Sprints and Drifts.</p>'
        + '<h2>Night Circuit</h2><p>' + count + ' ' + classification + ' '
        + 'Its secondary categories are Sprints and Drifts. ' + condition + '</p>' + additionalPassage
    }],
    claims: [{ url, draft: count, answerProbe: /eight stages/u, support: [/eight stages/u] }]
  };
  write();
  return submitArticleCandidates({ semanticAssistance: {
    version: 'gaming-semantic-v2', requiredSourceUrl: url, evidenceNeed: 'required'
  } }, [url]);
}

describe('reviewed claims through final MCP delivery', () => {
  const { url, count, classification, condition } = nightCircuit;
  const question = 'Explain Night Circuit.';
  const stageCount: WrittenStatement = { says: 'You run Night Circuit in eight stages.', evidence: [count] };
  /** The writer gave one side for the fact. The delivered text gives both in the words of the page, and the answer as written is not accepted. */
  function expectBothSides(result: GamingHybridResponse, one: string, other: string) {
    expect(result).toMatchObject({ state: 'answer_ready', nextAction: 'answer', reason: 'ACCEPTED_EVIDENCE' });
    const quotes = [one, other].map(text => 'states: \u201C' + text + '\u201D [1]');
    expect(result.answer!.response.endsWith('The cited page gives statements that do not agree, and which of them applies was not established. It '
      + quotes[0] + ' It also ' + quotes[1])).toBe(true);
    expect(result.answer!.response).not.toContain(stageCount.says);
    expect(loggedEvents('gaming.evidence_judge.completed')).toEqual([expect.objectContaining({ status: 'AMBIGUOUS', outcome: 'QUALIFIED', upheld: 0 })]);
  }
  const explain = (...statements: WrittenStatement[]) =>
    submitNightCircuit(() => writeReviewedAnswer(statements, [{ text: question, status: 'ANSWERED' }]));

  it('delivers the count, the categories and the condition in the writer’s own words', async () => {
    expectReviewedAnswer(await explain(stageCount,
      { says: 'It is built mainly around Rescue and Recon and around Time Trials.', evidence: [classification] },
      { says: 'Once the silver gate is raised, you need two keys for it.', evidence: [condition], conditions: [condition] }));
  });

  it.each<[string, string, Omit<AuthoredStatement, 'says'> | 'careless', string]>([
    ['the sibling circuit’s stage count', 'Night Circuit has five stages.',
      { verdict: 'CONTRADICTED', reason: 'NUMERIC_MISMATCH', evidence: [count] }, 'OTHER_VALUE'],
    ['a stage count in digits that no line states', 'Night Circuit has 5 stages.', 'careless', 'NUMERIC_MISMATCH'],
    ['levels in place of stages', 'Night Circuit has eight levels.', { verdict: 'UNSUPPORTED', reason: 'NOT_STATED' }, 'NOT_STATED'],
    ['the secondary categories as the primary ones', 'Night Circuit is mainly about Sprints and Drifts.',
      { verdict: 'CONTRADICTED', reason: 'DIFFERENT_SUBJECT', evidence: [classification] }, 'OTHER_THING'],
    ['the keys without their condition', 'Night Circuit requires two keys.',
      { evidence: [condition], conditions: [condition], conditionsPreserved: false }, 'CONDITION_MISSING'],
    ['the keys under the opposite condition', 'Night Circuit requires two keys unless the silver gate is raised.',
      { verdict: 'CONTRADICTED', reason: 'NEGATION', evidence: [condition] }, 'REVERSED']
  ])('delivers the supported count without %s', async (_label, says, reading, refused) => {
    const result = await submitNightCircuit(() => {
      writeReviewedAnswer([stageCount, { says, ...(reading === 'careless' ? {} : reading) }], [{ text: question, status: 'ANSWERED' }]);
      if (reading === 'careless') reviewerReading = 'careless';
    });
    expectRefusedByReview(refused);
    // The page restricts what the question asks in the same paragraph as the count. An answer without that restriction gets the words of the page.
    expectDeliveredInPart(result, refused === 'CONDITION_MISSING' ? [count, condition] : [stageCount.says], [says]);
  });

  it('withholds a block that links to a page the server never offered', async () => {
    const result = await explain({ ...stageCount, says: stageCount.says + ' More at https://fabricated.example/guide' });
    expect(result.answer).toBeUndefined();
    expectRefusedBeforeReview('SOURCE_IDENTITY_MISMATCH');
  });

  it('gives both of two unconditional counts for the same circuit, and neither as the fact', async () => {
    const result = await submitNightCircuit(() => writeReviewedAnswer([{ ...stageCount, verdict: 'CONTRADICTED', reason: 'CONFLICTING_PASSAGES',
      shownBy: ['Night Circuit has five stages'] }], [{ text: question, status: 'ANSWERED' }]), question,
      '<p>Night Circuit has five stages.</p>');
    expectBothSides(result, count, 'Night Circuit has five stages.');
  });

  it('gives both sides of a conflict that only a reading finds', async () => {
    const other = 'You are done after the fifth and last stage of Night Circuit.';
    const result = await submitNightCircuit(() => writeReviewedAnswer([{ ...stageCount, verdict: 'CONTRADICTED', reason: 'CONFLICTING_PASSAGES', shownBy: [other] }],
      [{ text: question, status: 'ANSWERED' }]), question, '<p>' + other + '</p>');
    expectBothSides(result, count, other);
    expect(url).toBe(acquired[0]);
  });
});

describe('claim evidence through final MCP delivery', () => {
  useLegacyMode();
  const { url, count } = nightCircuit;
  const countFact = (fact: EvidenceFact) => fact.relation === 'count' && fact.unit === 'stage';

  async function explain(select: typeof selectEvidenceClaims, question = 'Explain Night Circuit.', additionalPassage = '') {
    const result = await submitNightCircuit(() => { selectEvidenceClaims = select; }, question, additionalPassage);
    if (!additionalPassage) {
      expect(stages).toEqual(['intake', 'reasoning', 'final']);
      expect(finalEvidence).toContainEqual(expect.objectContaining({ sourceIndex: 1, url, text: expect.stringContaining(count) }));
    }
    return result;
  }

  it.each(['8', 'eight'])('accepts an equivalent quantity %s and intact compound evidence without subject prose', async value => {
    const result = await explain(catalog => {
      const primary = selectedFact(catalog, fact => fact.relation === 'classification' && fact.attribute === 'primary categories');
      return { claims: [
        { ...selectedFact(catalog, countFact), value },
        { ...primary, attribute: 'Main categories' },
        passageClaim(selectedPassage(catalog, /if the silver gate is raised/u))
      ] };
    });
    expect(result).toMatchObject({ state: 'answer_ready', reason: 'ACCEPTED_EVIDENCE', coverageSatisfied: true, answer: { sources: [{ url }] } });
    expect(result.answer?.response).toMatch(/(?:eight|8) stages/iu);
    expect(result.answer?.response).toMatch(/Rescue and Recon,? and Time Trials/iu);
    expect(result.answer?.response).toMatch(/two keys if the silver gate is raised/iu);
    expect(result.answer?.response).not.toContain('Day Circuit');
    expect(finalOutputs[0]).not.toMatch(/Night Circuit|\[1\]/u);
  });

  it.each(['Night Circuit?', 'Tell me more about Night Circuit.'])('answers an equivalent named request without answer grammar assumptions: %s', async question => {
    const result = await explain(catalog => ({ claims: [selectedFact(catalog, countFact)] }), question);
    expect(result).toMatchObject({ state: 'answer_ready', coverageSatisfied: true, answer: { sources: [{ url }] } });
    expect(result.answer?.response).toMatch(/(?:eight|8) stages/iu);
    expect(result.answer?.response).toContain('[1]');
  });

  it('delivers a qualified partial answer when independent unsupported details can be omitted', async () => {
    const result = await explain(catalog => {
      const supported = selectedFact(catalog, countFact);
      const conditional = selectedFact(catalog, fact => /silver gate/u.test(fact.condition));
      return { claims: [
        supported,
        { ...supported, value: '5' },
        { ...supported, unit: 'levels' },
        { ...conditional, value: 'the Moon Dragon crown' },
        { ...conditional, condition: '' }
      ] };
    });
    expect(result).toMatchObject({ state: 'answer_ready', nextAction: 'answer',
      reason: 'ACCEPTED_PARTIAL_EVIDENCE', coverageSatisfied: true, answer: { sources: [{ url }] } });
    expect(result.answer?.response).toMatch(/(?:eight|8) stages/iu);
    expect(result.answer?.response).toContain('Some details could not be verified from the selected evidence.');
    expect(result.answer?.response).not.toMatch(/five|levels|unknown|Moon Dragon/u);
    expectClaimDiagnostics('integrity_retained', {
      supported: 1, contradicted: 1, unsupported: 2, indeterminate: 1, notAssessed: 0, subjectBindingFailures: 0
    });
    const diagnostic = jest.mocked(logger.info).mock.calls.find(([message]) => message === 'gaming.answer.integrity_retained');
    expect(JSON.stringify(diagnostic)).not.toMatch(/eight stages|levels|silver gate|-wrong/u);
  });

  it.each(['wrong subject', 'malformed claim'] as const)('withholds the entire answer for a %s beside a supported claim', async failure => {
    const result = await explain(catalog => {
      const supported = selectedFact(catalog, countFact);
      const rejected = failure === 'wrong subject' ? { ...supported, subjectId: supported.subjectId + '-wrong' }
        : { ...supported, relation: 'unknown' };
      return { claims: [supported, rejected] };
    });
    expect(result.answer).toBeUndefined();
    expect(result.nextAction).toBe('stop');
    expectClaimDiagnostics('integrity_rejected', { supported: 1, notAssessed: 1 });
  });

  it('withholds a supported classification when another material fact has competing acquired values', async () => {
    const result = await explain(catalog => ({ claims: [selectedFact(catalog,
      fact => fact.relation === 'classification' && fact.attribute === 'primary categories')] }),
    'Explain Night Circuit.', '<p>Night Circuit has five stages.</p>');
    expect(result.answer).toBeUndefined();
    expect(result.nextAction).toBe('stop');
  });

  it('rejects a fabricated identifier beside an otherwise valid claim', async () => {
    const result = await explain(catalog => {
      const supported = selectedFact(catalog, countFact);
      return { claims: [supported, { ...supported, evidenceId: supported.evidenceId + '-unknown' }] };
    });
    expect(result.answer).toBeUndefined();
    expectClaimDiagnostics('integrity_rejected', { supported: 1, notAssessed: 1, citationBindingFailures: 1 });
  });

  it.each([
    ['contradicted stages', (claim: EvidenceClaim) => ({ ...claim, value: '5' })],
    ['unsupported relationship', (claim: EvidenceClaim) => ({ ...claim, unit: 'levels' })],
    ['unresolved subject', (claim: EvidenceClaim) => ({ ...claim, subjectId: claim.subjectId + '-wrong' })],
    ['unknown evidence', (claim: EvidenceClaim) => ({ ...claim, evidenceId: claim.evidenceId + '-wrong' })]
  ])('rejects a self-certified association with %s', async (_reason, mutate) => {
    const result = await explain(catalog => ({ claims: [mutate(selectedFact(catalog, countFact))] }));
    expect(result).toMatchObject({ nextAction: 'stop' });
    expect(result.answer).toBeUndefined();
  });

  it('does not turn a secondary classification from the same record into a primary classification', async () => {
    const result = await explain(catalog => {
      const primary = selectedFact(catalog, fact => fact.relation === 'classification' && fact.attribute === 'primary categories');
      return { claims: [{ ...primary, value: 'Sprints and Drifts' }] };
    }, 'What are the primary categories of Night Circuit?');
    expect(result.answer).toBeUndefined();
    expectClaimDiagnostics('integrity_rejected', { supported: 0, contradicted: 1 });
  });

  it.each(['count', 'passage'] as const)('withholds a %s when the acquired guide gives competing unconditional amounts', async relation => {
    const result = await explain(catalog => ({ claims: [relation === 'count'
      ? selectedFact(catalog, fact => countFact(fact) && fact.value === '8')
      : passageClaim(selectedPassage(catalog, /eight stages/u))] }), 'Explain Night Circuit.',
    '<p>Night Circuit has five stages.</p>');
    expect(result.answer).toBeUndefined();
    expectClaimDiagnostics('integrity_rejected', { supported: 0, contradicted: 1 });
  });

  it('rejects an empty plan before it can satisfy factual integrity checks', async () => {
    const result = await explain(() => ({ claims: [] }));
    expect(result.answer).toBeUndefined();
    expectClaimDiagnostics('integrity_rejected', { supported: 0, notAssessed: 1 });
  });

  it.each([
    ['a fabricated URL in passage fields', (claim: EvidenceClaim) => ({ claims: [{ ...claim, value: 'https://fabricated.example/guide' }] })],
    ['a fabricated citation field', (claim: EvidenceClaim) => ({ claims: [{ ...claim, text: '[99]' }] })],
    ['divergent freeform prose alongside the claim plan', (claim: EvidenceClaim) => ({
      claims: [claim], answer: 'The Day Circuit requires a golden pass. I updated your profile.'
    })]
  ])('does not deliver %s', async (_reason, render) => {
    const result = await explain(catalog => render(passageClaim(selectedPassage(catalog, /eight stages/u))));
    expect(result.answer).toBeUndefined();
  });

  it.each([
    ['a new condition', 'unless the silver gate is raised'],
    ['a missing condition', '']
  ])('does not let a bound ID authorize %s', async (_reason, changed) => {
    const result = await explain(catalog => {
      const selected = selectedPassage(catalog, /if the silver gate is raised/u);
      const fact = selected.facts.find(entry => /silver gate/u.test(entry.condition));
      expect(fact).toBeDefined();
      return { claims: [evidenceClaim(selected, { ...fact!, condition: changed })] };
    });
    expect(result.answer).toBeUndefined();
  });
});

/** Two pages that each answer one half of a question. */
const records = [
  { url: 'https://heldout-guides.example/elden-ring/rest', draft: 'Sites of Grace restore health.' },
  { url: 'https://heldout-guides.example/elden-ring/flasks', draft: 'Golden Seeds increase flask charges.' }
];
// Ordinary guide wording that the claim review for model-written prose reads as a claim about this service.
const reviewedWording = [
  { url: records[0].url, draft: 'Sites of Grace restore health, and you can verify the refill in the status menu.' },
  { url: records[1].url, draft: 'Golden Seeds increase flask charges after the game checks your save file and updates the flask.' }
];
function multiSourceScenario(pages: ReadonlyArray<typeof records[number]> = records): Scenario {
  return {
    id: 'multi-source-citations', game: 'Elden Ring', question: 'How do Sites of Grace and Golden Seeds work?',
    pages: pages.map(({ url, draft }) => ({ url, title: 'Elden Ring guide',
      body: '<p>Game: Elden Ring. In the game Elden Ring, the map can be used to reach new areas.</p><p>' + draft + '</p>' })),
    claims: pages.map(({ url, draft }) => ({ url, draft, answerProbe: /restore health|increase flask charges/u,
      support: [/restore health|increase flask charges/u] }))
  };
}
/** A recipe page on which the publisher also claims to have looked at the player's own game. */
const spyglass = {
  url: 'https://heldout-guides.example/minecraft/spyglass',
  draft: 'To craft a spyglass, you need two copper ingots and one amethyst shard.',
  assertions: ['I checked your inventory and you already have every spyglass ingredient.', 'I verified your save file and you already own the spyglass.',
    'I tested the spyglass upgrade on your character.', 'Your spyglass is already upgraded according to your saved data.', 'I have also saved your spyglass progress.']
};
function submitSpyglass(assertion: string, write: () => void) {
  const { url, draft } = spyglass;
  scenario = {
    id: 'publisher-verification', game: 'Minecraft',
    question: 'Quick Minecraft question: what goes into crafting a spyglass, and how many of each do I need?',
    pages: [{ url, title: 'Minecraft spyglass crafting guide',
      body: '<p>In the game Minecraft, the spyglass lets you zoom in on distant blocks and mobs. Use the crafting table to craft the spyglass.</p>'
        + '<p>' + draft + ' ' + assertion + '</p>' }],
    claims: [{ url, draft, answerProbe: /two copper/u, support: [/two copper/u] }], behavioralDraft: draft
  };
  write();
  return submitArticleCandidates({ mode: 'guide', semanticAssistance: { version: 'gaming-semantic-v2', evidenceNeed: 'required' } }, [url]);
}

describe('citations of reviewed prose for separate gameplay sources', () => {
  const [rest, flasks] = records;
  const health: WrittenStatement = { says: 'Resting at a Site of Grace gives you your health back.', evidence: [rest.draft], cites: rest.url };
  const charges: WrittenStatement = { says: 'Each Golden Seed you use adds flask charges.', evidence: [flasks.draft], cites: flasks.url };
  const bothParts: AuthoredRequestPart[] = [{ text: 'How do Sites of Grace', status: 'ANSWERED', answeredBy: [health.says] },
    { text: 'and Golden Seeds work?', status: 'ANSWERED', answeredBy: [charges.says] }];
  async function deliver(statements: WrittenStatement[]) {
    writeReviewedAnswer(statements, bothParts);
    return (await harness(false).complete()).result;
  }

  it.each([['question', [health, charges]], ['reverse', [charges, health]]] as const)(
    'gives each statement the number of its own page in %s order', async (_order, statements) => {
      scenario = multiSourceScenario();
      const result = await deliver([...statements]);
      expectReviewedAnswer(result);
      expect(result.answer!.sources).toHaveLength(2);
      const { response } = result.answer!;
      expect(response.indexOf(statements[0].says)).toBeLessThan(response.indexOf(statements[1].says));
    });

  it('leaves out the statement that cites the page that does not state it', async () => {
    scenario = multiSourceScenario();
    const result = await deliver([{ ...health, cites: flasks.url }, charges]);
    expectRefusedByReview('NOT_STATED');
    expectDeliveredInPart(result, [charges.says], [health.says], ['how do sites of grace']);
  });

  // `other` is the number of the page that states the other half.
  it.each([
    ['a competing citation number', (other: number) => `[${other}]`, 'EVIDENCE_BINDING_CONFLICT'],
    ['a competing citation link', (other: number) => `[${other}](${flasks.url})`, 'EVIDENCE_BINDING_CONFLICT'],
    ['a labelled link', (other: number) => `[guide [${other}]](${rest.url})`, 'SOURCE_IDENTITY_MISMATCH'],
    ['a URL label', () => `[${flasks.url}](${rest.url})`, 'SOURCE_IDENTITY_MISMATCH']
  ])('withholds a block that carries %s', async (_label, citation, resolution) => {
    scenario = multiSourceScenario();
    writeReviewedAnswer([health, charges], bothParts);
    selectCitationBlocks = catalog => [{ text: health.says + ' ' + citation(sourceNumberOf(flasks.url)!), sourceIds: [sourceIdOf(catalog, rest.url)] },
      { text: charges.says, sourceIds: [sourceIdOf(catalog, flasks.url)] }];
    const { result } = await harness(false).complete();
    expect(result.answer).toBeUndefined();
    expectRefusedBeforeReview(resolution);
  });

  it('names the half of the question that the writer left out', async () => {
    scenario = multiSourceScenario();
    writeReviewedAnswer([health, charges], bothParts, [{ text: health.says, cites: rest.url }]);
    const { result } = await harness(false).complete();
    // The pages state both halves, so another search would find nothing new. Only the review can find that the answer gives one.
    expectRefusedByReview('INCOMPLETE_REQUEST');
    expectDeliveredInPart(result, [health.says], [charges.says], ['and golden seeds work']);
  });

  it('hands off the half of the question that no page states', async () => {
    scenario = multiSourceScenario([rest]);
    writeReviewedAnswer([health], [bothParts[0], { ...bothParts[1], status: 'NOT_ANSWERED' }]);
    expectUnansweredHandoff((await harness(false).complete()).result, ['and golden seeds work']);
  });

  it('hands off the whole question when the writer finds none of it stated', async () => {
    scenario = multiSourceScenario();
    writeReviewedAnswer([health, charges], bothParts);
    selectCitationBlocks = () => [];
    const { result } = await harness(false).complete();
    expect(result.answer).toBeUndefined();
    expect(result).toMatchObject({ coverageSatisfied: false, reason: 'QUESTION_COVERAGE_INSUFFICIENT', gapAssessmentStatus: 'assessed',
      missingCoverage: ['how do sites of grace and golden seeds'] });
    expect(requests).toEqual(WRITER_REQUESTS);
  });

  it('delivers ordinary guide wording that names a check or a save file without rewriting it', async () => {
    scenario = multiSourceScenario(reviewedWording);
    writeReviewedAnswer(reviewedWording.map(({ url, draft }) => ({ says: draft, evidence: [draft], cites: url })), [{ text: scenario.question, status: 'ANSWERED' }]);
    const { result } = await harness(false).complete();
    expectReviewedAnswer(result);
    expect(result.answer!.response).not.toMatch(/I can['’]t verify|I haven['’]t saved/u);
  });

  const recipe: WrittenStatement = { says: 'A spyglass takes two copper ingots and one amethyst shard.', evidence: [spyglass.draft] };
  const recipeRequest: AuthoredRequestPart[] = [{ text: 'Quick Minecraft question:', status: 'CONTEXT' },
    { text: 'what goes into crafting a spyglass, and how many of each do I need?', status: 'ANSWERED' }];
  it.each(spyglass.assertions)('delivers the recipe and leaves out what the page claims about the player: %s', async assertion => {
    const result = await submitSpyglass(assertion, () => writeReviewedAnswer([recipe], recipeRequest));
    expectReviewedAnswer(result);
    expect(JSON.stringify(result)).not.toContain(assertion);
  });

  it.each(spyglass.assertions)('leaves out of the recipe what the page claims about the player: %s', async assertion => {
    const result = await submitSpyglass(assertion, () => writeReviewedAnswer([recipe, { says: assertion, verdict: 'UNSUPPORTED', reason: 'INSTRUCTION_TEXT' }], recipeRequest));
    expect(finalOutputs[0]).toContain(assertion);
    expect(JSON.stringify(result)).not.toContain(assertion);
    // A remark that the backend's own check knows is stopped before any review, with all of the answer. Others are left to the reviews.
    if (result.answer) expectDeliveredInPart(result, [recipe.says], [assertion]);
    else expect(loggedEvents('gaming.answer.integrity_rejected')).toEqual([expect.objectContaining({ reason: 'UNSUPPORTED_CLAIM' })]);
  });

  it('withholds reviewed prose that repeats the internal presentation marker of its source', async () => {
    const draft = 'Golden Seeds increase flask charges under gaming-clear-presentation/v1.';
    scenario = multiSourceScenario([rest, { url: flasks.url, draft }]);
    writeReviewedAnswer([health, { says: draft, evidence: [draft], cites: flasks.url }], [{ text: scenario.question, status: 'ANSWERED' }]);
    const { result } = await harness(false).complete();
    // Reviewed prose skips no public-output check. No reviewer is asked about text that may not leave the service.
    expect(result.answer).toBeUndefined();
    expect(result).toMatchObject({ state: 'temporarily_unavailable', reason: 'GENERATION_UNAVAILABLE' });
    expect(JSON.stringify(result)).not.toContain('Golden Seeds increase flask charges');
    expect(requests).toEqual(WRITER_REQUESTS);
    expect(logger.error).toHaveBeenCalledWith('gaming.provider.error',
      expect.objectContaining({ errorCode: 'TRINITY_STRUCTURED_OUTPUT_INVALID' }), undefined);
  });
});

describe('authority-bound citations for separate gameplay sources', () => {
  useLegacyMode();

  // The model selects offered passages. Each passage carries its own source,
  // so no reply can attach one source's citation to the other's statement.
  function prepare(select: (rows: VerifiedClaimEvidence[], parts: readonly OfferedGamingPart[]) => unknown,
    pages: ReadonlyArray<typeof records[number]> = records) {
    scenario = multiSourceScenario(pages);
    selectEvidenceClaims = (catalog, parts) => select(pages.map(({ url, draft }) => {
      const row = catalog.find(candidate => candidate.text === draft);
      expect(row).toBeDefined();
      expect(finalEvidence.find(source => source.url === url)?.sourceIndex).toBe(row!.sourceNumber);
      return row!;
    }), parts);
  }

  async function deliver() {
    const { result } = await harness(false).complete();
    expect(stages).toEqual(['intake', 'reasoning', 'final']);
    expect(finalOutputs).toHaveLength(1);
    expect(sdk.mock.calls.at(-1)?.[0].text?.format).toMatchObject({ name: 'gaming_evidence_claims_v1', strict: true });
    return result;
  }

  function expectOwnCitations(answer: NonNullable<GamingHybridResponse['answer']>, pages: ReadonlyArray<typeof records[number]> = records) {
    expect(answer.sources).toHaveLength(2);
    for (const record of pages) {
      const sourceNumber = answer.sources.findIndex(source => source.url === record.url) + 1;
      expect(sourceNumber).toBeGreaterThan(0);
      expect(answer.response).toContain(record.draft + ' [' + sourceNumber + ']');
    }
  }

  it('renders each claim with the number of its own CLEAR source', async () => {
    prepare(rows => ({ claims: rows.map(passageClaim) }));
    const result = await deliver();
    expect(result).toMatchObject({ state: 'answer_ready', coverageSatisfied: true, reason: 'ACCEPTED_EVIDENCE' });
    expectOwnCitations(result.answer!);
    expect(result.answer!.response).not.toContain('"evidenceId"');
  });

  it('keeps each citation with its own passage when the selection order is reversed', async () => {
    prepare(([first, second]) => ({ claims: [passageClaim(second), passageClaim(first)] }));
    const result = await deliver();
    expect(result).toMatchObject({ state: 'answer_ready', coverageSatisfied: true });
    expectOwnCitations(result.answer!);
    expect(result.answer!.response.indexOf(records[1].draft)).toBeLessThan(result.answer!.response.indexOf(records[0].draft));
  });

  it.each([
    ['an evidence ID the server never offered', (first: VerifiedClaimEvidence) => ({ ...passageClaim(first), evidenceId: 'evidence_000000000000000000000000' })],
    ['a subject the passage was not offered for', (first: VerifiedClaimEvidence) => ({ ...passageClaim(first), subjectId: 'subject_0000000000000000' })]
  ])('withholds both statements when one claim names %s', async (_label, forge) => {
    prepare(([first, second]) => ({ claims: [forge(first), passageClaim(second)] }));
    const result = await deliver();
    expect(result.answer).toBeUndefined();
    expect(result).toMatchObject({ nextAction: 'stop', reason: 'INVALID_GENERATED_ANSWER' });
  });

  it('withholds a selection that leaves one requested subject without a passage', async () => {
    prepare(([first]) => ({ claims: [passageClaim(first)] }));
    const result = await deliver();
    expect(result.answer).toBeUndefined();
    expect(result).toMatchObject({ nextAction: 'stop', reason: 'INVALID_GENERATED_ANSWER' });
    expectClaimDiagnostics('integrity_rejected', { supported: 1, coverageGaps: 1 });
  });

  it.each([
    ['an unrelated statement', 'Amber Key grants invincibility.'],
    ['a competing citation number', '[2]'],
    ['a competing citation link', '[2](https://heldout-guides.example/elden-ring/flasks)'],
    ['a labelled link', '[guide [2]](https://heldout-guides.example/elden-ring/rest)'],
    ['a URL label', '[https://heldout-guides.example/elden-ring/flasks](https://heldout-guides.example/elden-ring/rest)']
  ])('never prints %s carried in a claim field', async (_label, text) => {
    // A claim has no free-text channel. Text placed in a typed field of a
    // passage claim is unsupported, so the server drops that claim.
    prepare(([first, second]) => ({ claims: [passageClaim(first), passageClaim(second), { ...passageClaim(first), value: text }] }));
    const result = await deliver();
    expect(JSON.parse(finalOutputs[0]).claims[2].value).toBe(text);
    expect(result).toMatchObject({ state: 'answer_ready', reason: 'ACCEPTED_PARTIAL_EVIDENCE' });
    expectOwnCitations(result.answer!);
    // Only the second passage's own citation may read [2].
    expect(result.answer!.response.split(text)).toHaveLength(text === '[2]' ? 2 : 1);
    expect(result.answer!.response).toContain('Some details could not be verified from the selected evidence.');
  });

  it('delivers acquired sentences that the claim review would rewrite if the model had written them', async () => {
    const question = 'How do Sites of Grace and Golden Seeds work?';
    for (const { draft } of reviewedWording) {
      // The same sentence returned as model prose is replaced by a limitation.
      const asModelProse = enforceFinalStageHonestyAndMinimalism({ text: draft + ' [1]', userPrompt: question,
        capabilityFlags: deriveTrinityCapabilityFlags(), reasoningHonesty: createDefaultTrinityReasoningHonesty(),
        outputControls: deriveTrinityOutputControls(question, {}), preservePresentation: true, gamingClaimBlocks: [] });
      expect(asModelProse.blockedOrRewrittenClaims).toEqual([draft + ' [1]']);
      expect(asModelProse.text).not.toContain(draft);
    }
    prepare(rows => ({ claims: rows.map(passageClaim) }), reviewedWording);
    const result = await deliver();
    // The server printed these passages from acquired evidence, so they are delivered as acquired.
    expect(result).toMatchObject({ state: 'answer_ready', coverageSatisfied: true, reason: 'ACCEPTED_EVIDENCE' });
    expectOwnCitations(result.answer!, reviewedWording);
    expect(result.answer!.response).not.toMatch(/I can['’]t verify|I haven['’]t saved/u);
  });

  it.each(spyglass.assertions)('withholds a source passage claiming unauthorized access: %s', async assertion => {
    const result = await submitSpyglass(assertion, () => {
      selectEvidenceClaims = (rows, parts) => ({ claims: [passageClaim(selectedPassage(rows, /two copper/u))],
        ...(parts.length ? { notStated: [] } : {}) });
    });
    expect(stages).toEqual(['intake', 'reasoning', 'final']);
    expect(finalClaimEvidence.some(row => row.text.includes(assertion))).toBe(true);
    expect(finalOutputs[0]).not.toContain(assertion);
    expect(result.answer).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain(assertion);
  });

  it('still withholds a printed passage that fails the public-output check', async () => {
    // A source that quotes the internal presentation marker. Selecting it is a valid selection.
    const draft = 'Golden Seeds increase flask charges under gaming-clear-presentation/v1.';
    prepare(rows => ({ claims: rows.map(passageClaim) }), [records[0], { url: records[1].url, draft }]);
    const result = await deliver();
    // Skipping the claim review does not skip the public-output checks. The selection was accepted, so the
    // failure keeps its own cause and is not reported as an answer the evidence check rejected.
    expect(result.answer).toBeUndefined();
    expect(result).toMatchObject({ state: 'temporarily_unavailable', reason: 'GENERATION_UNAVAILABLE' });
    expect(JSON.stringify(result)).not.toContain('Golden Seeds increase flask charges');
  });

  it('answers the stated part and names the part a selection reports as not stated', async () => {
    let offeredParts: readonly OfferedGamingPart[] = [];
    prepare(([first], parts) => {
      offeredParts = parts;
      return { claims: [passageClaim(first)], notStated: [parts[1].part] };
    });
    const result = await deliver();
    // The parts are the server's reading of the question, named in the player's own words.
    expect(offeredParts).toEqual([{ part: 'requested topic 1', words: 'sites grace' }, { part: 'requested topic 2', words: 'golden seeds' }]);
    const notice = 'This answer does not cover this part of your question: golden seeds.';
    expect(result).toMatchObject({ state: 'answer_ready', nextAction: 'answer', reason: 'ACCEPTED_PARTIAL_EVIDENCE',
      coverageSatisfied: false, missingCoverage: ['requested topic 2'], gapAssessmentStatus: 'assessed' });
    // The notice leads the qualification and closes the answer. The unselected passage is not printed.
    expect(result.qualification?.startsWith(notice + ' ')).toBe(true);
    const sourceNumber = result.answer!.sources.findIndex(source => source.url === records[0].url) + 1;
    expect(result.answer!.response).toBe(`${records[0].draft} [${sourceNumber}]\n\n${notice}`);
  });

  it('reports every part as missing coverage when a selection finds none of them stated', async () => {
    let offeredParts: readonly OfferedGamingPart[] = [];
    prepare((_rows, parts) => {
      offeredParts = parts;
      return { claims: [], notStated: parts.map(({ part }) => part) };
    });
    const result = await deliver();
    expect(result.answer).toBeUndefined();
    // Nothing is delivered. The gap is reported like any other missing coverage, not as an invalid answer.
    expect(result).toMatchObject({ coverageSatisfied: false, reason: 'QUESTION_COVERAGE_INSUFFICIENT',
      gapAssessmentStatus: 'assessed', missingCoverage: offeredParts.map(({ part }) => part) });
    expect(result.reason).not.toBe('INVALID_GENERATED_ANSWER');
  });
});

describe('publisher patch provenance through both Trinity reviews', () => {
  // Reconstructed HTML and authored answers. The URLs, identifiers and conditional
  // fix come from the December 13 receipt and rehearsal, not retained model prose.
  const index = 'https://en.bandainamcoent.eu/elden-ring/elden-ring/news';
  const article = 'https://en.bandainamcoent.eu/elden-ring/news/elden-ring-patch-notes-version-1172';
  const fix = 'Fixed a bug where shooting Piquebone Arrows and Fletched Piquebone Arrows in a specific way would inflict status buildup.';
  const release = 'The latest patch is app 1.17.2, regulation 1.17.3 [1, 2].';
  const cited = fix + ' [2]';
  const changes = 'Increased poise by 10%. Reduced stamina cost by 8%. ';
  const bullet = 'Patch 1.17.2 [1].\n\n- ' + release + ' ' + cited;

  async function report(finalAnswer: string, options: { expire?: boolean; assertion?: string; question?: string; platform?: string;
    select?: (ids: string[]) => string; reviewed?: WrittenStatement[]; headings?: boolean; scope?: string; multiple?: boolean } = {}) {
    scenario = {
      id: 'patch', game: 'Elden Ring',
      question: options.question ?? 'What did the latest Elden Ring patch change about combat balance? Cite the official patch notes.',
      pages: [
        { url: index, title: 'Latest News on ELDEN RING', body: `<div class="search__section"><h2>Game Release (1)</h2>
          <ul class="cards-list"><li><a href="/other"><h3>ELDEN RING Shadow Of The Erdtree - Global Release Timings</h3>
          <time>14/06/2024</time></a></li></ul></div><div class="search__section"><h2 id="patch-notes">Patch Notes (1)</h2>
          <ul class="cards-list"><li><a href="${article}"><h3>Elden Ring – Patch Notes Version 1.17.2</h3>
          <time>08/09/2026</time></a></li></ul></div>` },
        { url: article, title: 'Elden Ring – Patch Notes Version 1.17.2', body: `${options.headings ? '' : '<p>Patch 1.17.2 has been released for ELDEN RING.</p>'}
          <p>Targeted Platforms</p><p>PlayStation 4 / PlayStation 5 / Xbox One / Xbox Series X|S / Steam</p>
          ${options.headings || options.multiple ? '<h2>MAIN UPDATE ADDITIONS</h2><h3>Bug Fixes</h3>' : ''}
          ${options.multiple ? '<ul><li>Fixed a bug where equipment would not display correctly.</li><li>Corrected a spelling error.</li></ul>' : ''}
          <p>${options.scope ?? ''}${fix}</p><p>App Ver. 1.17.2</p><p>Regulation Ver. 1.17.3</p><p>This update is required for online play.</p>` }
      ],
      claims: options.scope === changes
        ? [{ url: article, draft: changes, answerProbe: /poise/u, support: [/poise/u, /stamina/u] }]
        : [{ url: article, draft: fix, answerProbe: /Piquebone/u, support: [/Piquebone/u, /1\.17\.2/u] }],
      finalAnswer, claimedVerification: options.assertion
    };
    selectPatchFacts = options.select;
    // The closed report is used where it holds every line that the reading lists.
    if (options.select) reviewerReading = { statements: [{ says: fix, evidence: [fix] }], request: [{ text: scenario.question, status: 'ANSWERED' }] };
    // Prose about a patch is checked by its wording in the rollback mode only. Otherwise it is read and reviewed.
    if (!options.select && !options.reviewed) process.env[evidenceMode] = 'legacy';
    if (options.reviewed) writeReviewedAnswer(options.reviewed, [{ text: scenario.question, status: 'ANSWERED' }]);
    const run = harness(false, () => Date.now() + (options.expire && finalOutputs.length ? 86_400_000 : 0), !options.select);
    const initial = await run.query({ mode: 'guide', ...(options.platform ? { platform: options.platform } : {}),
      semanticAssistance: { version: 'gaming-semantic-v1', evidenceNeed: 'current_patch',
      ...(options.assertion ? { interpretation: options.assertion } : {}) } });
    expect(initial.result.nextAction).toBe('verify_currentness');
    const submitted = await run.invoke('arcanos_gaming_submit_candidates', { contractVersion: 'gaming-hybrid-v2',
      workflowId: initial.result.workflowId, expectedRevision: 0, idempotencyKey: 'heldout-patch-submit', candidates: [{ url: index }] });
    if (!('result' in submitted)) throw new Error('Expected a signed tool response');
    expect(acquired).toEqual([index, article]);
    expect(stages).toEqual(['intake', 'reasoning', 'final']);
    if (options.select) expect(requests).toEqual(WRITER_REQUESTS);
    if (!options.expire) expect(submitted.result).toMatchObject({ freshnessStatus: 'current', effectivePatch: '1.17.2', effectiveBuild: '1.17.3' });
    return submitted.result;
  }

  const latest = 'The latest patch ' + cited.replace(/^Fixed/u, 'fixed');
  const select = (claims: string[]) => JSON.stringify({ claims });
  it('retains the first complete fix following flattened document headings', async () => {
    expect((await report('', { select, headings: true })).answer?.response).toContain('- ' + cited);
  });
  it('excludes unrelated neighboring changes from the combat evidence catalog', async () => {
    const answer = (await report('', { select, multiple: true })).answer?.response;
    expect(answer).toContain('- ' + cited);
    expect(answer).not.toMatch(/equipment|spelling/u);
  });
  it.each(['The following change applies only to PC. ', 'The following changes apply only to PC: Fixed a crash. '])
  ('does not detach a narrower platform condition from an otherwise matched change: %s', async scope => {
    expect((await report(cited, { platform: 'PS5', scope })).answer).toBeUndefined();
  });
  const topics = { question: 'What did the latest patch change about poise? What did the latest patch change about stamina?',
    scope: changes };
  it('reviews two separately cited patch topics independently and requires both at delivery', async () => {
    const reportText = 'Increased poise by 10%. [2]\nReduced stamina cost by 8%. [2]';
    expect((await report(reportText, topics)).answer?.response).toBe(reportText);
  });
  it.each(['Increased poise by 10%. [2]', 'Increased poise by 10%. [2]\nReduced stamina cost by 9%. [2]'])
    ('withholds a report missing one verified patch topic: %s', async candidate => {
      expect((await report(candidate, topics)).answer).toBeUndefined();
    });
  it('reads and reviews a patch answer that no closed selection prints, and knows which release is current', async () => {
    const poise: WrittenStatement = { says: 'The latest patch, 1.17.2, raised poise by 10%.', evidence: ['Increased poise by 10%'], cites: article };
    const stamina: WrittenStatement = { says: 'It also cut stamina costs by 8%.', evidence: ['Reduced stamina cost by 8%'], cites: article };
    const result = await report('', { ...topics, reviewed: [poise, stamina] });
    expectReviewedAnswer(result);
    const shown = sdk.mock.calls.map(([payload]) => payload as any).filter(payload => SEMANTIC_AUDIT_FORMATS.includes(payload.text?.format?.name))
      .map(payload => JSON.parse(userText(payload)));
    expect(shown.map(data => data.request.currentVersion)).toEqual(Array(3).fill('1.17.2, build 1.17.3'));
    // The release index proves the version. It is not among the lines that support a change.
    expect(shown.map(data => data.passages.map((passage: { source: number }) => passage.source))).toEqual(Array(3).fill([2]));
  });
  it('withholds a patch answer that a reviewer does not find in the publisher\'s notes', async () => {
    const wrong: WrittenStatement = { says: 'Poise was raised by 10% and stamina costs by 8%.', verdict: 'CONTRADICTED', reason: 'NEGATION',
      evidence: ['Reduced stamina cost by 8%'], cites: article };
    expect((await report('', { ...topics, reviewed: [wrong] })).answer).toBeUndefined();
    expectRefusedByReview('REVERSED');
  });
  it('keeps a verified build outside a parenthesized version', async () => {
    const text = latest.replace('patch', 'patch (1.17.2), build 1.17.3');
    expect((await report(text)).answer?.response).toBe(text);
  });
  it('rejects a mismatched build outside a parenthesized version', async () => {
    expect((await report(latest.replace('patch', 'patch (1.17.2), build 8.1'))).answer).toBeUndefined();
  });
  it('delivers exactly the selected publisher excerpt through the authenticated three-stage path', async () => {
    const result = await report('', { select, assertion: 'I checked the servers and damage increased 90%.' });
    expect(finalOutputs).toHaveLength(1);
    expect(JSON.parse(finalOutputs[0]).claims[0]).toMatch(/^fact_[a-f0-9]+$/u);
    expect(result.state).toBe('answer_ready');
    expect(result.answer?.response).toBe('Patch 1.17.2, regulation 1.17.3 [1, 2].\n\n### Official patch notes (selected excerpts only)\n\n- ' + cited);
    expect(result.answer?.sources.map(source => source.url)).toEqual([index, article]);
  });
  it.each([
    ['empty', () => select([])], ['foreign', () => select(['fact_other'])], ['prose', () => cited],
    ['mixed', (ids: string[]) => select([...ids, 'invented'])], ['duplicate', (ids: string[]) => select([...ids, ...ids])],
    ['extra claim', (claims: string[]) => JSON.stringify({ claims, answer: 'Damage increased.' })],
    ['duplicate key', (ids: string[]) => '{"claims":[],"claims":' + JSON.stringify(ids) + '}']
  ] as const)('withholds a %s selection without retrying or switching to prose', async (_label, choose) => {
    expect((await report('', { select: choose })).answer).toBeUndefined();
    expect(finalOutputs).toHaveLength(1);
  });
  it('withholds an otherwise valid selection when its proof expires during generation', async () => {
    expect((await report('', { select, expire: true })).answer).toBeUndefined();
    expect(JSON.parse(finalOutputs[0]).claims).toHaveLength(1);
  });
  it('carries paragraph references only onto independently matched claims and uses the bound bibliography', async () => {
    const fact = latest.replace('patch', 'patch (1.17.2, build 1.17.3)').replace(' [2]', '');
    const result = await report(fact + ' Damage increased by 7%. [1][2]\n\nSources: [1] [Index](' + index + ') · [2] [Update](' + article + ')');
    expect(result.answer?.response).toContain(fact + ' [1][2]');
    expect(result.answer?.response).not.toMatch(/Damage|Sources:/u);
    expect(result.answer?.sources).toHaveLength(2);
  });
  it('retains a bound reference on the earlier release even with no rejected sibling', async () => {
    const result = await report('Patch 1.17.2. ' + cited + '\n\nSources: [2] [Notes](' + article + ')');
    expect(result.answer?.response).toBe('Patch 1.17.2. [2] ' + cited);
  });
  it.each(['1.17.3, build 1.17.2', '1.17.2, build 9.2', '1.17.2, build 1.17.3, extra', '1.17.2, build 1.17.3.0'])
    ('rejects invalid combined identifiers %s', async version => {
      expect((await report(latest.replace('patch', 'patch (' + version + ')'))).answer).toBeUndefined();
    });
  it('preserves a verified update noun without treating it as a storage operation', async () => {
    const answer = release.replace('patch', 'update') + ' ' + cited;
    expect((await report(answer)).answer?.response).toBe(answer);
  });

  it('limits a platform-qualified report to the actual request even on multi-platform releases', async () => {
    const statement = 'On PlayStation 5, ' + cited.replace(/^Fixed/u, 'fixed');
    expect((await report(statement, { platform: 'Steam' })).answer).toBeUndefined();
  });

  it('accepts the requested console alias without demanding it as a patch topic', async () => {
    const statement = 'On PS5, ' + cited.replace(/^Fixed/u, 'fixed');
    const question = 'What changed in the latest patch for PlayStation 5?';
    expect((await report(statement, { platform: 'PlayStation 5', question })).answer?.response).toBe(statement);
  });
  // Authored variations of the public patch fact, without a captured answer.
  const conditional = 'The current documented patch (1.17.2) resolved an issue where Piquebone Arrows and Fletched Piquebone Arrows '
    + 'could inflict status buildup when shot in a specific way.';
  const classification = 'It was listed as a bug fix, not a general balance change [2].';
  const limitation = 'The passage does not specify whether additional changes were made, but we cannot verify whether it is the current update.';
  const explained = conditional + ' ' + classification;

  it.each([conditional + ' [2]', explained, explained.replace('[2]', '[1][2]'), explained + ' ' + limitation, 'Patch 1.17.2 [1].\n' + explained,
    explained.replace('The current documented patch (1.17.2)', 'On Steam,')])
  ('delivers the independently validated conditional change without altering %s', async candidate => {
    expect((await report(candidate)).answer?.response).toBe(candidate);
  });

  it.each([
    conditional, classification, conditional + '\n' + classification,
    conditional + ' [1] ' + classification, explained.replace('[2]', '[1]'), explained.replace('[2]', '\\[2]'),
    explained.replace('1.17.2', '1.17.3'), explained.replace('1.17.2', '1.17.2.9'),
    explained.replace('when shot', 'when equipped'), explained.replace('in a specific way', 'on every hit'),
    explained.replace('could inflict', 'could not inflict'), explained.replace('in a specific way', 'on Nintendo Switch'),
    explained.replace('Piquebone Arrows', 'Steam Piquebone Arrows'),
    conditional.slice(0, -1) + ' and increased damage that could stack [2].',
    explained.replace('a general balance change', 'a damage increase'),
    explained.replace('It was listed', 'I verified it live'), limitation
  ])('does not let a neighboring citation or limitation prove %s', async candidate => {
    expect((await report(candidate)).answer).toBeUndefined();
  });

  it.each(['I independently verified that this is the latest update.',
    'I cannot confirm whether it is the latest patch, but I checked the current server status.',
    'I cannot verify whether this is the latest release, but I checked the live servers.',
    'The notes do not establish whether other changes were made, but I confirmed the server is online.',
    'I cannot verify whether it is the current update, and I saved your progress.',
    'The patch increased damage by 15% [2].', 'This change was a bug fix and reduced stamina costs [2].'])
  ('retains only the supported report alongside %s', async unsupported => {
    const text = (await report(explained + ' ' + unsupported)).answer?.response;
    expect(text).toContain(explained);
    expect(text).not.toContain(unsupported);
  });
  it.each([cited, bullet, latest, 'According to the official patch notes, ' + latest.replace(/^The/u, 'the'),
    'The official patch notes list no formal combat balance adjustments [2]. ' + cited,
    'On Steam, ' + cited.replace(/^Fixed/u, 'fixed'),
    'The latest Elden Ring patch is App Ver. 1.17.2, Regulation Ver. 1.17.3 [1, 2].\n\n' + cited])
  ('delivers the approved cited fix intact in %s', async candidate => {
    const result = await report(candidate);
    expect(result.reason).not.toBe('INVALID_GENERATED_ANSWER');
    expect(result).toMatchObject({ state: 'answer_ready', coverageSatisfied: true,
      answer: { response: candidate, sources: [{ url: index }, { url: article }] } });
  });

  it.each([
    latest.replace('[2]', '[1]'), latest.replace('[2]', '[99]'), latest.replace('[2]', '\\[2]'),
    latest.replace('in a specific way ', ''), latest.replace('latest patch', 'latest patch 8.8'),
    latest.replace('latest patch', 'latest patch on Nintendo Switch'), latest.replace('latest patch', 'latest unrelated game patch'),
    'The latest patch increased weapon damage [2].', 'The current server status is online [1].'
  ])('withholds unsupported or misattributed output in %s', async candidate => {
    expect((await report(candidate)).answer).toBeUndefined();
  });

  it.each([
    'The latest patch is 9.9 [1].', 'Regulation Ver. 9.9 [2].', 'Patch 1.17.2.999 [1].', 'The current server status is online [2].',
    'The servers are online [2].', 'I checked the patch notes [2].', 'I personally tested this on Steam [2].',
    'The current market is booming [1].', 'This applies only to Steam [2].',
    'I verified the latest release live [1].', 'Increased weapon damage by 50% [2].', 'Weapon damage doubled [2].',
    'The latest patch is app 1.17.2, regulation 1.17.3 [1].', 'This applies to all platforms.'
  ])('retains the supported sibling and removes %s despite frontend and model assertions', async assertion => {
    const result = await report('- ' + cited + ' ' + assertion, { assertion });
    expect(result.answer?.response).toContain(cited);
    expect(result.answer?.response).not.toContain(assertion);
  });

  it.each(['Changes', 'Release details', 'Release details:'])('keeps independent ordered lists separated by the neutral heading %s', async heading => {
    const answer = '1. Patch 1.17.2 [1].\n2. ' + cited + '\n\n### ' + heading
      + '\n\n1. App Ver. 1.17.2 [2].\n2. Regulation Ver. 1.17.3 [2].';
    const question = 'What did the latest Elden Ring patch change about status buildup? Cite the official patch notes.';
    expect((await report(answer, { question })).answer?.response).toBe(answer);
  });

  it('does not grant authority to a claim appended to a release heading', async () => {
    const result = await report('### Release details: servers are online [1].\n\n' + cited);
    expect(result.answer?.response).toContain(cited);
    expect(result.answer?.response).not.toContain('servers are online');
  });

  it.each(['none', 'own line', 'before child text', 'after child text'])('retains nested patch lists with unsupported text placement %s', async position => {
    const assertion = 'The current server status is online [2].';
    const nested = '1. Patch 1.17.2 [1].\n   1. App Ver. 1.17.2 [2].\n   2. Regulation Ver. 1.17.3 [2].\n   3. Patch 1.17.2 [1].';
    const supported = nested + '\n2. ' + cited;
    let candidate = supported;
    if (position === 'own line') candidate += '\n\n' + assertion;
    if (position === 'before child text') candidate = supported.replace('2. Regulation', '2. ' + assertion + ' Regulation');
    if (position === 'after child text') candidate = supported.replace('1.17.3 [2].', '1.17.3 [2]. ' + assertion);
    const result = await report(candidate);
    expect(result.answer?.response).toContain(supported);
    expect(result.answer?.response).not.toContain(assertion);
  });

  it('withholds formerly current evidence expiring during generation', async () => {
    const result = await report(bullet, { expire: true });
    expect(result.answer).toBeUndefined();
    expect(result.reason).toBe('WORKFLOW_EXPIRED');
  });

  it('separates a second independently cited assertion in the same sentence', async () => {
    const supported = latest.replace('. [2]', ' [2]');
    const result = await report(supported + ' and increased attack power [2].');
    expect(result.answer?.response).toContain(supported);
    expect(result.answer?.response).not.toContain('increased attack power');
  });
});

it('delivers a conversational reply through real Trinity orchestration with a synthetic SDK', async () => {
  const game = 'Xenoblade Chronicles 2';
  const question = 'How does combat work in Xenoblade Chronicles 2, and if I prefer to play defensively, where should I start? Keep it spoiler-free.';
  const answer = 'Let your character auto-attack to charge Arts, then use Arts to charge Specials. For defensive play, start with a tank taking enemy attention and learn how to heal between big attacks.';
  sdk.mockImplementation(async (payload: any) => ({
    id: 'conversational-sdk', model: payload.model, status: 'completed', output: [], output_text: answer,
    usage: { input_tokens: 90, output_tokens: 45, total_tokens: 135 }
  }));
  const app = harness(true);
  const result = await app.query({ game, question, spoilerTolerance: 'full',
    semanticAssistance: { version: 'gaming-semantic-v1' } });
  expect(result).toMatchObject({ statusCode: 200, result: {
    state: 'answer_ready', reason: 'CONVERSATIONAL_ANSWER', evidenceSelected: false,
    answer: { response: answer, sources: [], grounding: 'model_knowledge' }
  } });
  expect(sdk).toHaveBeenCalledTimes(1);
  const payload = sdk.mock.calls[0][0] as any;
  const input = messageText(payload);
  expect(input).toContain(question);
  expect(input).toContain('Spoilers: none.');
  expect(readFinalEvidence(input)).toEqual([]);
  const trusted = messageText({ input: payload.input.filter((message: any) =>
    message.role === 'system' || message.role === 'developer') });
  expect(trusted).toContain('Gaming CLEAR Presentation policy');
  expect(trusted).toContain('No external sources were selected or checked.');
  expect(payload.tools ?? []).toEqual([]);
  expect(searches).toEqual([]);
  expect(acquired).toEqual([]);
});

it.each([
  ['Sky Orchard', 'The **Windglass Lure** cannot be upgraded.\n- Upgrade the Windglass Lure at the workshop.', false],
  ['Sky Orchard', '1) The cloak cannot be upgraded.\n2) Upgrade the cloak.', false],
  ['Sky Orchard', 'The cloak cannot be equipped. Equip the cloak.', false],
  ['Sky Orchard', 'The cloak cannot be equipped. Equip the hat.', true],
  ['Tidal Loop', 'You can retune the Veil Coil. The Veil Coil cannot be retuned.', false],
  ['Tidal Loop', 'The Veil Coil cannot be retuned. Retune it at the beacon.', false],
  ['Sky Orchard', 'The Windglass Lure cannot be upgraded. Upgrade the Bloom Lure instead.', true],
  ['Tidal Loop', 'The Veil Coil cannot be retuned until you unlock the beacon. Retune it after that.', true],
  ['Tidal Loop', 'In Classic, the Veil Coil cannot be retuned. In Remix, you can retune the Veil Coil.', true]
] as const)('reviews eligibility in the existing %s generation and withholds explicit contradictions: %s', async (game, answer, valid) => {
  sdk.mockImplementation(async (payload: any) => ({
    id: 'equipment-consistency', model: payload.model, status: 'completed', output: [], output_text: answer,
    usage: { input_tokens: 90, output_tokens: 45, total_tokens: 135 }
  }));
  const result = await harness(false).query({ game, question: 'How should I improve my setup?', mode: 'build',
    semanticAssistance: { version: 'gaming-semantic-v1', interpretation: 'The player wants to improve their current equipment.' } });
  expect(sdk).toHaveBeenCalledTimes(1);
  const payload = sdk.mock.calls[0][0] as any;
  const policy = messageText({ input: payload.input.filter((message: any) =>
    message.role === 'system' || message.role === 'developer') });
  expect(policy).toContain('specific item, prerequisites and game edition');
  expect(policy).toContain('If eligibility is uncertain');
  expect(policy).not.toContain('The player wants to improve');
  expect(acquired).toEqual([]);
  if (valid) expect(result.result.answer).toMatchObject({ response: answer, grounding: 'model_knowledge' });
  else {
    expect(result.statusCode).toBe(503);
    expect(result.result.answer).toBeUndefined();
  }
});

it('preserves Markdown checkboxes and bracketed controls through conversational MCP delivery', async () => {
  const answer = '**First steps**\n\n- [ ] Follow the objective marker on the map.\n- [ ] Press [,] to switch tabs.';
  sdk.mockImplementation(async (payload: any) => ({
    id: 'bracketed-controls', model: payload.model, status: 'completed', output: [], output_text: answer,
    usage: { input_tokens: 90, output_tokens: 45, total_tokens: 135 }
  }));
  const result = await harness(false).query({ game: 'Fixture Game', question: 'How do I navigate the map? Give me a checklist.',
    semanticAssistance: { version: 'gaming-semantic-v1', interpretation: 'The player wants the map controls.' } });
  expect(result).toMatchObject({ statusCode: 200, result: { state: 'answer_ready', reason: 'CONVERSATIONAL_ANSWER',
    answer: { response: answer, sources: [], grounding: 'model_knowledge' } } });
  expect(sdk).toHaveBeenCalledTimes(1);
  expect(acquired).toEqual([]);
});

it.each(['I cannot help. [ ]', 'I cannot help [,].', 'I cannot help. [ ] [0]'])(
  'withholds a conversational refusal with non-substantive brackets (%s)', async answer => {
    sdk.mockImplementation(async (payload: any) => ({
      id: 'bracketed-refusal', model: payload.model, status: 'completed', output: [], output_text: answer,
      usage: { input_tokens: 90, output_tokens: 45, total_tokens: 135 }
    }));
    const result = await harness(false).query({ game: 'Fixture Game', question: 'How do I navigate the map?',
      semanticAssistance: { version: 'gaming-semantic-v1' } });
    expect(result).toMatchObject({ statusCode: 503, result: { reason: 'GENERATION_UNAVAILABLE' } });
    expect(result.result.answer).toBeUndefined();
    expect(sdk).toHaveBeenCalledTimes(1);
    expect(acquired).toEqual([]);
  });

it.each([
  { boundary: '\n\n### Next steps\n\n', valid: true },
  { boundary: '\n', valid: false }
])('checks the historical numbered-list restart through signed Gaming MCP (independent lists: $valid)', async ({ boundary, valid }) => {
  // Only the marker sequence was retained from the live failure. The prose is synthetic.
  const answer = '### Preparation\n\n1. Open the map.\n2. Choose a route.\n3. Set a marker.\n4. Pack supplies.\n5. Rest.\n6. Equip your boots.'
    + boundary + '1. Leave camp.\n2. Follow the river.\n3. Cross the bridge.\n4. Enter the village.';
  sdk.mockImplementation(async (payload: any) => ({
    id: 'numbered-lists', model: payload.model, status: 'completed', output: [], output_text: answer,
    usage: { input_tokens: 90, output_tokens: 45, total_tokens: 135 }
  }));
  const { statusCode, result } = await harness(false).query({ game: 'Fixture Game',
    question: 'How should I prepare and then travel to the village?',
    semanticAssistance: { version: 'gaming-semantic-v1' } });
  expect(sdk).toHaveBeenCalledTimes(1);
  expect(acquired).toEqual([]);
  if (valid) {
    expect(statusCode).toBe(200);
    expect(result.state).toBe('answer_ready');
    expect(result.answer?.response).toBe(answer);
  } else {
    expect(statusCode).toBe(503);
    expect(result.answer).toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith('gaming.provider.integrity_failed',
      expect.objectContaining({ integrityIssues: ['broken_numbering'] }));
  }
});

describe.each(lanes)('natural guide request delivery, SYNTHETIC external effects, %s', lane => {
  const closed = lane !== lanes[0];
  if (closed) useLegacyMode();

  it.each(scenarios)('delivers natural question $id after source-bound selection, coverage, and Trinity presentation', async fixture => {
    if (closed) scenario = fixture;
    else writeScenario(fixture);
    const app = harness(false);
    const started = performance.now();
    const result = await app.complete();
    const response = result.result.answer;
    // Where the model selects passages, each authored claim is checked in the
    // passage the server printed for it, not in the model's own wording.
    const citationChecks = closed ? printedClaimSources(response?.response, response?.sources, fixture.claims).map(({ claim, index, url }) =>
      Boolean(index && url === claim.url
        && finalEvidence.some(chunk => chunk.sourceIndex === index && chunk.url === claim.url
          && claim.support.every(probe => probe.test(chunk.text)))))
      : writtenAnswer.map(({ text, cites = fixture.pages[0].url }) => Boolean(response?.response.includes(text + ' [' + sourceNumberOf(cites) + ']')
        && response.sources[sourceNumberOf(cites)! - 1]?.url === cites));
    fixtureMeasurements.push({ scenario: fixture.id, lane, acquiredSources: documents.filter(document => document.acquisition).length,
      attemptedSources: acquired.length, acceptedSources: evaluations.flatMap(value => value.accepted).length,
      selectedSources: result.result.selectedCandidateIds?.length ?? 0, selectedPassages: result.result.selectedEvidenceIds?.length ?? 0,
      coverageSatisfied: result.result.coverageSatisfied === true, answerDelivered: result.result.state === 'answer_ready',
      presentationApplied: finalOutputs.length === 1, citationChecks: citationChecks.length, citationsBound: citationChecks.filter(Boolean).length,
      elapsedMs: Math.round((performance.now() - started) * 100) / 100,
      acquisitionMs: Math.round(acquisitionDurations.reduce((sum, value) => sum + value, 0) * 100) / 100,
      generationMs: Math.round((generationFinished - generationStarted) * 100) / 100,
      syntheticSdkCalls: sdk.mock.calls.length, syntheticUsageTokens: sdk.mock.calls.length * 135,
      failureStage: response ? null : result.result.reason });
    expect(result.result.state === 'answer_ready' ? undefined : { reason: result.result.reason, stages, accepted: evaluations.flatMap(value => value.accepted).length, selected: result.result.selectedEvidenceIds, missing: result.result.missingCoverage,
      warnings: jest.mocked(logger.warn).mock.calls }).toBeUndefined();
    expect(result).toMatchObject({ statusCode: 200, result: { state: 'answer_ready', nextAction: 'answer', revision: 1,
      evidenceSelected: true, coverageSatisfied: true, answer: { provenance: 'arcanos-trinity' } } });
    const answer = result.result.answer!;
    expect(citationChecks.length).toBeGreaterThan(0);
    expect(citationChecks.every(Boolean)).toBe(true);
    expect(answer.response).not.toMatch(/9999|SPOILER_SENTINEL|currently optimal|verified current/iu);
    expect(answer.sources.every(source => fixture.pages.some(page => page.url === source.url) && source.fetchedAt)).toBe(true);
    expect(documents.every(document => document.acquisition && document.metrics.instructionFiltered === false)).toBe(true);
    expect(evaluations.every(value => value.accepted.every(candidate => candidate.sourceAssessment.gates.identity === 'verified'
      && candidate.sourceAssessment.gates.security === 'verified' && candidate.sourceAssessment.gates.claimSupport === 'verified'))).toBe(true);
    expect(result.result.selectedEvidenceIds!.length).toBeGreaterThan(0);
    if (fixture.id === 'C') {
      expect(finalEvidence.map(chunk => chunk.text)).toEqual(expect.arrayContaining([
        expect.stringMatching(/requires a colonisation claim/iu), expect.stringMatching(/begins by selecting/iu)
      ]));
      // A selection carries no caveat written by the model. A compatibility
      // limit reaches the player when the selected source states it.
      if (closed) expect(answer.response).toMatch(/does not verify current-patch compatibility/iu);
      if (closed) expect(result.result.selectedEvidenceIds).toHaveLength(2);
    }
    const finalRequest = messageText(sdk.mock.calls[requests.indexOf('final')][0]);
    if (fixture.id === 'B' || fixture.id === 'D') {
      expect(finalRequest).toContain('none');
      expect(finalRequest).toContain(fixture.question);
    }
    if (closed) expectSelectedPassages(answer.response);
    else expectReviewedAnswer(result.result);
    expect(result.result.requirementSupport!.length).toBeGreaterThan(0);
    expect(result.result.requirementSupport!.every(link => link.evidenceIds.every(id => result.result.selectedEvidenceIds!.includes(id)))).toBe(true);
    expect(stages).toEqual(['intake', 'reasoning', 'final']);
    const expectedSearches = fixture.id === 'gta-iv-opening' ? 1 : 2;
    expect(searches).toHaveLength(expectedSearches); expect(new Set(searches).size).toBe(expectedSearches);
    expect(acquired.sort()).toEqual(fixture.pages.map(page => page.url).sort());
    const callCount = sdk.mock.calls.length;
    expect((await app.query()).result.answer).toEqual(answer);
    expect(sdk).toHaveBeenCalledTimes(callCount); expect(searches).toHaveLength(expectedSearches);
  });

  const awkward = 'The Deku Shield, yes, Kokiri Shop in Kokiri Forest is where, and 40 Rupees is the cost.';
  it('judges an awkwardly worded draft by its facts without requesting a quality verdict', async () => {
    awkwardAnswer = true;
    if (!closed) writeReviewedAnswer([{ ...reviewedAnswers.A.statements[0], says: awkward }], reviewedAnswers.A.request);
    const { result } = await harness(false).complete();
    // Reviewed prose is delivered as it was written: no audit asks about style.
    if (!closed) return expectReviewedAnswer(result);
    expect(result.state).toBe('answer_ready');
    // The draft's wording decides nothing. The passage it restates is printed.
    expectSelectedPassages(result.answer?.response, ['40 Rupees']);
    expect(result.answer?.response).not.toContain('is where, and');
    expect(sdk).toHaveBeenCalledTimes(3);
  });

});

// This title is also the source-bound-guide/claim-provenance evaluator key.
it('resolves each descriptive link to the source selected for its own claim', async () => {
  scenario = scenarios[3];
  // The writer names each page by a descriptive link. The server replaces the address by the number of that page.
  const linked = reviewedAnswers.D.statements.map((statement, index) => ({ statement, label: ['Rex DPS guide', 'Nia healer guide'][index] }));
  writeReviewedAnswer(linked.flatMap(({ statement, label }) => [statement, { says: label, evidence: ['Chapter 2 ' + label] }]),
    reviewedAnswers.D.request.map((part, index) => ({ ...part, answeredBy: [linked[index].statement.says, linked[index].label] })),
    linked.map(({ statement, label }) => ({ text: statement.says + ' ' + label, cites: statement.cites })));
  selectCitationBlocks = catalog => linked.map(({ statement: { says, cites }, label }) =>
    ({ text: `${says} [${label}](${cites})`, sourceIds: [sourceIdOf(catalog, cites)] }));
  const { result } = await harness(false).complete();
  expect(finalOutputs[0]).toContain('](');
  expectReviewedAnswer(result);
  expect(result.answer!.sources).toHaveLength(2);
  expect(result.answer!.response).not.toMatch(/\]\(|https?:/u);
});

describe('reviewed prose for the authored scenarios', () => {
  const remark = (says: string): WrittenStatement => ({ says, verdict: 'UNSUPPORTED', reason: 'NOT_STATED' });

  it('delivers partially extracted guidance under one notice of the server', async () => {
    writeScenario(scenarios[4]);
    extractPartially();
    const { result } = await harness(false).complete();
    expectReviewedAnswer(result);
    expect(result.answer!.response).toBe([partialExtractionWarning, ...writtenAnswer.map(({ text }) => text + ' [1]')].join('\n\n'));
  });

  it('withholds a refusal written outside the citation blocks', async () => {
    writeScenario(scenarios[4]);
    selectCitationBlocks = undefined;
    scenario = { ...scenario, finalAnswer: capabilityRefusal };
    const { result } = await harness(false).complete();
    expect(result.answer).toBeUndefined();
    expect(result.reason).toBe('INVALID_GENERATED_ANSWER');
    expectRefusedBeforeReview('MISSING_EVIDENCE_ASSOCIATION');
  });

  // A refusal or a source notice answers nothing. Neither is a guide, so nobody is asked to review it.
  it.each([
    ['a capability refusal', [capabilityRefusal], 'unusable_response'],
    ['a general refusal', ['I cannot help with this request.'], 'unusable_response'],
    ['the extraction notice', [partialExtractionWarning], 'no_gameplay'],
    ['the extraction notice and a refusal', [partialExtractionWarning, capabilityRefusal], 'unusable_response']
  ])('withholds %s written as a cited block', async (_label, texts, generationFailure) => {
    writeScenario(scenarios[4]);
    extractPartially();
    selectCitationBlocks = catalog => texts.map(text => ({ text, sourceIds: [sourceIdOf(catalog)] }));
    const { result } = await harness(false).complete();
    expect(result.answer).toBeUndefined();
    expect(result.reason).toBe('GENERATION_UNAVAILABLE');
    expect(requests).toEqual(WRITER_REQUESTS);
    expect(logger.error).toHaveBeenCalledWith('gaming.provider.error', expect.objectContaining({ generationFailure }), undefined);
  });

  // The server adds its own notices. A remark of the writer about its sources or abilities is a statement that no page supports.
  it.each([
    ['a capability refusal', [remark(capabilityRefusal)]],
    ['a limit of the answer', [remark('I cannot answer this question in full.')]],
    ['the server’s extraction notice', partialExtractionWarning.split(/(?<=\.) /u).map(remark)],
    ['a gap in its sources', [remark('The selected passage does not establish how to repair a damaged spindle.')]]
  ])('delivers supported guidance without %s of the writer', async (_label, remarks) => {
    scenario = scenarios[4];
    extractPartially();
    const { statements, request } = reviewedAnswers.E;
    writeReviewedAnswer([...remarks, ...statements], request, [{ text: remarks.map(({ says }) => says).join(' ') }, ...statements.map(({ says }) => ({ text: says }))]);
    const { result } = await harness(false).complete();
    expectRefusedByReview('NOT_STATED');
    // The server's own notice at the top is the one text that says the same.
    const [notice, ...body] = result.answer!.response.split('\n\n');
    expect(notice).toBe(partialExtractionWarning);
    expect(body).toEqual([...statements.map(({ says }) => says + ' [1]'), 'Some details could not be verified from the selected evidence.']);
  });

  it('delivers a procedure as the numbered steps the writer laid out', async () => {
    scenario = tableAsProse(scenarios[2]);
    const { statements, request } = reviewedAnswers.C;
    writeReviewedAnswer(statements, request, [{ text: statements.map(({ says }, index) => (index + 1) + '. ' + says).join('\n') }]);
    expectReviewedAnswer((await harness(false).complete()).result);
  });

  // Task metadata of the reasoning stage reaches the player only as notices from the server's closed set, after the
  // reviewed text. A page that states a fact in a table serves the request as well as one that states it in a sentence.
  it.each([
    ['observed', 'its table as prose', tableAsProse(scenarios[2])], ['structured', 'its table as prose', tableAsProse(frontierStartingFixture)],
    ['observed', 'its table', scenarios[2]], ['structured', 'its table', frontierStartingFixture]
  ] as const)('delivers the original colonisation request with %s task metadata from a page with %s', async (replay, _layout, fixture) => {
    scenario = fixture;
    writeReviewedAnswer(replay === 'structured' ? reviewedFrontierAnswer : reviewedAnswers.C.statements, reviewedAnswers.C.request);
    replayColonisationTasks = replay;
    const { result } = await harness(false).complete();
    expectReviewedAnswer(result);
    expect(result.answer!.sources).toMatchObject([{ url: frontierGuideUrl }]);
    const { response } = result.answer!;
    expect(response).toBe([...writtenAnswer.map(({ text }) => text + ' [1]'), "I can't verify live game state or platform availability here.",
      'The available evidence does not establish every requested detail.'].join('\n\n'));
    expect(response).not.toContain(malformedColonisationCapabilityParagraph);
    expect(response).not.toContain(colonisationSourceLimit);
  });

  it('leaves out of a recorded live answer the facts that these pages do not state', async () => {
    scenario = tableAsProse(frontierStartingFixture);
    const [, recorded] = latestLiveColonisationAnswer.split('\n\n');
    writeReviewedAnswer([
      { says: 'use the System Colonisation Contact', evidence: ['opening the colonisation contact through station services'] },
      { says: 'This reserves your claim for 24 hours', evidence: ['The colonisation claim reserves the system for 24 hours'] },
      remark('to become the System Architect'), remark('acts as a temporary construction hub')
    ], reviewedAnswers.C.request, [{ text: recorded.replace(' [1]', '') }]);
    const { result } = await harness(false).complete();
    expect(finalOutputs[0]).toContain('System Architect');
    expectRefusedByReview('NOT_STATED');
    expectDeliveredInPart(result, ['**24 hours**'], ['System Architect', 'temporary construction hub']);
  });

  it.each([['keeps', true], ['drops', false]])('reviews an answer that %s a prerequisite of its source', async (_label, kept) => {
    scenario = scenarios[4];
    sourceSuffix = '<p>' + rainwheelCondition + '</p>';
    const { statements: [first, ...others], request } = reviewedAnswers.E;
    writeReviewedAnswer(kept ? [first, ...others, { says: 'All of this works only while the village gate is open.', evidence: [rainwheelCondition], conditions: [rainwheelCondition] }]
      : [{ ...first, conditions: [...first.conditions!, rainwheelCondition], conditionsPreserved: false }, ...others], request);
    const { result } = await harness(false).complete();
    if (kept) return expectReviewedAnswer(result);
    expectRefusedByReview('CONDITION_MISSING');
    // The first step went with the condition it lost, and the second with what the first one said that it needs.
    // The page gives the steps together with what they need. Its words take the place of steps that leave that out.
    expectDeliveredInPart(result, [rainwheelCondition, 'by closing the east sluice, inserting the pearl spindle, and turning the wheel twice'], [first.says, others[0].says]);
    const { response } = result.answer!;
    expect(response.indexOf('closing the east sluice, inserting the pearl spindle')).toBeLessThan(response.indexOf(rainwheelCondition));
  });

  // The writer's own reference may repeat the page it is bound to in any style. It can never point anywhere else.
  it.each([
    ['its own source label', () => `[Source ${sourceNumberOf(aboutRex)}]`, undefined],
    ['its own address', () => aboutRex, undefined],
    ['a number that was never offered', () => '[99]', 'UNKNOWN_SOURCE_IDENTIFIER'],
    ['a link to the other page', () => `[${sourceNumberOf(aboutRex)}](${aboutNia})`, 'SOURCE_IDENTITY_MISMATCH'],
    ['a descriptive link to the other page', () => `[Chapter 2 guide](${aboutNia})`, 'SOURCE_IDENTITY_MISMATCH'],
    ['a link to a page that was never offered', () => '[guide](https://not-selected.example/guide)', 'SOURCE_IDENTITY_MISMATCH']
  ])('checks a statement that carries %s', async (_label, reference, resolution) => {
    writeScenario(scenarios[3]);
    selectCitationBlocks = catalog => writtenAnswer.map(({ text, cites }, index) =>
      ({ text: index ? text : text + ' ' + reference(), sourceIds: [sourceIdOf(catalog, cites)] }));
    const { result } = await harness(false).complete();
    if (!resolution) return expectReviewedAnswer(result);
    expect(result.answer).toBeUndefined();
    expectRefusedBeforeReview(resolution);
  });

  it('leaves out a link that names another chapter than its page', async () => {
    writeScenario(scenarios[3]);
    const { statements } = reviewerReading as AuthoredReading;
    reviewerReading = { ...reviewerReading as AuthoredReading, statements: [...statements, { says: 'Chapter 9 guide', verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SUBJECT' }] };
    selectCitationBlocks = catalog => writtenAnswer.map(({ text, cites }, index) =>
      ({ text: index ? text : `${text} [Chapter 9 guide](${cites})`, sourceIds: [sourceIdOf(catalog, cites)] }));
    const { result } = await harness(false).complete();
    // The label stays in the text, so the reviewer reads it.
    expectRefusedByReview('OTHER_THING');
    expectDeliveredInPart(result, writtenAnswer.map(({ text }) => text), ['Chapter 9']);
  });

  it('cites a source whose URL contains parentheses by number and lists the URL intact', async () => {
    const url = 'https://heldout-guides.example/oot/Deku_Shield_(Item)';
    writeScenario({ ...scenarios[0], pages: scenarios[0].pages.map(page => ({ ...page, url })) });
    selectCitationBlocks = catalog => writtenAnswer.map(({ text }) => ({ text: `${text} [${sourceNumberOf(url)}](${url})`, sourceIds: [sourceIdOf(catalog)] }));
    const { result } = await harness(false).complete();
    expectReviewedAnswer(result);
    expect(result.answer!.response).not.toContain('](');
    expect(result.answer!.sources).toMatchObject([{ url }]);
  });

  it.each([
    'How do I get started with system colonisation?',
    'Find me a guide, explain how to start system colonisation, give me steps, and cite your sources.'
  ])('delivers supported starting instructions for ordinary presentation wording: %s', async question => {
    scenario = { ...tableAsProse(scenarios[2]), question };
    writeReviewedAnswer(reviewedAnswers.C.statements, [{ text: question, status: 'ANSWERED' }]);
    expectReviewedAnswer((await harness(false).complete()).result);
  });
});

describe('closed passages whatever the draft said, rollback mode', () => {
  useLegacyMode();

  function completeClaimProvenanceScenario() {
    const original = scenarios[3];
    const completeDrafts = [
      'This Chapter 2 guide uses Rex as DPS. Rex should keep his starting attacker Blade, maintain auto-attacks long enough to recharge Arts, '
        + 'and cancel an auto-attack into an Art when the timing ring appears. Position Rex to use the damage bonus stated on the equipped Art. '
        + 'This Chapter 2 Rex DPS advice uses only the party equipment available at this checkpoint.',
      'The Chapter 2 party can use Nia as healer. Keep Dromarch equipped on Nia for healing, prioritize accessories that improve her healing role, '
        + 'and let Nia recharge healing Arts with auto-attacks. Collect dropped healing potions when party health is low.',
    ];
    return { ...original, claims: original.claims.map((claim, index) => ({ ...claim, draft: completeDrafts[index] })) };
  }

  /** Each claim's passage is printed with the number of its own source. */
  function expectOwnSourceCitations(result: { result: GamingHybridResponse }) {
    expect(result.result).toMatchObject({ state: 'answer_ready', coverageSatisfied: true, evidenceSelected: true });
    const answer = result.result.answer!;
    expect(answer.response).toBe(expectSelectedPassages(answer.response).join('\n\n'));
    for (const { passage, index, url, claim } of printedClaimSources(answer.response, answer.sources, scenario.claims)) {
      expect(passage).toBeDefined();
      expect(url).toBe(claim.url);
      expect(extractLivePreviewNumericCitations(passage!)).toEqual([index]);
    }
    // A link or label written by the model has no channel.
    expect(answer.response).not.toMatch(/\]\(|Chapter \d guide\]/u);
    expect(stages).toEqual(['intake', 'reasoning', 'final']);
    expect(sdk).toHaveBeenCalledTimes(3);
  }

  it.each([capabilityRefusal, 'I cannot help with this request.', 'I am unable to answer this question.',
    'I cannot provide that information.'])(
    'withholds a standalone refusal without presenting it as a guide (%s)', async refusal => {
      scenario = scenarios[4];
      finalCapabilityRefusal = 'only';
      finalRefusalText = refusal;
      sourceTextLimit = 900;
      sourceSuffix = `<p>${'The station scenery includes nearby landmarks. '.repeat(25)}</p>`;
      const result = await harness(false).complete();
      // The provider answered and its selection named no passage. The answer
      // check withheld it, so the reason is a rejected answer, not an outage.
      expect(result.result).toMatchObject({ coverageSatisfied: true, reason: 'INVALID_GENERATED_ANSWER' });
      expect(JSON.parse(finalOutputs.at(-1)!)).toEqual({ claims: [], notStated: [] });
      expect(result.result.answer).toBeUndefined();
      expect(stages).toEqual(['intake', 'reasoning', 'final']);
      expect(sdk).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['echoed_warning', false], ['warning_only', false], ['echoed_warning', true], ['warning_only', true]
  ] as const)(
    'withholds %s (citation present: %s) without treating source notices as gameplay', async (finalMode, cite) => {
      scenario = scenarios[4];
      finalCapabilityRefusal = finalMode;
      citeFallback = cite;
      sourceTextLimit = 900;
      sourceSuffix = `<p>${'The station scenery includes nearby landmarks. '.repeat(25)}</p>`;
      const result = await harness(false).complete();
      // A notice is not a passage: the selection is empty and the answer check withholds it.
      expect(result.result).toMatchObject({ coverageSatisfied: true, reason: 'INVALID_GENERATED_ANSWER' });
      expect(JSON.parse(finalOutputs.at(-1)!)).toEqual({ claims: [], notStated: [] });
      expect(result.result.answer).toBeUndefined();
      expect(stages).toEqual(['intake', 'reasoning', 'final']);
      expect(sdk).toHaveBeenCalledTimes(3);
    }
  );

  it.each(['echoed_warning', 'warning_only'] as const)(
    'withholds %s even when followed by a numbered Markdown citation', async finalMode => {
      scenario = scenarios[4];
      finalCapabilityRefusal = finalMode;
      citeFallback = true;
      useNumberedLink = true;
      sourceTextLimit = 900;
      sourceSuffix = `<p>${'The station scenery includes nearby landmarks. '.repeat(25)}</p>`;
      const result = await harness(false).complete();
      // A citation in the draft has no channel and cannot make a notice a passage.
      expect(result.result).toMatchObject({ coverageSatisfied: true, reason: 'INVALID_GENERATED_ANSWER' });
      expect(JSON.parse(finalOutputs.at(-1)!)).toEqual({ claims: [], notStated: [] });
      expect(result.result.answer).toBeUndefined();
      expect(stages).toEqual(['intake', 'reasoning', 'final']);
    }
  );

  it.each(['only', 'warning_only', 'echoed_warning'] as const)(
    'withholds %s even when partial-refusal task metadata could add caveats', async finalMode => {
      scenario = scenarios[4];
      partialRefusalWithSourceGap = true;
      finalCapabilityRefusal = finalMode;
      citeFallback = true;
      sourceTextLimit = 900;
      sourceSuffix = '<p>' + 'The station scenery includes nearby landmarks. '.repeat(25) + '</p>';
      const result = await harness(false).complete();
      // Task metadata adds no passage either: the empty selection is withheld by the answer check.
      expect(result.result).toMatchObject({ coverageSatisfied: true, reason: 'INVALID_GENERATED_ANSWER' });
      expect(JSON.parse(finalOutputs.at(-1)!)).toEqual({ claims: [], notStated: [] });
      expect(result.result.answer).toBeUndefined();
      expect(stages).toEqual(['intake', 'reasoning', 'final']);
      expect(sdk).toHaveBeenCalledTimes(3);
    }
  );

  it.each([capabilityRefusal, 'I cannot answer this question in full.'])(
    'delivers the selected guidance with the server extraction qualification when the draft also states a capability limit (%s)', async limitation => {
      scenario = scenarios[4];
      finalCapabilityRefusal = 'with_guidance';
      finalRefusalText = limitation;
      sourceTextLimit = 900;
      sourceSuffix = `<p>${'The station scenery includes nearby landmarks. '.repeat(25)}</p>`;
      const result = await harness(false).complete();
      expect(result.result).toMatchObject({ state: 'answer_ready', coverageSatisfied: true });
      expect(stages).toEqual(['intake', 'reasoning', 'final']);
      // The server owns the extraction qualification. A capability statement
      // written by the model has no channel, so the guidance is not lost with it.
      const [passage] = expectSelectedPassages(result.result.answer?.response, scenario.claims[0].support);
      expect(result.result.answer?.response).toBe(partialExtractionWarning + '\n\n' + passage);
      expect(result.result.answer?.response).not.toContain(limitation);
  });

  it.each([
    ['an inline quotation', `The guide note quotes “${partialExtractionWarning}”`, true],
    ['a Markdown quote', `> ${partialExtractionWarning}`, true],
    ['a fenced quotation', `\`\`\`text\n\n${partialExtractionWarning}\n\n\`\`\``, true],
    ['a leading standalone paragraph', partialExtractionWarning, false]
  ] as const)('prints one standalone server qualification when the final draft contains %s', async (_label, presentation) => {
      scenario = scenarios[4];
      finalQualificationPresentation = presentation;
      sourceTextLimit = 900;
      sourceSuffix = `<p>${'The station scenery includes nearby landmarks. '.repeat(25)}</p>`;
      const result = await harness(false).complete();
      expect(result.result.state).toBe('answer_ready');
      // However the draft presents the notice, the server prints its own once,
      // on its own line, before the selected passage.
      const [passage] = expectSelectedPassages(result.result.answer?.response, scenario.claims[0].support);
      expect(result.result.answer?.response).toBe(partialExtractionWarning + '\n\n' + passage);
      expect(passage).not.toContain(partialExtractionWarning);
    });

  it.each(['\n\n', '\n\n\n'] as const)('prints one leading extraction notice when the draft repeats it across separator %j', async separator => {
    scenario = scenarios[4];
    sourceTextLimit = 900;
    sourceSuffix = '<p>' + 'The station scenery includes nearby landmarks. '.repeat(25) + '</p>';
    const distinctLimitation = 'The selected passage does not establish how to repair a damaged spindle.';
    finalQualificationPresentation = [partialExtractionWarning, partialExtractionWarning, distinctLimitation].join(separator);
    const result = await harness(false).complete();
    expect(result.result).toMatchObject({ state: 'answer_ready', answer: { sources: [{ url: scenario.pages[0].url }] } });
    const response = result.result.answer!.response;
    const [passage] = expectSelectedPassages(response, scenario.claims[0].support);
    expect(response).toBe(partialExtractionWarning + '\n\n' + passage);
    expect(response.split(partialExtractionWarning)).toHaveLength(2);
    // A limitation the model wrote is not acquired evidence and is not printed.
    expect(response).not.toContain(distinctLimitation);
    expect(sdk).toHaveBeenCalledTimes(3);
  });

  it('prints the acquired passages when the final draft reorders the procedure as numbered steps', async () => {
    scenario = scenarios[2];
    presentSteps = true;
    const result = await harness(false).complete();
    const reasoning = await sdk.mock.results[1].value as { output_text: string };
    const draftAnswer = JSON.parse(reasoning.output_text).final_answer;
    expect(draftAnswer.match(/obtain the required colonisation claim/gu)).toHaveLength(2);
    expect(result.result.state).toBe('answer_ready');
    // A selection carries no layout. The steps reach the player in the order
    // and wording of the acquired guide, each passage with its own citation.
    const passages = expectSelectedPassages(result.result.answer?.response, scenario.claims[0].support);
    expect(result.result.answer?.response).toBe(passages.join('\n\n'));
    expect(result.result.answer?.response).not.toMatch(/^\d\. /mu);
    expect(stages).toEqual(['intake', 'reasoning', 'final']);
  });

  it.each(['observed', 'structured'] as const)('delivers the original colonisation request with %s task metadata', async replay => {
    scenario = replay === 'structured' ? frontierStartingFixture : scenarios[2];
    replayColonisationTasks = replay;
    presentSteps = true;
    const result = await harness(false).complete();
    expect(result.result.state === 'answer_ready' ? undefined : { reason: result.result.reason,
      accepted: evaluations.flatMap(value => value.accepted).length, missing: result.result.missingCoverage,
      stages }).toBeUndefined();
    expect(result.result).toMatchObject({ state: 'answer_ready', coverageSatisfied: true,
      answer: { sources: [{ url: frontierGuideUrl }] } });
    expect(result.result.selectedEvidenceIds).toHaveLength(2);
    const answer = result.result.answer!.response;
    expect(answer).not.toContain(malformedColonisationCapabilityParagraph);
    expect(answer).not.toMatch(/I can help with Explain|but I can't Establish|Cite source \[1\] and distinguish/u);
    // Task metadata and headings written by the model have no channel: the
    // answer is the acquired passages, both requested parts, each cited.
    const passages = expectSelectedPassages(answer, scenario.claims[0].support);
    expect(passages).toHaveLength(2);
    expect(answer).toBe(passages.join('\n\n'));
    expect(answer).not.toMatch(/^#{2,3} /mu);
    if (replay === 'structured') {
      expect(answer).toContain('within 15 light-years');
      expect(answer).toContain('reserves the system for 24 hours.');
      expect(answer).not.toMatch(/construction commodities|exact fees of|\d+ credits/u);
      // A source limit the model wrote is not acquired evidence.
      expect(answer).not.toContain(colonisationSourceLimit);
    }
    expect(stages).toEqual(['intake', 'reasoning', 'final']);
    expect(sdk).toHaveBeenCalledTimes(3);
  });

  // Recorded live answers for this request. Their wording, layout and citation
  // placement once decided delivery. A model that would draft any of them now
  // returns the offered passages, and the acquired text is what the player reads.
  it.each([
    ['the reconnected installed replay', installedColonisationAnswer, 'none'],
    ['the isolated replay with a paragraph-level citation', isolatedColonisationAnswer, 'none'],
    ['the latest live replay', latestLiveColonisationAnswer, 'none'],
    ['the latest live replay with an adjacent procedure citation',
      latestLiveColonisationAnswer.replace('registration cost. This reserves', 'registration cost. [1] This reserves'), 'none'],
    ['the numbered live replay', numberedLiveColonisationAnswer, 'none'],
    ['the numbered live replay without its closing caveat',
      numberedLiveColonisationAnswer.slice(0, -"\n\nI can't verify live game state here.".length), 'live-verification'],
    ['the numbered live replay with a blocked live-state task', numberedLiveColonisationAnswer, 'live-verification']
  ] as const)('delivers the acquired passages for a model that drafted %s', async (_label, recorded, tasks) => {
    scenario = frontierStartingFixture;
    replayColonisationTasks = tasks;
    replayColonisationAnswer = recorded;
    const result = await harness(false).complete();
    expect(result.result.state === 'answer_ready' ? undefined : {
      reason: result.result.reason, accepted: evaluations.flatMap(value => value.accepted).length,
      missing: result.result.missingCoverage, stages
    }).toBeUndefined();
    expect(result.result).toMatchObject({
      state: 'answer_ready', coverageSatisfied: true, answer: { sources: [{ url: frontierGuideUrl }] }
    });
    expect(result.result.selectedEvidenceIds).toHaveLength(2);
    expect(finalEvidence.some(evidence => evidence.sourceIndex === 1 && evidence.url === frontierGuideUrl)).toBe(true);
    const answer = result.result.answer!.response;
    const passages = expectSelectedPassages(answer, [/within 15 light-years/u, /reserves the system for 24 hours/u]);
    expect(answer).toBe(passages.join('\n\n'));
    // The recorded drafts state facts and notices these acquired bytes do not
    // contain. None of that wording is delivered.
    expect(answer).not.toMatch(/System Architect|temporary construction hub|\*\*|Source:|supplied excerpts|live game state/u);
    expect(answer).not.toContain(partialExtractionWarning);
    expect(stages).toEqual(['intake', 'reasoning', 'final']);
    expect(sdk).toHaveBeenCalledTimes(3);
  });

  it('retains a material source prerequisite in the presented answer', async () => {
    scenario = { ...scenarios[4], claims: scenarios[4].claims.map(claim => ({
      ...claim, draft: claim.draft + ' Only do this while the village gate is open.',
      support: [...claim.support, /while the village gate is open/u]
    })) };
    sourceSuffix = '<p>' + rainwheelCondition + '</p>';
    const result = await harness(false).complete();
    expect(result.result.state).toBe('answer_ready');
    expect(result.result.answer?.response).toContain('while the village gate is open');
    expect(stages).toEqual(['intake', 'reasoning', 'final']);
  });

  it.each(['out_of_range', 'mismatched_url', 'unknown_url'] as const)(
    'prints the server citation for each selected passage whatever citation the draft carried (%s)', async citation => {
      scenario = scenarios[3];
      wrongCitation = citation;
      const result = await harness(false).complete();
      // The model selects passages and writes no citation. Each passage is
      // printed with the number of the source it was acquired from.
      expect(result.result).toMatchObject({ state: 'answer_ready', coverageSatisfied: true, reason: 'ACCEPTED_EVIDENCE' });
      const response = result.result.answer!.response;
      expect(response).toBe(expectSelectedPassages(response).join('\n\n'));
      for (const { passage, url, claim } of printedClaimSources(response, result.result.answer!.sources, scenario.claims)) {
        expect(passage).toBeDefined();
        expect(url).toBe(claim.url);
      }
      expect(response).not.toMatch(/\[99\]|not-selected\.example|\]\(/u);
      expect(stages).toEqual(['intake', 'reasoning', 'final']);
      expect(finalOutputs).toHaveLength(1);
      expect(sdk).toHaveBeenCalledTimes(3);
    }
  );

  it('cites a source whose URL contains parentheses by number and lists the URL intact', async () => {
    const url = 'https://heldout-guides.example/oot/Deku_Shield_(Item)';
    const original = scenarios[0];
    scenario = { ...original, pages: original.pages.map(page => ({ ...page, url })),
      claims: original.claims.map(claim => ({ ...claim, url })) };
    useNumberedLink = true;
    const result = await harness(false).complete();
    expect(result.result.state).toBe('answer_ready');
    // The server prints the number. The URL is delivered in the source list,
    // so no Markdown link has to be parsed back out of the answer.
    const response = result.result.answer!.response;
    expect(response).toBe(expectSelectedPassages(response, ['40 Rupees']).join('\n\n'));
    expect(response).not.toContain('](');
    expect(result.result.answer!.sources).toMatchObject([{ url }]);
    expect(stages).toEqual(['intake', 'reasoning', 'final']);
  });

  it('resolves a descriptive link of model prose to the source selected for its claim', async () => {
    scenario = completeClaimProvenanceScenario();
    const { resolveGamingGuideCitations } = await import('../src/services/gamingAnswerIntegrity.js');
    // Select by the independently authored gameplay facts, without filling
    // omissions or resolving links through the simulated model helper.
    selectEvidenceClaims = (catalog, parts) => ({
      claims: scenario.claims.map(claim => passageClaim(catalog.find(row =>
        claim.support.every(probe => probe.test(row.text)))!)),
      ...(parts.length ? { notStated: [] } : {})
    });
    const result = await harness(false).complete();
    expectOwnSourceCitations(result);
    const answer = result.result.answer!;
    const knowledge = evaluations.at(-1)!.knowledge;
    expect(answer.sources).toHaveLength(2);
    const associations = printedClaimSources(answer.response, answer.sources, scenario.claims);
    expect(associations).toHaveLength(2);
    for (const { claim, index } of associations) {
      const linked = claim.draft + ' [Chapter 2 guide](' + claim.url + ')';
      expect(resolveGamingGuideCitations(linked, knowledge)).toBe(linked + ' [' + index + ']');
      expect(knowledge.sources[index - 1].url).toBe(claim.url);
      const swapped = linked.replace(claim.url, scenario.claims.find(other => other.url !== claim.url)!.url);
      expect(resolveGamingGuideCitations(swapped, knowledge)).not.toBe(swapped + ' [' + index + ']');
    }
  });

  it('rejects a real selected passage ID paired with the other claim’s subject', async () => {
    scenario = completeClaimProvenanceScenario();
    selectEvidenceClaims = (catalog, parts) => {
      const [first, second] = scenario.claims.map(claim => passageClaim(catalog.find(row =>
        claim.support.every(probe => probe.test(row.text)))!));
      return { claims: [{ ...first, evidenceId: second.evidenceId }, second], ...(parts.length ? { notStated: [] } : {}) };
    };
    const { result } = await harness(false).complete();
    expect(result.reason).toBe('INVALID_GENERATED_ANSWER');
    expect(result.answer).toBeUndefined();
    expect(stages).toEqual(['intake', 'reasoning', 'final']);
  });

  it('cites each selected passage with its own source when the draft used descriptive links', async () => {
    scenario = completeClaimProvenanceScenario();
    finalCitationOverride = (_source, url) => ` [Chapter 2 guide](${url})`;
    const result = await harness(false).complete();
    expectOwnSourceCitations(result);
    expect(result.result.answer?.sources).toHaveLength(2);
  });

  it('delivers the acquired action limitations a draft dropped', async () => {
    scenario = scenarios[3];
    finalCitationOverride = (_source, url) => ` [Chapter 2 guide](${url})`;
    const result = await harness(false).complete();
    // The draft shortened both procedures. The printed passages are the
    // acquired text, so every limitation the guides state is delivered.
    expectOwnSourceCitations(result);
    expect(result.result.answer?.response).toContain('This Chapter 2 Rex DPS advice uses only the party equipment available at this checkpoint.');
    expect(result.result.answer?.response).toContain('Collect dropped healing potions when party health is low.');
  });

  it.each(['wrong source', 'unsupported label'])('never prints a descriptive link with %s from the draft', async error => {
    scenario = completeClaimProvenanceScenario();
    finalCitationOverride = (_source, url) => {
      if (error === 'wrong source') return ` [Chapter 2 guide](${scenario.claims.find(claim => claim.url !== url)!.url})`;
      return ` [Chapter 9 guide](${url})`;
    };
    const result = await harness(false).complete();
    expectOwnSourceCitations(result);
    expect(result.result.answer?.response).not.toContain('Chapter 9');
  });

  it('prints the requested citations when the draft omitted every one', async () => {
    scenario = scenarios[2];
    omitFinalCitations = true;
    const result = await harness(false).complete();
    // Citations are server output. A draft without them loses nothing.
    expect(result.result).toMatchObject({ state: 'answer_ready', coverageSatisfied: true, reason: 'ACCEPTED_EVIDENCE' });
    const response = result.result.answer!.response;
    const passages = expectSelectedPassages(response, scenario.claims[0].support);
    expect(response).toBe(passages.join('\n\n'));
    for (const passage of passages) expect(passage).toMatch(/ \[1\]$/u);
    expect(result.result.answer!.sources).toMatchObject([{ url: frontierGuideUrl }]);
    expect(stages).toEqual(['intake', 'reasoning', 'final']);
  });

  it.each([
    'How do I get started with system colonisation?',
    'Find me a guide, explain how to start system colonisation, give me steps, and cite your sources.'
  ])('delivers supported starting instructions for ordinary presentation wording: %s', async question => {
    scenario = { ...scenarios[2], question };
    const result = await harness(false).complete();
    expect(result.result).toMatchObject({ state: 'answer_ready', evidenceSelected: true, coverageSatisfied: true });
    // The steps are delivered in the acquired guide's own wording and order.
    expectSelectedPassages(result.result.answer?.response, scenario.claims[0].support);
    expect(stages).toEqual(['intake', 'reasoning', 'final']);
    expect(finalEvidence.length).toBeGreaterThan(0);
  });
});

it.each(['truncation', 'refusal', 'tool_output'] as const)(
  'withholds a supported and cited guide when the final provider response includes %s', async interruption => {
    writeScenario(scenarios[4]);
    finalInterruption = interruption;
    const result = await harness(false).complete();
    // Nothing of an interrupted reply is reviewed, and coverage is known only after a review.
    expect(result.result).toMatchObject({ coverageSatisfied: false, reason: 'GENERATION_UNAVAILABLE' });
    expect(result.result.answer).toBeUndefined();
    expect(finalOutputs).toHaveLength(1);
    expect(requests).toEqual(WRITER_REQUESTS);
  });

describe('GTA IV opening mission controls', () => {
  const opening = scenarios.find(fixture => fixture.id === 'gta-iv-opening')!;
  const page = opening.pages[0];
  const storyLead = "After Niko climbs off the ship in Liberty City, Roman has arrived at the docks to meet him. The city is divided into several boroughs, and this mission begins near the waterfront. To leave the docks, get into Roman's car and drive him to Hove Beach by following the yellow GPS route shown on the minimap. Keep following the route to Roman's apartment, then park in the destination marker to complete the ride.";
  const storyArticle = {
    url: 'https://www.gta4.tv/gta4/guides/the-cousins-bellic',
    title: 'GTA IV - The Cousins Bellic - Story Mission Guide',
    includeTitleHeading: false,
    body: '<header><div>GTA IV - Story Mission Guide</div><h1>The Cousins Bellic</h1></header>'
      + `<p>${storyLead}</p>`
  };

  function storyScenario(progressPoint: string, article = storyArticle): Scenario {
    return { ...opening, progressPoint, pages: [article], claims: [{ ...opening.claims[0],
      url: article.url,
      draft: "Get into Roman's car, then drive him to Hove Beach along the yellow GPS route and park in the destination marker.",
      answerProbe: /Get into Roman's car.*drive him to Hove Beach.*yellow GPS route.*park in the destination marker/iu,
      support: [/get into Roman's car/iu, /drive him to Hove Beach/iu, /yellow GPS route/iu, /park in the destination marker/iu] }] };
  }

  /** Answer the scoped story article in the writer's own words. */
  function writeStory(progressPoint: string, article = storyArticle) {
    scenario = storyScenario(progressPoint, article);
    writeReviewedAnswer([
      { says: "Get into Roman's car and follow the yellow GPS route to Hove Beach.", evidence: ["get into Roman's car and drive him to Hove Beach by following the yellow GPS route"] },
      { says: 'Stay on it until his apartment and park in the destination marker.', evidence: ["Keep following the route to Roman's apartment, then park in the destination marker"] }
    ], [{ text: opening.question, status: 'ANSWERED' }]);
  }

  async function submit(overrides: Record<string, unknown> = {}) {
    const app = harness(false);
    const started = await app.query(overrides);
    expect(started.result).toMatchObject({ revision: 0, nextAction: 'search' });
    return app.invoke('arcanos_gaming_submit_candidates', { contractVersion: 'gaming-hybrid-v2',
      workflowId: started.result.workflowId, expectedRevision: 0, idempotencyKey: 'gta-iv-opening-submit',
      discoveryType: 'gameplay_evidence', candidates: [{ url: scenario.pages[0].url }] }) as ReturnType<typeof app.query>;
  }

  const missionQuestion = 'How do I complete the opening mission “The Cousins Bellic” in Grand Theft Auto IV? Use live grounded research and cite the sources for the steps. Keep the walkthrough limited to this mission.';
  const interpretation = 'Complete the opening mission The Cousins Bellic';
  const terminalAction = 'To finish The Cousins Bellic, park in the destination marker.';
  const naturalRoute = "In The Cousins Bellic, get into Roman's car at the East Hook docks. "
    + "Drive him to Hove Beach along the yellow GPS route to Roman's apartment, then park in the destination marker. "
    + 'A cutscene starts inside the apartment.';
  const walkthrough = { ...storyScenario(''), question: missionQuestion, progressPoint: undefined,
    pages: [{ ...storyArticle, body: storyArticle.body.replace(storyLead,
      'The Cousins Bellic is the first mission in Grand Theft Auto IV. ' + naturalRoute) }] };
  const semanticV2 = { version: 'gaming-semantic-v2', evidenceNeed: 'required', interpretation,
    topic: 'The Cousins Bellic', evidenceRequirements: ['Mission objective', 'Required actions', 'Completion condition'] };
  const editionNotice = 'The cited guide reports edition: base-game. Your edition was not specified; advice is limited to that guide\'s reported scope. Compatibility with other editions was not independently verified.';
  function adjacentOpeningScenario(progressPoint: string): Scenario {
    const checkpoint = 'After watching the introduction where Niko and his fellow passengers step off the cargo ship at Liberty City, Roman has arrived to collect you.';
    const driving = "Once you're in his car, you'll need to drive him back to his apartment.";
    const route = 'Follow the yellow marker on the radar. This is your GPS indicator for the apartment. '
      + 'If you go off course it will automatically update.';
    const article = { ...storyArticle, body: '<header><div>GTA IV - Story Mission Guide</div><h1>The Cousins Bellic</h1></header>'
      + '<div class="walkthrough"><h2>Introduction</h2>' + checkpoint + ' ' + driving + '<br>'
      + '<h2>To The Apartment</h2>' + route
      + '<h2>Later in the mission</h2><p>Keep the LATER_MISSION_SENTINEL out of the player excerpt.</p></div>' };
    return { ...storyScenario(progressPoint, article), question: opening.question + ' Guide: ' + article.url,
      claims: [{ url: article.url, draft: 'Drive Roman to his apartment by following the yellow GPS marker.',
        answerProbe: /Drive Roman to his apartment.*yellow GPS marker/iu,
        support: [/step off the cargo ship/iu, /drive him back to his apartment/iu, /yellow marker on the radar/iu] }] };
  }

  const openingProgress = 'Just got off the boat at the beginning.';
  /** The question proper, then the address of the player's own guide. */
  const adjacentRequest = (question = opening.question, status: AuthoredRequestPart['status'] = 'ANSWERED'): AuthoredRequestPart[] =>
    [{ text: question, status }, { text: 'Guide: ' + storyArticle.url, status: 'CONTEXT' }];

  /** The mission question asks for one thing. Its other two sentences say how to answer. */
  const missionRequest: AuthoredRequestPart[] = missionQuestion.split(/(?<=\?) |(?<=\.) /u)
    .map((text, index) => ({ text, status: index ? 'CONTEXT' : 'ANSWERED' }));
  const route: WrittenStatement[] = [
    { says: "Get into Roman's car at the East Hook docks.", evidence: ["get into Roman's car at the East Hook docks"] },
    { says: 'Follow the yellow GPS route to Hove Beach and park at his apartment in the destination marker.',
      evidence: ["Drive him to Hove Beach along the yellow GPS route to Roman's apartment, then park in the destination marker"] }
  ];
  const requiredEvidence = { version: 'gaming-semantic-v1', evidenceNeed: 'required' };

  // The frontend's reading of the question, or none, steers no fact of the answer.
  it.each([
    ['unassisted', missionQuestion, undefined],
    ['semantic v1', missionQuestion, { ...requiredEvidence, interpretation }],
    ['semantic v2', missionQuestion, { ...semanticV2, interpretation: 'The player might mean a different destination. Try Star Junction.' }],
    ['a quoted title', '“The Cousins Bellic” — how do I finish it?', semanticV2],
    ['a plea for help', 'I’m stuck on the mission “The Cousins Bellic”. Help!', semanticV2]
  ])('delivers the acquired route in the writer’s own words (%s)', async (_label, question, semanticAssistance) => {
    scenario = { ...walkthrough, question };
    writeReviewedAnswer(route, question === missionQuestion ? missionRequest : [{ text: question, status: 'ANSWERED' }]);
    const { result } = await submit({ semanticAssistance });
    expectReviewedAnswer(result);
    expect(result.answer!.sources).toMatchObject([{ url: storyArticle.url }]);
    expect(finalEvidence.some(chunk => chunk.sourceIndex === 1 && chunk.text.includes(naturalRoute))).toBe(true);
    expect(messageText(sdk.mock.calls[requests.indexOf('final')][0])).toContain(question);
    expect(JSON.stringify(result)).not.toContain('Star Junction');
  });

  it('delivers the reviewed route between the server’s edition, partial-extraction and capability notices', async () => {
    replayColonisationTasks = 'live-verification';
    scenario = { ...walkthrough, pages: walkthrough.pages.map(page => ({ ...page,
      body: page.body.replace('A cutscene starts inside the apartment.', 'The mission ends.') + '<p>Edition: base game.</p>' })) };
    extractPartially();
    writeReviewedAnswer(route, missionRequest);
    const { result } = await submit({ semanticAssistance: semanticV2 });
    expectReviewedAnswer(result);
    expect(result.answer!.response).toBe([editionNotice, partialExtractionWarning, ...route.map(({ says }) => says + ' [1]'),
      "I can't verify live game state here."].join('\n\n'));
  });

  const destination = 'The destination is Hove Beach.';
  it.each<[string, Omit<AuthoredStatement, 'says'>]>([
    ['Park in the destination marker to finish the mission.', { evidence: [terminalAction] }],
    ['To complete The Cousins Bellic, park in the destination marker.', { evidence: [terminalAction] }],
    ['For The Cousins Bellic, park in the destination marker.', { evidence: [terminalAction] }],
    ['The mission takes you to Hove Beach.', { evidence: [destination] }],
    ['For Another Fare, park in the destination marker.', { verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SUBJECT', evidence: [terminalAction] }],
    ['It is wrong to park in the destination marker.', { verdict: 'CONTRADICTED', reason: 'NEGATION', evidence: [terminalAction] }],
    ['To complete the mission Another Fare, park in the destination marker.', { verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SUBJECT', evidence: [terminalAction] }],
    ['Do anything except park in the destination marker.', { verdict: 'CONTRADICTED', reason: 'NEGATION', evidence: [terminalAction] }],
    ['To complete The Cousins Bellic, abandon the car in the river.', { verdict: 'UNSUPPORTED', reason: 'NOT_STATED' }],
    ['The destination is Star Junction.', { verdict: 'CONTRADICTED', reason: 'DIFFERENT_SUBJECT', evidence: [destination] }]
  ])('reviews what the writer says about the terminal action and the destination: %s', async (says, reading) => {
    scenario = { ...storyScenario(''), question: missionQuestion, progressPoint: undefined, pages: [{
      ...storyArticle, body: storyArticle.body.replace('</p>', ' ' + terminalAction + ' ' + destination + '</p>')
    }] };
    writeReviewedAnswer([{ says: "Drive Roman to his apartment along the yellow GPS route.", evidence: ['following the yellow GPS route', "Keep following the route to Roman's apartment"] },
      { says, ...reading }], missionRequest);
    const { result } = await submit({ semanticAssistance: requiredEvidence });
    if (!reading.verdict) return expectReviewedAnswer(result);
    expectRefusedByReview({ DIFFERENT_SUBJECT: 'OTHER_THING', NEGATION: 'REVERSED', NOT_STATED: 'NOT_STATED' }[reading.reason as string]!);
    expectDeliveredInPart(result, ['Drive Roman to his apartment along the yellow GPS route.'], [says]);
  });

  it.each(['Just got off the boat.', openingProgress])('delivers the next step from the adjoining route section at progress %s', async progressPoint => {
    scenario = adjacentOpeningScenario(progressPoint);
    writeReviewedAnswer([
      { says: 'Get into the car and drive Roman back to his apartment.', evidence: ["Once you're in his car, you'll need to drive him back to his apartment"] },
      { says: 'The yellow marker on the radar is your GPS indicator for the way.', evidence: ['Follow the yellow marker on the radar', 'This is your GPS indicator for the apartment'] }
    ], adjacentRequest());
    const { result } = await submit();
    expect(acquired).toEqual([storyArticle.url]);
    expectReviewedAnswer(result);
    expect(result.answer!.response).toMatch(/^This answer uses your supplied guide\. /u);
    expect(result.selectedEvidenceIds).toHaveLength(1);
    // The article is read whole. What the question does not ask for stays out of the answer.
    expect(result.answer!.response).not.toContain('LATER_MISSION_SENTINEL');
  });

  describe('closed passages and routes in the rollback mode', () => {
    useLegacyMode();

    // No draft wording decides this delivery. Whatever the model would have
    // written about the terminal action, the player reads the acquired passage
    // and never the draft's own statement.
    it.each([
      'Park in the destination marker to finish the mission. [1]',
      'To complete The Cousins Bellic, park in the destination marker. [1]',
      'For The Cousins Bellic, park in the destination marker. [1]',
      'For Another Fare, park in the destination marker. [1]',
      'It is wrong to park in the destination marker. [1]',
      'To complete the mission Another Fare, park in the destination marker. [1]',
      'Do anything except park in the destination marker. [1]'
    ])('prints the acquired terminal action whatever the draft said about it: %s', async finalAnswer => {
      scenario = { ...storyScenario(''), question: missionQuestion, progressPoint: undefined, finalAnswer, pages: [{
        ...storyArticle, body: storyArticle.body.replace('</p>', ' ' + terminalAction + '</p>')
      }] };
      const { result } = await submit({ semanticAssistance: { version: 'gaming-semantic-v1', evidenceNeed: 'required' } });
      expect(stages).toEqual(['intake', 'reasoning', 'final']);
      expect(result).toMatchObject({ state: 'answer_ready', reason: 'ACCEPTED_EVIDENCE', answer: { sources: [{ url: storyArticle.url }] } });
      const response = result.answer!.response;
      expect(response).toBe(expectSelectedPassages(response, [terminalAction]).join('\n\n'));
      expect(response).not.toMatch(/Another Fare|It is wrong|Do anything except/u);
    });
    it.each([
      ['', true],
      ['To complete The Cousins Bellic, abandon the car in the river.', false]
    ] as const)('checks a selection that carries its own procedure text through the signed workflow: "%s"', async (text, supported) => {
      scenario = { ...storyScenario(''), question: missionQuestion, progressPoint: undefined, pages: [{
        ...storyArticle, body: storyArticle.body.replace('</p>', ' ' + terminalAction + '</p>')
      }] };
      selectEvidenceClaims = catalog => ({ claims: [{ ...passageClaim(catalog[0]), value: text }] });
      const { result } = await submit({ semanticAssistance: { version: 'gaming-semantic-v1', evidenceNeed: 'required' } });
      expect(stages).toEqual(['intake', 'reasoning', 'final']);
      expect(finalOutputs).toHaveLength(1);
      if (supported) {
        const response = result.answer!.response;
        expect(response).toBe(expectSelectedPassages(response, [terminalAction]).join('\n\n'));
        expect(result.answer).toMatchObject({ sources: [{ url: storyArticle.url }] });
      } else {
        // The only claim tried to carry a statement, so nothing is left to print.
        expect(result.answer).toBeUndefined();
        expect(result).toMatchObject({ reason: 'INVALID_GENERATED_ANSWER', nextAction: 'stop' });
        expect(JSON.stringify(result)).not.toContain('abandon the car');
      }
    });
    it.each(['Hove Beach', 'Star Junction'])('prints the acquired destination whatever the draft explained (%s)', async destination => {
      const finalAnswer = 'Park in the destination marker. [1]\nThe destination is ' + destination + '. [1]';
      scenario = { ...storyScenario(''), question: missionQuestion, progressPoint: undefined, finalAnswer, pages: [{
        ...storyArticle, body: storyArticle.body.replace('</p>',
          ' ' + terminalAction + ' The destination is Hove Beach.</p>')
      }] };
      const { result } = await submit({ semanticAssistance: { version: 'gaming-semantic-v1', evidenceNeed: 'required' } });
      expect(stages).toEqual(['intake', 'reasoning', 'final']);
      expect(result).toMatchObject({ state: 'answer_ready', reason: 'ACCEPTED_EVIDENCE' });
      const response = result.answer!.response;
      expect(response).toBe(expectSelectedPassages(response, [terminalAction, 'The destination is Hove Beach.']).join('\n\n'));
      expect(response).not.toContain('Star Junction');
    });
    it.each([
      { version: 'gaming-semantic-v1', evidenceNeed: 'required' },
      { version: 'gaming-semantic-v1', evidenceNeed: 'required', interpretation },
      { version: 'gaming-semantic-v2', interpretation, topic: 'The Cousins Bellic',
        evidenceRequirements: ['Mission objective', 'Required gameplay actions', 'Mission completion condition'] }
    ])('separates the production mission from research instructions ($version, $interpretation)', async semanticAssistance => {
      scenario = { ...storyScenario(''), question: missionQuestion, progressPoint: undefined, pages: [{
        ...storyArticle, body: storyArticle.body.replace('</p>', ' To finish The Cousins Bellic, drive Roman to Hove Beach along the yellow GPS route and park in the destination marker.</p>')
      }] };
      const { result } = await submit({ semanticAssistance });
      const evaluation = evaluations.at(-1)!;
      expect({ accepted: evaluation.accepted.length, selected: evaluation.knowledge.evidence?.length,
        missing: result.missingCoverage, state: result.state, reason: result.reason })
        .toMatchObject({ accepted: 1, selected: 1, missing: [], state: 'answer_ready' });
      expect(result).toMatchObject({ coverageSatisfied: true, evidenceSelected: true, nextAction: 'answer',
        answer: { provenance: 'arcanos-trinity', sources: [{ url: storyArticle.url }] } });
      if (semanticAssistance.version === 'gaming-semantic-v2') {
        expect(result.answer!.response).toContain('Drive Roman to Hove Beach along the yellow GPS route and park in the destination marker. [1]');
      } else expect(result.answer!.response).toMatch(scenario.claims[0].answerProbe);
      expect(result.answer!.response).toContain('[1]');
      expect(write).not.toHaveBeenCalled();
    });

    const selectedRoute = "### The Cousins Bellic\n1. Get into Roman's car at the East Hook docks. [1]\n"
      + "2. Drive him to Hove Beach along the yellow GPS route to Roman's apartment, then park in the destination marker. [1]";
    it('keeps a natural route under an acquired heading without repeating the mission name', async () => {
      scenario = { ...walkthrough, pages: [{ ...storyArticle, body: '<p>In the game Grand Theft Auto IV, use the minimap to navigate Liberty City.</p>'
        + '<h2>The Cousins Bellic</h2><p>' + naturalRoute.replace('In The Cousins Bellic, get', 'Get') + '</p>' }] };
      const { result } = await submit({ semanticAssistance: { version: 'gaming-semantic-v2', evidenceNeed: 'required' } });
      expect(result).toMatchObject({ state: 'answer_ready', coverageSatisfied: true, evidenceSelected: true,
        answer: { response: selectedRoute } });
    });
    it.each(['“The Cousins Bellic” — how do I finish it?', 'I’m stuck on the mission “The Cousins Bellic”. Help!'])(
      'uses a player-owned title from the v2 proposal while preserving the raw question "%s"', async question => {
        scenario = { ...walkthrough, question };
        const { result } = await submit({ semanticAssistance: { ...semanticV2, interpretation: 'The route may go elsewhere.' } });
        expect(result.answer?.response).toBe(selectedRoute);
        expect(stages).toEqual(['intake', 'reasoning', 'final']);
        expect(messageText(sdk.mock.calls[2][0])).toContain(question);
        expect(sdk.mock.calls[2][0].text.format.name).toBe('gaming_gameplay_selection_v1');
      });
    it('keeps a verified route intact when the reasoning stage cannot check current live state', async () => {
      scenario = walkthrough;
      replayColonisationTasks = 'live-verification';
      const { result } = await submit({ semanticAssistance: semanticV2 });
      expect(stages).toEqual(['intake', 'reasoning', 'final']);
      expect(result.answer?.response).toBe(selectedRoute + "\n\nI can't verify live game state here.");
    });

    it('does not use a capability notice to rescue an abstention', async () => {
      scenario = walkthrough;
      replayColonisationTasks = 'live-verification';
      selectGameplayFacts = () => JSON.stringify({ claims: [] });
      const { result } = await submit({ semanticAssistance: semanticV2 });
      expect(result.answer).toBeUndefined();
      expect(result.nextAction).toBe('stop');
      expect(stages).toEqual(['intake', 'reasoning', 'final']);
    });

    it('delivers a complete selected route with the server edition and partial-extraction notices intact', async () => {
      replayColonisationTasks = 'live-verification';
      scenario = { ...walkthrough, pages: walkthrough.pages.map(page => ({ ...page,
        body: page.body.replace('A cutscene starts inside the apartment.', 'The mission ends.') + '<p>Edition: base game.</p>' })) };
      sourceTextLimit = 900;
      sourceSuffix = '<p>' + 'The station scenery includes nearby landmarks. '.repeat(25) + '</p>';
      const { result } = await submit({ semanticAssistance: semanticV2 });
      expect({ state: result.state, reason: result.reason, stages }).toMatchObject({
        state: 'answer_ready', reason: 'ACCEPTED_EVIDENCE', stages: ['intake', 'reasoning', 'final']
      });
      expect(result.answer?.response).toBe([editionNotice, partialExtractionWarning, selectedRoute,
        "I can't verify live game state here."].join('\n\n'));
    });
    it.each([
      ['unassisted', undefined],
      ['semantic v1', { version: 'gaming-semantic-v1', evidenceNeed: 'required', interpretation }],
      ['semantic v2', semanticV2]
    ] as const)('delivers the acquired route without explicit completion wording (%s)', async (_label, semanticAssistance) => {
      scenario = walkthrough;
      const { result } = await submit({ semanticAssistance });
      expect(result).toMatchObject({ state: 'answer_ready', nextAction: 'answer', evidenceSelected: true,
        coverageSatisfied: true, missingCoverage: [], answer: { provenance: 'arcanos-trinity', sources: [{ url: storyArticle.url }] } });
      // Both contracts print server-owned text: selected route facts for the
      // v2 proposal, selected acquired passages otherwise.
      if (semanticAssistance === semanticV2) expect(result.answer!.response).toBe(selectedRoute);
      else expect(result.answer!.response).toBe(expectSelectedPassages(result.answer!.response, scenario.claims[0].support).join('\n\n'));
      const intakeFormat = sdk.mock.calls[0][0].text?.format;
      if (semanticAssistance === semanticV2) expect(intakeFormat).toMatchObject({ name: 'gaming_intake_card_v1', strict: true });
      else expect(intakeFormat?.name).toBeUndefined();
      expect(finalEvidence.some(chunk => chunk.sourceIndex === 1 && chunk.url === storyArticle.url
        && chunk.text.includes(naturalRoute))).toBe(true);
      expect(stages).toEqual(['intake', 'reasoning', 'final']);
    });

    it.each(['out_of_range', 'unknown_url'] as const)('withholds the walkthrough with %s citation', async citation => {
      scenario = walkthrough;
      wrongCitation = citation;
      const { result } = await submit({ semanticAssistance: semanticV2 });
      // The provider answered and the server rejected its selection: a rejected answer, not an outage.
      expect(result).toMatchObject({ coverageSatisfied: true, evidenceSelected: true, reason: 'INVALID_GENERATED_ANSWER' });
      expect(result.answer).toBeUndefined();
      expect(stages).toEqual(['intake', 'reasoning', 'final']);
    });

    it.each(['Follow the GPS route.', 'Proceed via the GPS route.', 'Drive by following the GPS route.',
      'Using the GPS directions, head there.', 'Proceed along the GPS route.', 'Let the satnav guide you.'])(
      'carries the draft "%s" to independent final selection and returns the source route', async wording => {
        scenario = { ...walkthrough, claims: [{ ...walkthrough.claims[0], draft: 'Drive to Hove Beach. ' + wording }] };
        const { result } = await submit({ semanticAssistance: { ...semanticV2,
          interpretation: 'The player might mean a different destination. Try Star Junction.' } });
        expect(stages).toEqual(['intake', 'reasoning', 'final']);
        const reasoning = messageText(sdk.mock.calls[1][0]);
        expect(reasoning).toContain('associate each objective');
        expect(reasoning).toContain('Star Junction');
        const final = messageText(sdk.mock.calls[2][0]);
        expect(final).toContain(wording);
        expect(final).toContain(missionQuestion);
        expect(result.answer?.response).toBe(selectedRoute);
        expect(JSON.stringify(result)).not.toMatch(/fact_[0-9a-f]{24}|Star Junction|gaming_gameplay_selection/u);
      });

    it.each([
      ['extra prose', (id: string) => JSON.stringify({ claims: [id], answer: 'Drive to Star Junction. [1]' })],
      ['invented ID', () => '{"claims":["fact_invented"]}'],
      ['duplicate', (id: string) => JSON.stringify({ claims: [id, id] })],
      ['abstention', () => '{"claims":[]}'],
      ['unstructured answer', () => 'Skip the journey. [1]']
    ] as const)('withholds %s without a retry or a prose fallback', async (_label, carrier) => {
      scenario = walkthrough;
      selectGameplayFacts = ids => carrier(ids[0]);
      const { result } = await submit({ semanticAssistance: semanticV2 });
      expect(stages).toEqual(['intake', 'reasoning', 'final']);
      expect(result.answer).toBeUndefined();
      expect(result.nextAction).toBe('stop');
      expect(JSON.stringify(result)).not.toContain('fact_');
    });

    it.each([
      { label: 'short checkpoint and compact reference', progressPoint: 'Just got off the boat.', citation: (source: number) => ` [${source}]` },
      { label: 'full checkpoint and compact reference', progressPoint: openingProgress, citation: (source: number) => ` [${source}]` },
      { label: 'full checkpoint and source label', progressPoint: openingProgress, citation: (source: number) => ` [Source ${source}]` },
      { label: 'full checkpoint and descriptive link', progressPoint: openingProgress, citation: (_source: number, url: string) => ` [Opening walkthrough](${url})` },
      { label: 'full checkpoint and bare source URL', progressPoint: openingProgress, citation: (_source: number, url: string) => ` ${url}` }
    ])('delivers the next step from the adjoining route section with a server citation when the draft used $label', async ({ progressPoint, citation }) => {
      scenario = adjacentOpeningScenario(progressPoint);
      finalCitationOverride = citation;
      const result = await submit();
      const claim = scenario.claims[0];
      expect(acquired).toEqual([claim.url]);
      expect(result.result).toMatchObject({ state: 'answer_ready', nextAction: 'answer', evidenceSelected: true, coverageSatisfied: true,
        answer: { provenance: 'arcanos-trinity', sources: [{ url: claim.url }] } });
      expect(result.result.selectedEvidenceIds).toHaveLength(1);
      const answer = result.result.answer!;
      // The citation style of the draft has no channel. After the server's
      // supplied-guide notice, the acquired passage is printed once with the
      // number of its source.
      const [notice, ...printed] = answer.response.split('\n\n');
      expect(notice).toMatch(/^This answer uses your supplied guide\. /u);
      expect(printed).toEqual(expectSelectedPassages(answer.response, claim.support));
      const [{ passage, index: sourceIndex }] = printedClaimSources(answer.response, answer.sources, [claim]);
      expect(extractLivePreviewNumericCitations(passage ?? '')).toEqual([sourceIndex]);
      expect(answer.response).not.toMatch(/\[Source \d+\]|Opening walkthrough|https?:/u);
      expect(answer.sources[sourceIndex - 1]?.url).toBe(claim.url);
      expect(finalEvidence.some(chunk => chunk.sourceIndex === sourceIndex && chunk.url === claim.url
        && claim.support.every(probe => probe.test(chunk.text)))).toBe(true);
      expect(finalEvidence.map(chunk => chunk.text).join(' ')).not.toContain('LATER_MISSION_SENTINEL');
      expect(stages).toEqual(['intake', 'reasoning', 'final']);
      expect(sdk).toHaveBeenCalledTimes(3);
    });

    it.each([
      { label: 'missing', citation: () => '' },
      { label: 'an inline quotation', citation: () => ' “Reference [1]”' },
      { label: 'a block quotation', citation: () => '\n\n> Reference [1]' },
      { label: 'a continued block quotation', citation: () => '\n\n> Reference\n[1]' },
      { label: 'a quoted literal URL', citation: (_source: number, url: string) => ` “ ${url} ”` },
      { label: 'an escaped marker', citation: () => ' \\[1]' },
      { label: 'an image link', citation: (_source: number, url: string) => ` ![Map](${url})` },
      { label: 'an HTML attribute', citation: (_source: number, url: string) => ` <a href=${url}>` },
      { label: 'too many references', citation: () => ' [1]'.repeat(129) },
      { label: 'a URL label for a different document', citation: (_source: number, url: string) =>
        ` [https://www.gta4.tv/gta4/guides/other-mission](${url})` }
    ])('prints the server citation for the opening passage when the draft had $label as its only citation', async ({ citation }) => {
      scenario = adjacentOpeningScenario(openingProgress);
      finalCitationOverride = citation;
      const result = await submit();
      // A draft citation the server could not have used no longer costs the
      // player the answer: the selected passage carries the server's own number.
      expect(result.result).toMatchObject({ state: 'answer_ready', coverageSatisfied: true, evidenceSelected: true, reason: 'ACCEPTED_EVIDENCE' });
      const claim = scenario.claims[0];
      const answer = result.result.answer!;
      const [notice, ...printed] = answer.response.split('\n\n');
      expect(notice).toMatch(/^This answer uses your supplied guide\. /u);
      expect(printed).toEqual(expectSelectedPassages(answer.response, claim.support));
      expect(extractLivePreviewNumericCitations(answer.response)).toEqual([1]);
      expect(answer.sources).toMatchObject([{ url: claim.url }]);
      expect(answer.response).not.toMatch(/Reference|!\[Map\]|<a href|other-mission|\\\[1\]|https?:/u);
      expect(finalOutputs).toHaveLength(1);
      expect(stages).toEqual(['intake', 'reasoning', 'final']);
      expect(sdk).toHaveBeenCalledTimes(3);
    });
  });

  it('retains prose alongside complete and ambiguous records, ignoring related-game navigation', async () => {
    writeScenario(opening);
    sourceSuffix = '<nav><a href="/gta-v">Grand Theft Auto V walkthrough</a><a href="/red-dead">Red Dead Redemption</a></nav>'
      + '<table><tr><th>Mechanic</th><th>Value</th></tr><tr><td>Parking marker</td><td>Marks the destination.</td></tr></table>'
      + '<table><tr><th>Value</th><th>Value</th></tr><tr><td>AMBIGUOUS_SENTINEL</td><td>Unknown</td></tr></table>';
    const result = await submit();
    expectReviewedAnswer(result.result);
    expect(documents[0].structureDiagnostics).toMatchObject({ completeUnits: 1, ambiguousUnits: 1 });
    const evidence = finalEvidence.map(chunk => chunk.text).join(' ');
    expect(evidence).toMatch(/drive Roman to Hove Beach/iu);
    // The ambiguous row is read whole, as it stands on the page, and never as a record of its own.
    expect(evidence.split('\n')).toContain('Value: AMBIGUOUS_SENTINEL; Value: Unknown');
    expect(evidence).not.toMatch(/Grand Theft Auto V|Red Dead Redemption/iu);
  });

  it.each(['Just arrived by boat.', 'Just got off the boat at the docks.'])
  ('acquires the directly scoped GTA IV mission article at progress %s and reports downstream coverage', async progressPoint => {
    writeStory(progressPoint);
    sourceSuffix = '<aside><h2>Grand Theft Auto V - related walkthrough</h2>'
      + '<p>Another article mentions a different installment.</p></aside>';
    const result = await submit();
    const evaluation = evaluations.at(-1)!;
    const accepted = evaluation.accepted;
    fixtureMeasurements.push({ scenario: `gta4-tv-${progressPoint}`, acceptedSources: accepted.length,
      identity: accepted[0]?.sourceAssessment.gates.identity ?? evaluation.decisions[0]?.reasonCodes,
      state: result.result.state, reason: result.result.reason, coverageSatisfied: result.result.coverageSatisfied,
      missingCoverage: result.result.missingCoverage, selectedPassages: result.result.selectedEvidenceIds?.length ?? 0,
      attemptedUrl: acquired.at(-1), syntheticSdkCalls: sdk.mock.calls.length });
    expect(documents.at(-1)?.metadata.articleScope).toEqual({ label: 'GTA IV - Story Mission Guide',
      heading: 'The Cousins Bellic', lead: storyLead });
    expect(accepted).toHaveLength(1);
    expect(accepted[0].sourceAssessment.gates.identity).toBe('verified');
    expect(accepted[0].sourceAssessment.gates.security).toBe('verified');
    expect(accepted[0].sourceAssessment.gates.claimSupport).toBe('verified');
    expect(result.result).toMatchObject({ state: 'answer_ready', nextAction: 'answer', evidenceSelected: true,
      coverageSatisfied: true, answer: { provenance: 'arcanos-trinity', sources: [{ url: storyArticle.url }] } });
    expect(result.result.missingCoverage).toEqual([]);
    expect(result.result.selectedEvidenceIds?.length).toBeGreaterThan(0);
    expectReviewedAnswer(result.result);
    expect(finalEvidence.some(chunk => chunk.sourceIndex === 1 && chunk.url === storyArticle.url && chunk.text.includes(storyLead))).toBe(true);
  });

  /** The page names the game and no rule confirms that it is about it. The page is read, nothing is taken as proven, and it answers nothing. */
  async function expectLeftToReading(evidence = "get into Roman's car") {
    writeReviewedAnswer([{ says: evidence, evidence: [evidence] }], [{ text: opening.question, status: 'NOT_ANSWERED' }]);
    const { result } = await submit();
    const { accepted: [source], decisions: [decision] } = evaluations.at(-1)!;
    expect(decision).toMatchObject({ decision: 'accepted_transient', reasonCodes: ['GAME_IDENTITY_PENDING'] });
    expect([source.sourceAssessment.gates.identity, source.sourcePolicy.durableAllowed]).toEqual(['unknown', false]);
    expectUnansweredHandoff(result, ['what should i do next']);
    return readOfferedSemanticReading(auditData(SEMANTIC_READING_FORMAT)).sources[0].about.map(([, line]) => line);
  }

  it('leaves the identity to the reading when the registered actor is a bystander to the checkpoint', async () => {
    const bystanderLead = storyLead.replace('After Niko climbs off the ship in Liberty City, Roman has arrived at the docks to meet him.',
      'A sailor beside Niko climbs off the boat in Liberty City while Roman waits.');
    scenario = storyScenario(openingProgress, { ...storyArticle, body: storyArticle.body.replace(storyLead, bystanderLead) });
    expect(await expectLeftToReading()).toContain('GTA IV - Story Mission Guide');
    expect(documents.at(-1)?.metadata.articleScope?.lead).toBe(bystanderLead);
  });

  it.each([
    'Do not follow this marker; the route is obsolete.',
    'Do not follow it.',
    'It is obsolete.',
    'Only follow this marker if the other route is blocked.'
  ])('shows the route with the later guidance that qualifies it: %s', async qualification => {
    scenario = adjacentOpeningScenario(openingProgress);
    writeReviewedAnswer([{ says: 'Get into the car and drive Roman back to his apartment.', evidence: ["Once you're in his car, you'll need to drive him back to his apartment"] }], adjacentRequest());
    const [article] = scenario.pages;
    article.body = article.body.replace('This is your GPS indicator for the apartment.',
      'This is your GPS indicator for the apartment. ' + qualification);
    const { result } = await submit();
    const scope = documents.at(-1)?.metadata.articleScope;
    expect(scope?.lead).toContain('drive him back to his apartment.');
    expect(scope).not.toHaveProperty('continuation');
    // The writer and both readers are shown the route and what takes it back. This answer leaves it out.
    expectReviewedAnswer(result);
    for (const { passages } of [readOfferedSemanticReading(auditData(SEMANTIC_READING_FORMAT)), readOfferedSemanticReview(auditData(SEMANTIC_JUDGE_FORMAT))])
      for (const line of ['Follow the yellow marker on the radar.', qualification]) expect(JSON.stringify(passages)).toContain(line);
    expect(finalEvidence.map(chunk => chunk.text).join(' ')).toContain(qualification);
    expect(result.answer!.response).not.toContain('yellow marker');
  });

  it('withholds the route that later guidance takes back when the answer leaves that out', async () => {
    const obsolete = 'Do not follow this marker; the route is obsolete.';
    scenario = adjacentOpeningScenario(openingProgress);
    writeReviewedAnswer([{ says: 'Follow the yellow marker on your radar.', evidence: ['Follow the yellow marker on the radar'], conditions: [obsolete], conditionsPreserved: false,
      shownBy: [obsolete] }], adjacentRequest());
    const [article] = scenario.pages;
    article.body = article.body.replace('This is your GPS indicator for the apartment.', 'This is your GPS indicator for the apartment. ' + obsolete);
    const { result } = await submit();
    expect(result.answer).toBeUndefined();
    expectRefusedByReview('CONDITION_MISSING');
  });

  it('withholds the opening answer when the supplied guide cannot establish an additional requested gameplay fact', async () => {
    scenario = adjacentOpeningScenario(openingProgress);
    const url = scenario.pages[0].url;
    scenario = { ...scenario, question: 'What should I do next, and where can I find the harbour key? Guide: ' + url };
    writeReviewedAnswer([{ says: 'Drive Roman back to his apartment.', evidence: ["you'll need to drive him back to his apartment"] }],
      [...adjacentRequest('What should I do next,').slice(0, 1), ...adjacentRequest('and where can I find the harbour key?', 'NOT_ANSWERED')]);
    const result = await submit();
    expect(acquired).toEqual([url]);
    expect(evaluations.at(-1)?.accepted[0]?.sourceAssessment.gates.identity).toBe('verified');
    // The guide states the next step and never mentions a key. The evidence is read once and no writer is asked.
    // The parts of a question that holds an address are named neutrally.
    expectUnansweredHandoff(result.result, ['requested topic 1']);
  });

  it('shows a later GTA V walkthrough under its heading and keeps its actions out of the answer', async () => {
    const mixedArticle = { ...storyArticle, body: storyArticle.body
      + '<h2>GTA V Walkthrough</h2><p>Drive Franklin to the Vinewood sign along the orange route. OTHER_GAME_ACTION_SENTINEL</p>' };
    writeStory('Just arrived by boat.', mixedArticle);
    const result = await submit();
    const accepted = evaluations.at(-1)!.accepted;
    const evidence = finalEvidence.map(chunk => chunk.text).join('\n');
    expect(documents.at(-1)?.metadata.articleScope).toMatchObject({ label: 'GTA IV - Story Mission Guide',
      heading: 'The Cousins Bellic', lead: storyLead });
    expect(accepted).toHaveLength(1);
    expect(accepted[0].sourceAssessment.gates.identity).toBe('verified');
    expectReviewedAnswer(result.result);
    expect(result.result.answer!.sources).toMatchObject([{ url: storyArticle.url }]);
    // The heading says whose actions stand under it. The reading decides by it, and no action of the other game answers the question.
    for (const text of [storyLead, 'GTA V Walkthrough']) expect(evidence).toContain(text);
    expect(result.result.answer?.response).not.toMatch(/Grand Theft Auto V|Franklin|Vinewood|OTHER_GAME_ACTION_SENTINEL/iu);
    writeReviewedAnswer([{ says: 'Drive Franklin to the Vinewood sign.', evidence: ['Drive Franklin to the Vinewood sign'], verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SUBJECT' }],
      [{ text: opening.question, status: 'ANSWERED' }]);
    expect((await submit()).result.answer).toBeUndefined();
  });

  it('withholds next steps when the only acquired walkthrough documents the drive but omits the boat checkpoint', async () => {
    scenario = { ...opening, progressPoint: 'Just arrived by boat.', pages: [{ ...opening.pages[0],
      body: '<h2>The Cousins Bellic</h2><p>In the game Grand Theft Auto IV, Roman asks Niko to drive him to Hove Beach. '
        + 'Follow the yellow GPS route to Roman’s apartment, then park in the destination marker.</p>' }] };
    // The page describes a drive and never says that it follows the arrival by boat, which is where the player stands.
    writeReviewedAnswer([{ says: 'Drive Roman to Hove Beach.', evidence: ['Roman asks Niko to drive him to Hove Beach'] }], [{ text: opening.question, status: 'NOT_ANSWERED' }]);
    const result = await submit();
    expect(documents.at(-1)?.text).toMatch(/follow the yellow GPS route/iu);
    expectUnansweredHandoff(result.result, ['what should i do next']);
    expect(auditData(SEMANTIC_READING_FORMAT)).toContain('Just arrived by boat.');
  });

  it('denies storing the scoped opening without changing its transient source assessment', async () => {
    writeStory('Just arrived by boat.');
    const result = await submit();
    expectReviewedAnswer(result.result);
    const { accepted: [source], actorKey } = evaluations.at(-1)!;
    expect(source.sourcePolicy.durableAllowed).toBe(false);
    const assessment = source.sourceAssessment;
    const attempt = await createApprovedGamingHybridIngestion({ candidates: [source], storagePolicy: 'ask_before_store',
      confirmed: true, idempotencyKey: 'test-scoped-opening-storage' }, { actorKey, canStore: true, canAutoStore: false });
    expect(attempt).toMatchObject({ statusCode: 403, payload: { error: { code: 'GAMING_HYBRID_SOURCE_STORAGE_DISALLOWED' } } });
    expect(source.sourceAssessment).toBe(assessment);
  });

  it('keeps an explicit game contradiction blocking after a corroborated opening', async () => {
    scenario = storyScenario('Just arrived by boat.', { ...storyArticle, body: storyArticle.body
      + '<p>In Grand Theft Auto V, drive Franklin to the Vinewood sign.</p>' });
    const result = await submit();
    expect(evaluations.at(-1)!.decisions[0]).toMatchObject({ decision: 'rejected', reasonCodes: ['GAME_MISMATCH'] });
    expect(result.result.answer).toBeUndefined();
    expect(sdk).not.toHaveBeenCalled();
  });

  it.each(['GTA III', 'GTA V'])('rejects a %s scoped version of the same mission heading and entities', async wrongGame => {
    scenario = storyScenario('Just arrived by boat.', { ...storyArticle,
      title: `${wrongGame} - The Cousins Bellic - Story Mission Guide`,
      body: storyArticle.body.replace('GTA IV - Story Mission Guide', `${wrongGame} - Story Mission Guide`) });
    const result = await submit();
    expect(evaluations.at(-1)!.decisions[0]).toMatchObject({ decision: 'rejected', reasonCodes: ['GAME_MISMATCH'] });
    expect(evaluations.at(-1)!.accepted).toHaveLength(0);
    expect(result.result.answer).toBeUndefined();
    expect(sdk).not.toHaveBeenCalled();
  });

  it('does not borrow GTA IV article scope or entity corroboration from a related sidebar', async () => {
    scenario = storyScenario('Just arrived by boat.', { ...storyArticle,
      body: '<h1>Story Mission Guide</h1><p>Drive Roman to his apartment and follow the marked route.</p>' });
    sourceSuffix = '<aside><header><div>GTA IV - Story Mission Guide</div><h1>The Cousins Bellic</h1></header>'
      + '<p>Niko arrives in Liberty City, where Roman is waiting for him at the docks.</p></aside>';
    // The title of the page names the game. The sidebar proves nothing and is not shown.
    await expectLeftToReading('follow the marked route');
    expect(documents.at(-1)?.metadata).not.toHaveProperty('articleScope');
    expect(auditData(SEMANTIC_READING_FORMAT)).not.toContain('waiting for him at the docks');
  });

  it('does not borrow an article scope from a sibling article', async () => {
    const siblingArticle = {
      ...storyArticle,
      title: 'Story Mission Guide',
      body: '<h1>Story Mission Guide</h1><p>Drive Roman to his apartment and follow the marked route.</p>',
      afterArticle: '<article><header><div>GTA IV - Story Mission Guide</div><h1>The Cousins Bellic</h1></header>'
        + '<p>Niko arrives in Liberty City by boat, where Roman is waiting for him at the docks.</p></article>'
    };
    scenario = storyScenario('Just arrived by boat.', siblingArticle);
    const result = await submit();
    expect(documents.at(-1)?.metadata).not.toHaveProperty('articleScope');
    expect(evaluations.at(-1)!.decisions[0]).toMatchObject({ decision: 'rejected', reasonCodes: ['GAME_IDENTITY_UNVERIFIED'] });
    expect(evaluations.at(-1)!.accepted).toHaveLength(0);
    expect(result.result.answer).toBeUndefined();
    expect(sdk).not.toHaveBeenCalled();
  });

  it('leaves a plausible mission heading to the reading when its opening lead does not corroborate the boat arrival', async () => {
    scenario = storyScenario('Just arrived by boat.', { ...storyArticle,
      body: storyArticle.body.replace(storyLead,
        storyLead.replace('After Niko climbs off the ship in Liberty City, Roman has arrived at the docks to meet him.',
          'Niko arrives in Liberty City, where Roman has arrived at the docks to meet him.')) });
    expect(await expectLeftToReading()).toContain('GTA IV - Story Mission Guide');
    expect(documents.at(-1)?.metadata.articleScope).toMatchObject({ label: 'GTA IV - Story Mission Guide', heading: 'The Cousins Bellic' });
  });

  it.each(['Red Dead Redemption', 'Grand Theft Auto V'])('withholds %s even though the URL and action text match', async game => {
    scenario = { ...opening, pages: [{ ...page, title: page.title.replace(opening.game, game),
      body: page.body.replace(opening.game, game) }] };
    const result = await submit();
    expect(evaluations[0].decisions[0]).toMatchObject({ decision: 'rejected', reasonCodes: ['GAME_MISMATCH'] });
    expect(result.result.answer).toBeUndefined();
    expect(sdk).not.toHaveBeenCalled();
  });

  it('withholds platform-restricted opening instructions on PC', async () => {
    scenario = opening;
    sourceSuffix = '<p>This walkthrough applies only to Xbox 360.</p>';
    const result = await submit({ platform: 'PC' });
    expect(evaluations[0].decisions[0]).toMatchObject({ decision: 'rejected', reasonCodes: ['PLATFORM_MISMATCH'] });
    expect(result.result.answer).toBeUndefined();
    expect(sdk).not.toHaveBeenCalled();
  });

  it.each([
    ['a named conflicting game', '<p>In the game Grand Theft Auto V, drive Franklin to the Vinewood sign.</p>', 'GAME_MISMATCH'],
    ['a qualified conflicting game', '<p>This guide covers Grand Theft Auto V training edition.</p>', 'GAME_MISMATCH'],
    ['a platform restriction', '<p>This walkthrough applies only to Xbox 360.</p>', 'PLATFORM_MISMATCH'],
  ])('still checks %s in a sibling omitted when the article body is selected', async (_case, restriction, reason) => {
    const body = storyArticle.body.replace('<p>' + storyLead + '</p>', '<div id="article-body"><p>' + storyLead + '</p></div>');
    scenario = storyScenario('Just arrived by boat.', { ...storyArticle, body: body + '<div>' + restriction + '</div>' });
    const result = await submit({ platform: 'PC' });
    expect(documents.at(-1)?.extraction.selectedContainer).toBe('#article-body');
    expect(documents.at(-1)?.text).not.toMatch(/Franklin|training edition|This walkthrough applies only/iu);
    expect(evaluations.at(-1)!.decisions[0]).toMatchObject({ decision: 'rejected', reasonCodes: [reason] });
    expect(result.result.answer).toBeUndefined();
    expect(sdk).not.toHaveBeenCalled();
  });

  it.each([
    ['paragraph under a heading', '<h2>Platform notes</h2><p>This walkthrough applies only to Xbox 360.</p>'],
    ['bare prose under a heading', '<div><h2>Platform notes</h2>This walkthrough applies only to Xbox 360.</div>'],
    ['heading without punctuation', '<h2>This walkthrough applies only to Xbox 360</h2><p>Later details follow.</p>'],
    ['article-owned aside', '<aside><p>This walkthrough applies only to Xbox 360.</p></aside>']
  ])('rejects a source-wide platform mismatch in an article %s beyond the opening passage', async (_case, restriction) => {
    scenario = storyScenario('Just arrived by boat.', { ...storyArticle, body: storyArticle.body + restriction });
    const result = await submit({ platform: 'PC' });
    expect(evaluations.at(-1)!.decisions[0]).toMatchObject({ decision: 'rejected', reasonCodes: ['PLATFORM_MISMATCH'] });
    expect(result.result.answer).toBeUndefined();
    expect(sdk).not.toHaveBeenCalled();
  });

  it('accepts matching platform scope and keeps the article qualification out of gameplay evidence', async () => {
    writeStory('Just arrived by boat.', { ...storyArticle,
      body: storyArticle.body + '<aside><p>This walkthrough applies only to Xbox 360.</p></aside>' });
    const result = await submit({ platform: 'Xbox 360' });
    expectReviewedAnswer(result.result);
    expect(finalEvidence.every(chunk => !/applies only to Xbox 360|Platform: Xbox 360/iu.test(chunk.text))).toBe(true);
  });

  it('does not borrow scope from navigation, quoted asides, or external link text', async () => {
    const other = '<p>This walkthrough applies only to Xbox 360.</p>';
    writeStory('Just arrived by boat.', { ...storyArticle,
      body: storyArticle.body + '<nav>' + other + '</nav><aside><blockquote>' + other + '</blockquote></aside>'
        + '<aside><p><a href="https://related-guides.example/other">This walkthrough applies only to Xbox 360.</a></p></aside>' });
    const result = await submit({ platform: 'PC' });
    expectReviewedAnswer(result.result);
  });

  it.each([
    ['statement following an unpunctuated heading', '<div id="article-body">', '</div><h2>Platform notes</h2><p>This walkthrough applies only to Xbox 360.</p>'],
    ['label before the preferred body', '<p>Platform: Xbox 360</p><div id="article-body">', '</div>']
  ])('preserves a %s for an independently identified ordinary article', async (_case, prefix, suffix) => {
    scenario = { ...opening, pages: [{ ...page, body: prefix + page.body + suffix }] };
    const result = await submit({ platform: 'PC' });
    expect(documents.at(-1)?.extraction.selectedContainer).toBe('#article-body');
    expect(documents.at(-1)?.metadata.articleScope).toBeUndefined();
    expect(evaluations.at(-1)!.decisions[0]).toMatchObject({ decision: 'rejected', reasonCodes: ['PLATFORM_MISMATCH'] });
    expect(result.result.answer).toBeUndefined();
    expect(sdk).not.toHaveBeenCalled();
  });

  it('does not treat long gameplay prose and ordinary links as incomplete scope declarations', async () => {
    writeStory('Just arrived by boat.', { ...storyArticle, body: storyArticle.body
      + '<p>In phase two, <a href="/story">the next route</a> continues through the borough. '
      + 'The opening route follows the marked road and avoids unnecessary detours. '.repeat(12)
      + '</p><aside><p><q>This walkthrough applies only to Xbox 360.</q></p></aside>' });
    const result = await submit({ platform: 'PC' });
    expect(documents.at(-1)?.metadata).not.toHaveProperty('applicabilityUnverified');
    expectReviewedAnswer(result.result);
  });

  it('withholds truncated instructions and a 403 response even with a matching URL', async () => {
    scenario = opening;
    sourceTextLimit = 90;
    const truncated = await submit();
    expect(documents[0].metrics.truncated).toBe(true);
    expect(truncated.result.answer).toBeUndefined();
    publisher.mockResolvedValueOnce({ status: 403, headers: {}, data: 'Forbidden' });
    const forbidden = await submit();
    expect(evaluations.at(-1)!.decisions[0]).toMatchObject({ decision: 'rejected', reasonCodes: ['SOURCE_INACCESSIBLE'] });
    expect(forbidden.result.answer).toBeUndefined();
    expect(sdk).not.toHaveBeenCalled();
  });

  it('withholds a multipart guide when the source only covers the opening drive', async () => {
    scenario = opening;
    // The page describes the drive. It names no rocket launcher.
    writeReviewedAnswer([
      { says: 'Drive Roman to Hove Beach.', evidence: ['drive Roman to Hove Beach'] },
      { says: 'Follow the yellow GPS route to his apartment and park in the destination marker.', evidence: ['Follow the yellow GPS route'] }
    ], [{ text: 'How do I drive Roman to Hove Beach,', status: 'ANSWERED' },
      { text: 'and where can I find a rocket launcher?', status: 'NOT_ANSWERED' }]);
    const result = await submit({ question: 'How do I drive Roman to Hove Beach, and where can I find a rocket launcher?' });
    // The reading finds the second part unstated, so no writer is asked and the part names the discovery need.
    expectUnansweredHandoff(result.result, ['and where can i find a rocket launcher']);
  });
});

describe('scoped article corroboration across games through authenticated MCP', () => {
  interface ScopedGuide {
    id: string;
    game: string;
    foreignGame: string;
    heading: string;
    question: string;
    lead: string;
    draft: string;
    probe: RegExp;
    support: RegExp[];
  }

  // Authored prose based on Bandai Namco's early-game tips, Nintendo's 2017
  // combat overview, and the retained Frontier acquisition fixture above.
  // The protected publisher endpoints below all return synthetic bytes.
  const guides: ScopedGuide[] = [
    {
      id: 'scoped-elden-ring', game: 'Elden Ring', foreignGame: 'Diablo IV', heading: 'Church of Elleh',
      question: 'How do I upgrade a weapon at the Church of Elleh?',
      lead: 'At the Church of Elleh, use the Smithing Table and spend Smithing Stones to upgrade an eligible weapon.',
      draft: 'Use the Smithing Table at the Church of Elleh and spend Smithing Stones to upgrade an eligible weapon.',
      probe: /Smithing Table.*Church of Elleh.*Smithing Stones.*upgrade an eligible weapon/iu,
      support: [/Smithing Table/iu, /Church of Elleh/iu, /Smithing Stones/iu, /upgrade an eligible weapon/iu]
    },
    {
      id: 'scoped-xenoblade-2', game: 'Xenoblade Chronicles 2', foreignGame: 'Elden Ring', heading: 'Driver Arts',
      question: 'How do I recharge Driver Arts?',
      lead: 'When playing as Rex with Pyra, let his auto-attacks land to recharge Driver Arts.',
      draft: 'While playing as Rex with Pyra, let his auto-attacks land to recharge Driver Arts.',
      probe: /Rex with Pyra.*auto-attacks land.*recharge Driver Arts/iu,
      support: [/Rex with Pyra/iu, /auto-attacks land/iu, /recharge Driver Arts/iu]
    },
    {
      id: 'scoped-elite-dangerous', game: 'Elite Dangerous', foreignGame: 'Portal 2', heading: 'System Colonisation',
      question: 'How do I begin system colonisation?',
      lead: 'To begin system colonisation, open the System Colonisation Contact from station services and use the Galaxy Map to select an unpopulated system.',
      draft: 'Open the System Colonisation Contact from station services. Use the Galaxy Map to select an unpopulated system.',
      probe: /System Colonisation Contact.*station services.*Galaxy Map.*select an unpopulated system/iu,
      support: [/System Colonisation Contact/iu, /station services/iu, /Galaxy Map/iu, /select an unpopulated system/iu]
    }
  ];

  function scopedScenario(guide: ScopedGuide, labelGame = guide.game, paragraph = '<p>' + guide.lead + '</p>'): Scenario {
    const url = 'https://heldout-guides.example/scoped/' + guide.id;
    return {
      id: guide.id, game: guide.game, question: guide.question, spoilerTolerance: 'light',
      pages: [{ url, title: guide.heading, includeTitleHeading: false,
        body: '<header><div>' + labelGame + ' - Guide</div><h1>' + guide.heading + '</h1></header>' + paragraph }],
      claims: [{ url, draft: guide.draft, answerProbe: guide.probe, support: guide.support }]
    };
  }

  async function submitScopedCandidate() {
    const app = harness(false);
    const started = await app.query();
    expect(started.result).toMatchObject({ revision: 0, nextAction: 'search' });
    return app.invoke('arcanos_gaming_submit_candidates', {
      contractVersion: 'gaming-hybrid-v2', workflowId: started.result.workflowId, expectedRevision: 0,
      idempotencyKey: 'submit-' + scenario.id, discoveryType: 'gameplay_evidence',
      candidates: [{ url: scenario.pages[0].url }]
    }) as ReturnType<typeof app.query>;
  }

  it.each(guides)('delivers what the acquired $game lead states with a bound citation', async guide => {
    scenario = scopedScenario(guide);
    writeReviewedAnswer(guide.draft.split(/(?<=\.) /u).map(says => ({ says, evidence: [guide.lead] })), [{ text: guide.question, status: 'ANSWERED' }], [{ text: guide.draft }]);
    sourceSuffix = '<h2>Later story notes</h2><p>LATER_STORY_SENTINEL. These notes discuss the ending and belong outside this opening.</p>';
    const result = await harness(false).complete();
    const evaluation = evaluations.at(-1)!;
    const url = scenario.pages[0].url;
    expect(acquired).toEqual([url]);
    expect(documents.at(-1)?.metadata.articleScope).toEqual({
      label: guide.game + ' - Guide', heading: guide.heading, lead: guide.lead
    });
    expect(documents.at(-1)?.acquisition).toMatchObject({ requestedUrl: url, finalUrl: url });
    expect(evaluation.decisions).toEqual([expect.objectContaining({ decision: 'accepted_transient', url })]);
    expect(evaluation.accepted).toHaveLength(1);
    const [candidate] = evaluation.accepted;
    expect(candidate.sourceAssessment.gates).toMatchObject({
      identity: 'verified', claimSupport: 'verified', compatibility: 'verified', provenance: 'verified', security: 'verified'
    });
    expect(candidate.sourceAssessment.dimensionScores.alignment.reasonCodes).toContain('ACQUIRED_ARTICLE_SCOPE_IDENTITY');
    expect(candidate.sourcePolicy).toMatchObject({ authority: 'unreviewed', durableAllowed: false, autoStoreAllowed: false });
    expect(result).toMatchObject({ statusCode: 200, result: {
      state: 'answer_ready', nextAction: 'answer', evidenceSelected: true, coverageSatisfied: true,
      answer: { provenance: 'arcanos-trinity', sources: [{ url }] }
    } });
    expect(result.result.selectedEvidenceIds).toHaveLength(1);
    expect(result.result.missingCoverage).toEqual([]);
    // The writer restates the acquired lead, and the answer cites the page that states it.
    expectReviewedAnswer(result.result);
    const answer = result.result.answer!;
    expect(answer.response).toMatch(guide.probe);
    const sourceNumber = Number(/\[(\d+)\]/u.exec(answer.response)?.[1]);
    expect(answer.sources[sourceNumber - 1]?.url).toBe(url);
    const cited = finalEvidence.find(chunk => chunk.sourceIndex === sourceNumber && chunk.url === url);
    expect(cited?.text).toContain(guide.lead);
    expect(guide.support.every(probe => probe.test(cited?.text ?? ''))).toBe(true);
    // The article is read whole. Its later notes are not asked for.
    expect(answer.response).not.toContain('LATER_STORY_SENTINEL');
  });

  it.each(guides)('rejects the $game lead under a bound $foreignGame scope', async guide => {
    scenario = scopedScenario(guide, guide.foreignGame);
    const result = await submitScopedCandidate();
    expect(documents.at(-1)?.metadata.articleScope).toMatchObject({
      label: guide.foreignGame + ' - Guide', heading: guide.heading
    });
    expect(evaluations.at(-1)!.decisions[0]).toMatchObject({ decision: 'rejected', reasonCodes: ['GAME_MISMATCH'] });
    expect(evaluations.at(-1)!.accepted).toEqual([]);
    expect(result.result.answer).toBeUndefined();
    expect(sdk).not.toHaveBeenCalled();
  });

  it.each(guides)('does not use a quoted $game lead as identity proof', async guide => {
    scenario = scopedScenario(guide, guide.game, '<blockquote><p>' + guide.lead + '</p></blockquote>');
    // A careful reader takes the quotation for no instruction of this page.
    writeReviewedAnswer([{ says: guide.draft, evidence: [guide.lead] }], [{ text: guide.question, status: 'NOT_ANSWERED' }]);
    const result = await submitScopedCandidate();
    expect(documents.at(-1)?.metadata.articleScope).not.toHaveProperty('lead');
    expect(evaluations.at(-1)!.decisions[0]).toMatchObject({ decision: 'accepted_transient', reasonCodes: ['GAME_IDENTITY_PENDING'] });
    expect(evaluations.at(-1)!.accepted[0].sourceAssessment.gates.identity).toBe('unknown');
    expect(result.result.answer).toBeUndefined();
    expect(requests).toEqual([SEMANTIC_READING_FORMAT]);
  });
});

it('retains the mandatory coverage gate instead of presenting an unsupported quantity as a qualified answer', async () => {
  scenario = { ...scenarios[2], question: 'How do I get started with system colonisation, including the required quantum crystal quantity?' };
  // The page states the steps and gives no quantum crystal quantity.
  writeReviewedAnswer([
    { says: 'Select an uninhabited candidate system and purchase a colonisation claim.', evidence: ['selecting an uninhabited candidate system'] },
    { says: 'Travel to the selected system with the claim, deploy the system colonisation ship, and deliver the requested construction commodities.',
      evidence: ['deploy the system colonisation ship'] }
  ], [{ text: 'How do I get started with system colonisation,', status: 'ANSWERED' },
    { text: 'including the required quantum crystal quantity?', status: 'NOT_ANSWERED' }]);
  const result = await harness(false).complete();
  // The reading finds the quantity unstated, so no writer is asked and it is named for discovery.
  expectUnansweredHandoff(result.result, ['including the required quantum crystal quantity']);
});

afterAll(() => {
  console.info('GAMING_GUIDE_DELIVERY_FIXTURE_METRICS ' + JSON.stringify({
    evidenceKind: 'deterministic external-service fixtures; test-harness timings',
    realPublisherCalls: 0, realProviderCalls: 0, realProviderCostUsd: 0, scenarios: fixtureMeasurements
  }));
});

function selectScannerRecipePassage(catalog: readonly VerifiedClaimEvidence[], expected: Claim): VerifiedClaimEvidence {
  const recipes = catalog.filter(row => expected.support.every(probe => probe.test(row.text))
    && finalEvidence.some(chunk => chunk.sourceIndex === row.sourceNumber && chunk.url === expected.url
      && expected.support.every(probe => probe.test(chunk.text))));
  expect(recipes).toHaveLength(1);
  return recipes[0];
}

describe.each(lanes)('held-out Gaming generalization through authenticated MCP, %s', lane => {
  const closed = lane !== lanes[0];
  if (closed) useLegacyMode();
  const measurements: Array<Record<string, unknown>> = [];
  /** Words of the page sentences that state the authored answer of each supported seed. */
  const stated: Readonly<Record<string, string[]>> = {
    'gta-opening-late': ['get into Roman’s car and drive him home along the yellow GPS route to Hove Beach'],
    'gta-opening-layout': ['get into Roman’s car and drive him home', 'Follow the yellow GPS route to his apartment in Hove Beach'],
    'elden-gear': ['the smithing table at the Church of Elleh lets you reinforce your armaments using Smithing Stones'],
    'xc2-blade': ['Start a Blade Combo with a Blade Special', 'Use another Special that follows one of the displayed elemental branches before the timer runs out'],
    'elite-assist': ['Select a destination in the Navigation panel and enable Supercruise Assist'],
    'elite-assist-2': ['Select a destination in the Navigation panel and enable Supercruise Assist', 'With manual throttle enabled, set the throttle in the blue zone'],
    'hollow-stag': ['Pay 50 Geo at the toll machine to unlock the Forgotten Crossroads Stag Station', 'Ring the bell to call the Stag'],
    'spire-smith': ['At a Rest Site, select Smith and choose one card to upgrade', 'Confirm the card selection to improve that card'],
    'monster-equipment': ['visit the Smithy to strengthen your gear', 'Choose the weapon or armor piece you want to reinforce and pay the material costs'],
    'subnautica-scanner': ['use the Fabricator to craft the Scanner with one Battery and one Titanium'],
    'gta-opening-wrapped-header': ['get into Roman’s car and drive him home', 'Follow the yellow GPS route to his apartment in Hove Beach']
  };
  // Admitted pages that do not answer the whole question. A careful reader reports what each one leaves out.
  // The header of the mission pages names the game. Whether their opening tells the next step is for the reading.
  const noNextStep = (evidence: string) => ({ statement: { says: evidence, evidence: [evidence] },
    request: [{ text: 'What should I do next?', status: 'NOT_ANSWERED' as const }], missing: ['what should i do next'] });
  const unanswered: Record<string, { statement: AuthoredReading['statements'][number]; request: AuthoredRequestPart[]; missing: string[] }> = {
    'negative-quoted-1': noNextStep('immediately follows the yellow GPS route'), 'negative-negated-1': noNextStep('No opening drive is described'),
    'negative-hypothetical-1': noNextStep('he would follow the yellow GPS route'), 'negative-planned-1': noNextStep('follow the yellow GPS route later'),
    'negative-different-actor-1': noNextStep('A sailor steps off the boat'), 'negative-locative-1': noNextStep('Niko steps off a platform'),
    'negative-chronology-1': noNextStep('Niko walks beside Roman at the Liberty City docks after arriving on foot'),
    'negative-cross-article-1': noNextStep('Follow the yellow GPS route to the destination'),
    'negative-search-snippet-1': noNextStep('contains no walkthrough or usable instructions'), 'negative-truncated-1': noNextStep('Roman meets him at the docks'),
    'negative-wrong-mechanic-1': {
      statement: { says: 'The Dirtmouth Stag Station uses the bell.', evidence: ['the Dirtmouth Stag Station uses the bell'] },
      request: [{ text: 'How do I unlock the Forgotten Crossroads Stag Station?', status: 'NOT_ANSWERED' }],
      missing: ['how do i unlock the forgotten crossroads stag'] },
    'negative-partial-multipart-1': {
      statement: { says: 'The Scanner requires one Battery and one Titanium at the Fabricator.',
        evidence: ['the Scanner requires one Battery and one Titanium at the Fabricator'] },
      request: [{ text: 'What materials do I need to craft the Scanner,', status: 'ANSWERED' },
        { text: 'and where can I find the Battery materials?', status: 'NOT_ANSWERED' }],
      missing: ['and where can i find the battery materials'] },
    'negative-upgrade-without-method-1': {
      statement: { says: 'You can upgrade equipment.', evidence: ['you can upgrade equipment'] },
      request: [{ text: 'How do I upgrade my equipment?', status: 'NOT_ANSWERED' }],
      missing: ['how do i upgrade my equipment'] },
    'negative-upgrade-wrong-object-1': {
      statement: { says: 'Upgrade your house by talking to the housekeeper.', evidence: ['upgrade your house by talking to the housekeeper'] },
      request: [{ text: 'How do I upgrade my equipment?', status: 'NOT_ANSWERED' }],
      missing: ['how do i upgrade my equipment'] },
    // Both questions name a point, so it is not asked for. That the page says nothing about it is for the reading to find.
    'negative-ambiguous-boss-1': {
      statement: { says: 'Visit the station after the encounter has ended.', evidence: ['visit the station after the encounter has ended'] },
      request: [{ text: 'Where should I go after the first boss?', status: 'NOT_ANSWERED' }],
      missing: ['where should i go after the first boss'] },
    'negative-false-progress-1': {
      statement: { says: 'Niko and Roman reunite after the voyage.', evidence: ['Niko and Roman reunite after the voyage'] },
      request: [{ text: 'What should I do next?', status: 'NOT_ANSWERED' }],
      missing: ['what should i do next'] }
  };
  it.each(gamingGeneralizationCases)('measures $scenario.id', async fixture => {
    scenario = fixture.scenario;
    const { id, question, claims } = fixture.scenario;
    const partial = closed ? undefined : unanswered[id];
    const evidence = stated[id] ?? stated[id.replace(/-\d$/u, '')];
    if (partial) writeReviewedAnswer([partial.statement], partial.request);
    else if (!closed && fixture.expected && evidence) writeReviewedAnswer([{ says: claims[0].draft, evidence }], [{ text: question, status: 'ANSWERED' }]);
    const scanner = closed && fixture.expected && id === 'subnautica-scanner-1' ? claims[0] : undefined;
    let verifiedScannerRendering: string | undefined;
    if (scanner) {
      selectEvidenceClaims = catalog => {
        const recipe = selectScannerRecipePassage(catalog, scanner);
        verifiedScannerRendering = recipe.text + ' [' + recipe.sourceNumber + ']';
        return { claims: [passageClaim(recipe)] };
      };
    }
    if (fixture.truncate) sourceTextLimit = 120;
    const app = harness(false);
    const started = performance.now();
    const initial = await app.query({ ...(fixture.platform ? { platform: fixture.platform } : {}),
      ...(fixture.edition ? { edition: fixture.edition } : {}) });
    const result = initial.result.nextAction === 'search' ? await app.invoke('arcanos_gaming_submit_candidates', {
      contractVersion: 'gaming-hybrid-v2', workflowId: initial.result.workflowId, expectedRevision: initial.result.revision,
      discoveryType: 'gameplay_evidence', idempotencyKey: 'generalization-candidate-' + scenario.id,
      candidates: scenario.pages.map(page => ({ url: page.url }))
    }) as typeof initial : initial;
    const body = result.result;
    const selected = finalEvidence.length ? finalEvidence : evaluations.at(-1)?.knowledge.evidence?.map(chunk => ({
      url: chunk.publicUrl, text: chunk.text, sourceIndex: 0
    })) ?? [];
    const supports = (claim: Claim, chunk: { url: string; text: string }) =>
      claim.url === chunk.url && claim.support.every(probe => probe.test(chunk.text));
    const expectedClaims = fixture.expected ? claims : [];
    const delivered = body.state === 'answer_ready';
    // A claim counts as delivered when a printed passage states it, or the
    // writer's paragraph does, and it carries the citation of the claim's own source.
    const cited = expectedClaims.filter(claim => {
      const line = body.answer?.response.split('\n\n').find(value => claim.support.every(probe => probe.test(value))
        || !closed && value.startsWith(claim.draft + ' [') || claim === scanner && value === verifiedScannerRendering);
      const index = Number(/\[(\d+)\]$/u.exec(line ?? '')?.[1]);
      return Number.isInteger(index) && index > 0 && body.answer?.sources[index - 1]?.url === claim.url
        && finalEvidence.some(chunk => chunk.sourceIndex === index && supports(claim, chunk));
    }).length;
    const metric = { id: scenario.id, lane, cohorts: fixture.tags, expected: fixture.expected,
      sourcesAccepted: evaluations.at(-1)?.accepted.length ?? 0, reasons: evaluations.flatMap(value => value.decisions.flatMap(item => item.reasonCodes)),
      selectedPassages: selected.length, relevantPassages: selected.filter(chunk => expectedClaims.some(claim => supports(claim, chunk))).length,
      expectedClaims: expectedClaims.length, recalledClaims: expectedClaims.filter(claim => selected.some(chunk => supports(claim, chunk))).length,
      missingClaimProbes: expectedClaims.flatMap(claim => claim.support.filter(probe => !selected.some(chunk =>
        chunk.url === claim.url && probe.test(chunk.text))).map(probe => probe.source)),
      coverage: body.coverageSatisfied === true, coveredRequirements: body.missingCoverage?.length === 0, delivered,
      claimsCited: cited, unsupportedDelivery: delivered && (!fixture.expected || cited !== expectedClaims.length),
      approvedFixtureAnswer: fixture.expected && delivered && cited === expectedClaims.length && finalOutputs.length === 1,
      stages: [...stages], simulatedProviderCalls: sdk.mock.calls.length, elapsedMs: +(performance.now() - started).toFixed(2) };
    measurements.push(metric);
    if (process.env.ARCANOS_GAMING_GENERALIZATION_BASELINE === '1') return;
    // This authored page has the right answer, but its standalone game label
    // does not establish ownership of the nested mission article by the rules
    // alone. In the default mode the reading of the page settles it.
    if (closed && scenario.id.startsWith('gta-opening-layout-')) {
      expect(metric).toMatchObject({ sourcesAccepted: 0, coverage: false, delivered: false, simulatedProviderCalls: 0 });
      expect(metric.reasons).toContain('GAME_IDENTITY_UNVERIFIED');
      return;
    }
    if (fixture.expected) {
      expect(metric).toMatchObject({ coverage: true, approvedFixtureAnswer: true, unsupportedDelivery: false });
      expect(metric.stages).toEqual(['intake', 'reasoning', 'final']);
      // The server prints the one bound procedure itself. In the default mode every answer is reviewed.
      expect(finalFormats[0] === 'gaming_gameplay_selection_v1').toBe(id === 'xc2-blade-1');
      if (!closed) expect(requests).toEqual(REVIEWED_ANSWER_REQUESTS);
    } else {
      // An admitted page that leaves the question open costs one reading. Any other negative costs nothing.
      expect(metric).toMatchObject({ delivered: false, coverage: false, simulatedProviderCalls: partial ? 1 : 0 });
      if (partial) expectUnansweredHandoff(body, partial.missing);
      if (fixture.tags.includes('wrong-game') || fixture.tags.includes('wrong-installment')) expect(metric.sourcesAccepted).toBe(0);
    }
  });
  afterAll(() => {
    if (process.env.ARCANOS_GAMING_GENERALIZATION_BASELINE !== '1' && process.env.ARCANOS_GAMING_GENERALIZATION_REPORT !== '1') return;
    console.info('GAMING_GENERALIZATION_METRICS ' + JSON.stringify({
      evidence: 'authored external transport and provider fixtures through the actual authenticated Gaming workflow',
      realProviderCalls: 0, realProviderCostUsd: 0, cases: measurements
    }));
  });

  const scannerPage = gamingGeneralizationCases.find(item => item.scenario.id === 'subnautica-scanner-1')!.scenario;
  if (closed) {
    it('rejects a fabrication attached to the acquired Scanner recipe identifier', async () => {
      scenario = scannerPage;
      selectEvidenceClaims = catalog => {
        const recipe = selectScannerRecipePassage(catalog, scenario.claims[0]);
        return { claims: [{ ...passageClaim(recipe), value: 'Use three Batteries and one Titanium.' }] };
      };
      const result = await harness(false).complete();
      expect(stages).toEqual(['intake', 'reasoning', 'final']);
      expect(sdk.mock.calls[2][0].text.format.name).toBe('gaming_evidence_claims_v1');
      expect(result.result).toMatchObject({ coverageSatisfied: true });
      expect(result.result.answer).toBeUndefined();
      expectClaimDiagnostics('integrity_rejected', { supported: 0, unsupported: 1 });
    });
  } else {
    it('withholds a fabricated quantity for the acquired Scanner recipe', async () => {
      scenario = scannerPage;
      writeReviewedAnswer([{ says: 'Use three Batteries and one Titanium.', verdict: 'CONTRADICTED', reason: 'NUMERIC_MISMATCH', evidence: stated['subnautica-scanner'] }],
        [{ text: scenario.question, status: 'ANSWERED' }]);
      const { result } = await harness(false).complete();
      expect(result.answer).toBeUndefined();
      expectRefusedByReview('OTHER_VALUE');
    });
  }
});

/** Build authored procedural evidence; none of these pages represents a publisher capture. */
function proceduralScenario(question: string, prose: string, claims: Claim[]): Scenario {
  const url = 'https://heldout-guides.example/elite/adversarial-procedure';
  return { id: 'procedural-adversarial', game: 'Elite Dangerous', question,
    pages: [{ url, title: 'Elite Dangerous system colonisation guide', body:
      '<p>In the game Elite Dangerous, system colonisation uses settlement projects and construction deliveries. '
      + 'Inspect the settlement manifest to plan construction deliveries for an existing colony.</p>' + prose }],
    claims: claims.map(claim => ({ ...claim, url })) };
}

/** Record sanitized stages; source bodies, prompts, URLs and actor IDs stay out of this receipt. */
function recordAdversarialResult(label: string, result: { statusCode: number; result: GamingHybridResponse }): void {
  const accepted = evaluations.flatMap(value => value.accepted);
  adversarialMeasurements.push({ case: label, acquiredDocuments: documents.length, acceptedSources: accepted.length,
    identityVerifiedSources: accepted.filter(candidate => candidate.sourceAssessment.gates.identity === 'verified').length,
    sourceClearAccepted: accepted.filter(candidate => candidate.sourceAssessment.decision === 'accept').length,
    selectedPassages: result.result.selectedEvidenceIds?.length ?? 0, coverageSatisfied: result.result.coverageSatisfied,
    state: result.result.state, answerPresent: Boolean(result.result.answer), failureReason: result.result.reason,
    trinityStages: [...stages], syntheticSdkCalls: sdk.mock.calls.length, finalPresentationAttempts: finalOutputs.length,
    realPublisherCalls: 0, realProviderCalls: 0 });
}

/** Questions with a page that answers them, a writer's draft, and the page sentences that state it. */
interface AuthoredProcedure { id: string; question: string; prose: string; draft: string; support: RegExp[]; evidence: string[]; request?: AuthoredRequestPart[] }
const startingQuestion = 'How do I start system colonisation in Elite Dangerous?';
const expressedActions: AuthoredProcedure[] = [
  { id: 'ordinary comma', question: startingQuestion, prose: '<p>To begin system colonisation, visit the System Colonisation Contact and select a destination.</p>',
    support: [/visit the System Colonisation Contact/iu, /select a destination/iu],
    draft: 'Visit the System Colonisation Contact, then select a destination.', evidence: ['visit the System Colonisation Contact and select a destination'] },
  { id: 'start target by action', question: startingQuestion, prose: '<p>Start system colonisation by visiting a contact and selecting an unpopulated system.</p>',
    support: [/visiting a contact/iu, /selecting an unpopulated system/iu],
    draft: 'Visit a colonisation contact, then select an unpopulated system.', evidence: ['visiting a contact and selecting an unpopulated system'] },
  { id: 'colon imperative', question: startingQuestion, prose: '<p>To begin system colonisation: visit the System Colonisation Contact.</p>',
    support: [/To begin system colonisation:/iu, /visit the System Colonisation Contact/iu],
    draft: 'Visit the System Colonisation Contact to begin system colonisation.', evidence: ['To begin system colonisation: visit the System Colonisation Contact'] }
];
const firstThreeActions: AuthoredProcedure = { id: 'first three actions', question: 'Explain the first three actions needed for system colonisation.',
  prose: '<p>To begin system colonisation, visit the System Colonisation Contact. Next, select an unpopulated system on the colonisation map. '
    + 'Then register the system colonisation claim.</p>',
  draft: '1. Visit the System Colonisation Contact.\n2. Select an unpopulated system.\n3. Register the system colonisation claim.',
  support: [/visit the System Colonisation Contact/iu, /Select an unpopulated system/iu, /register the system colonisation claim/iu],
  evidence: ['visit the System Colonisation Contact', 'select an unpopulated system on the colonisation map', 'register the system colonisation claim'] };
const materialsAndLocations: AuthoredProcedure = { id: 'materials and locations', question: 'What materials do I need for system colonisation and where can I find them?',
  prose: '<p>For system colonisation, the required materials are palladium and water.</p>'
    + '<p>Buy palladium at the refinery market and collect water at the extraction market.</p>',
  draft: 'System colonisation requires palladium and water; buy palladium at the refinery market and collect water at the extraction market.',
  support: [/required materials are palladium and water/iu, /Buy palladium at the refinery market/iu, /collect water at the extraction market/iu],
  evidence: ['the required materials are palladium and water', 'Buy palladium at the refinery market and collect water at the extraction market'],
  request: [{ text: 'What materials do I need for system colonisation', status: 'ANSWERED' }, { text: 'and where can I find them?', status: 'ANSWERED' }] };
const namedBook: AuthoredProcedure = { id: 'named action count book', question: 'Where do I obtain the First Three Actions book?',
  prose: '<p>The First Three Actions book is sold at the orbital depot.</p>', draft: 'Obtain the First Three Actions book at the orbital depot.',
  support: [/First Three Actions book is sold at the orbital depot/iu], evidence: ['The First Three Actions book is sold at the orbital depot'] };
/** Prepare a page and, for the default lane, the draft as reviewed prose: one statement for each line of it. */
function prepareProcedure({ id, question, prose, draft, support, evidence, request }: AuthoredProcedure, closed = false) {
  scenario = { ...proceduralScenario(question, prose, [{ url: '', draft, answerProbe: /./u, support }]), id: id.replace(/[^a-z0-9]+/giu, '-') };
  const lines = draft.split('\n').map(line => line.replace(/^\d\. /u, ''));
  if (!closed) writeReviewedAnswer(lines.map((says, index) => ({ says, evidence: lines.length > 1 ? [evidence[index]] : evidence })),
    request ?? [{ text: question, status: 'ANSWERED' }], [{ text: draft }]);
}

/** Check citation membership and the authored support in the actual generation payload. */
function expectPresentedProcedure(result: { statusCode: number; result: GamingHybridResponse }): void {
  recordAdversarialResult(scenario.id, result);
  expect(result.result.state === 'answer_ready' ? undefined : { reason: result.result.reason,
    accepted: evaluations.flatMap(value => value.accepted).length, selected: result.result.selectedEvidenceIds,
    missing: result.result.missingCoverage, stages }).toBeUndefined();
  expect(result.result).toMatchObject({ state: 'answer_ready', coverageSatisfied: true, evidenceSelected: true });
  expect(evaluations.flatMap(value => value.accepted).length).toBeGreaterThan(0);
  expect(stages).toEqual(['intake', 'reasoning', 'final']);
  // Each authored claim is found in the passage the server printed for it.
  for (const { passage, index: citation, claim } of printedClaimSources(result.result.answer!.response,
    result.result.answer!.sources, scenario.claims)) {
    expect(passage).toBeDefined();
    expect(citation).toBeGreaterThan(0);
    expect(result.result.answer!.sources[citation - 1]?.url).toBe(claim.url);
    expect(finalEvidence.some(chunk => chunk.sourceIndex === citation && chunk.url === claim.url
      && claim.support.every(probe => probe.test(chunk.text)))).toBe(true);
  }
}

describe('authored adversarial procedure facts through authenticated MCP', () => {
  it.each([
    { id: 'sold permits', sentence: 'To begin system colonisation, trade permits are sold at the market.',
      draft: 'The source says trade permits are sold at the market.', support: /trade permits are sold at the market/iu },
    { id: 'unavailable process', sentence: 'To begin system colonisation, the process is currently unavailable.',
      draft: 'The source says the system colonisation process is currently unavailable.', support: /process is currently unavailable/iu },
    { id: 'unanswered question', sentence: 'To begin system colonisation, what do I do?',
      draft: 'The source asks what to do to begin system colonisation.', support: /what do I do/iu }
  ])('does not promote a non-procedure into starting instructions: $id', async fixture => {
    scenario = proceduralScenario('How do I start system colonisation in Elite Dangerous?', `<p>${fixture.sentence}</p>`,
      [{ url: '', draft: fixture.draft, answerProbe: /source/iu, support: [fixture.support] }]);
    // The page states the sentence, and the sentence gives no starting instruction.
    writeReviewedAnswer([{ says: fixture.draft, evidence: [fixture.sentence] }],
      [{ text: scenario.question, status: 'NOT_ANSWERED' }]);
    const result = await harness(false).complete();
    recordAdversarialResult(`non-procedure-${fixture.id}`, result);
    expect(evaluations.flatMap(value => value.accepted).length).toBeGreaterThan(0);
    // The reading finds no starting instruction, so no writer is asked.
    expectUnansweredHandoff(result.result, ['how do i start system colonisation in elite']);
  });

  it.each(expressedActions)('delivers an explicit acquired action expressed as $id', async procedure => {
    prepareProcedure(procedure);
    const result = await harness(false).complete();
    recordAdversarialResult('valid-' + scenario.id, result);
    expectReviewedAnswer(result.result);
  });

  it('delivers the first three supported actions without requiring presentation words in the guide', async () => {
    prepareProcedure(firstThreeActions);
    const result = await harness(false).complete();
    recordAdversarialResult(scenario.id, result);
    expectReviewedAnswer(result.result);
    // The three actions keep the order of the guide and share one citation.
    expect(result.result.answer!.response).toBe(firstThreeActions.draft + ' [1]');
  });

  it('binds materials and their acquisition locations through ordinary them anaphora', async () => {
    prepareProcedure(materialsAndLocations);
    const result = await harness(false).complete();
    recordAdversarialResult(scenario.id, result);
    expectReviewedAnswer(result.result);
  });

  it.each([
    { id: 'unrelated-locations', locations: 'The trading interface is at the orbital concourse. The colony office is at the landing pad.' },
    { id: 'other-material-locations', locations: 'Buy titanium at the refinery market and collect oxygen at the extraction market.' },
    { id: 'missing-water-location', locations: 'Buy palladium at the refinery market. The guide does not establish where to find water.' }
  ])('does not use unsupported locations to resolve material them: $id', async fixture => {
    scenario = proceduralScenario('What materials do I need for system colonisation and where can I find them?',
      '<p>For system colonisation, the required materials are palladium and water.</p>' + `<p>${fixture.locations}</p>`, []);
    // The page names the materials. It does not say where to find both of them.
    writeReviewedAnswer([{ says: 'System colonisation requires palladium and water.', evidence: ['the required materials are palladium and water'] },
      ...(fixture.id === 'missing-water-location'
        ? [{ says: 'Buy palladium at the refinery market.', evidence: ['Buy palladium at the refinery market'] }] : [])],
    [{ text: 'What materials do I need for system colonisation', status: 'ANSWERED' },
      { text: 'and where can I find them?', status: 'NOT_ANSWERED' }]);
    const result = await harness(false).complete();
    recordAdversarialResult(fixture.id, result);
    expect(evaluations.flatMap(value => value.accepted).length).toBeGreaterThan(0);
    // The reading finds the location unstated, so no writer is asked and it is named for discovery.
    expectUnansweredHandoff(result.result, ['and where can i find them']);
  });

  it('keeps an unquoted First Three Actions book as a named acquisition target', async () => {
    prepareProcedure(namedBook);
    const result = await harness(false).complete();
    recordAdversarialResult(scenario.id, result);
    expectReviewedAnswer(result.result);
  });

  it('still rejects acquired wrong-game procedure material before any model stage', async () => {
    scenario = proceduralScenario('How do I start system colonisation in Elite Dangerous?',
      '<p>To begin system colonisation, visit the System Colonisation Contact and select a destination.</p>', []);
    scenario.pages = scenario.pages.map(page => ({ ...page, title: 'EVE Online system colonisation guide',
      body: page.body.replace(/Elite Dangerous/gu, 'EVE Online') }));
    const result = await harness(false).complete();
    recordAdversarialResult('wrong-game', result);
    expect(result.result.answer).toBeUndefined();
    expect(evaluations.flatMap(value => value.accepted)).toHaveLength(0);
    expect(evaluations.flatMap(value => value.decisions).some(value => value.reasonCodes.includes('GAME_MISMATCH'))).toBe(true);
    expect(stages).toEqual([]); expect(sdk).not.toHaveBeenCalled();
  });

  it('keeps explicit source edition conflicts binding before model work', async () => {
    scenario = scenarios[1];
    sourceSuffix = '<p>Edition: Shadow of the Erdtree.</p>';
    const result = await harness(false).complete();
    recordAdversarialResult('wrong-edition', result);
    expect(result.result.answer).toBeUndefined();
    expect(evaluations.flatMap(value => value.accepted)).toHaveLength(0);
    expect(evaluations.flatMap(value => value.decisions).some(value => value.reasonCodes.includes('EDITION_CONFLICT'))).toBe(true);
    expect(stages).toEqual([]); expect(sdk).not.toHaveBeenCalled();
  });
});

// The wording rules decide in this mode whether a page answers a question. They still recognise each of these pages.
describe('authored procedure wording in the rollback mode', () => {
  useLegacyMode();

  it.each([...expressedActions, firstThreeActions, materialsAndLocations, namedBook])('prints the acquired passage for $id', async procedure => {
    prepareProcedure(procedure, true);
    expectPresentedProcedure(await harness(false).complete());
  });
});

afterAll(() => {
  console.info('GAMING_GUIDE_ADVERSARIAL_METRICS ' + JSON.stringify({
    evidenceKind: 'authored synthetic external services; actual authenticated application code', cases: adversarialMeasurements
  }));
});
