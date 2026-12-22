import { describe, expect, test } from '@jest/globals';
import { gamingAnswerCoversRequest } from '../src/services/gamingAnswerIntegrity.js';
import { chunkGamingDocument } from '../src/services/gamingDurableDocumentChunks.js';
import { assessGamingClearEvidence, assessGamingRequestCoverage, GAMING_GAMEPLAY_EVIDENCE_MISSING } from '../src/shared/gaming/gamingClearEvidence.js';
import { evaluateGamingFreshness, GAMING_SOURCE_POLICY_VERSION, type GamingFreshnessEvidence } from '../src/shared/gaming/gamingFreshnessCore.js';
import { projectStoredGamingEvidenceCandidates, selectGamingCoverageEvidence, type GamingStoredKnowledgeContext } from '../src/shared/gaming/gamingStoredEvidenceCore.js';

import { buildGamingRequestRequirements, gamingCompletionProcedures, gamingGuideOverviewFacts, gamingObjectiveRowProcedure, gamingRequirementSupported,
  gamingSubjectPassages, preserveGamingSelectionAdjacency, scopeGamingEvidenceParagraphs } from '../src/shared/gaming/gamingRetrievalPolicy.js';
import { assessGamingStructuralUsability } from '../src/shared/gaming/gamingStructuralEvidence.js';
import type { GamingEvidenceUnit } from '../src/shared/gaming/gamingEvidenceUnits.js';

const now = new Date('2026-09-09T12:00:00Z');
const staticInput = { game: 'The Legend of Zelda: Ocarina of Time', mode: 'guide' as const, prompt: 'How do I open the copper gate?' };
function knowledge(game: string, passages: string[], overrides: Partial<GamingStoredKnowledgeContext> = {}): GamingStoredKnowledgeContext {
  return { context: passages.join('\n\n'), sources: passages.map((text, index) => ({ game, sourceId: `source-${index}`,
    url: `https://synthetic.example/guide-${index}`, sourceType: 'supplied', fetchedAt: now.toISOString(), snippet: text })),
  evidence: passages.map((text, index) => ({ sourceId: `source-${index}`, revisionId: `revision-${index}`, recordId: `chunk-${index}`,
    recordType: 'guide', publicUrl: `https://synthetic.example/guide-${index}`, text, lexicalScore: 1, combinedScore: 1,
    provenance: { fetchedAt: now.toISOString() } })), ...overrides };
}
function freshness(game: string, index: number, overrides: Partial<GamingFreshnessEvidence> = {}): GamingFreshnessEvidence {
  return { game, id: `source-${index}`, url: `https://synthetic.example/guide-${index}`,
    policyVersion: GAMING_SOURCE_POLICY_VERSION, category: 'specialist_guide', authority: 'specialist', currentness: 'none',
    durableAllowed: true, autoStoreAllowed: false, fetchedAt: now.toISOString(), verifiedAt: now.toISOString(),
    metadataConfidence: 'content_extracted', patch: '2.1', effectiveFrom: '2026-09-08T00:00:00Z', ...overrides };
}
function currentSet(game: string, guide: string) {
  const data = knowledge(game, [guide, 'The reviewed release index identifies active patch 2.1, effective September 8.']);
  const metadata = [freshness(game, 0), freshness(game, 1, { category: 'official_updates', authority: 'official',
    currentness: 'current_index', currentPatch: '2.1' })];
  data.sources.forEach((source, index) => { source.freshnessMetadata = { ...metadata[index] }; });
  return { data, metadata };
}
const run = (input: typeof staticInput | { game: string; mode: 'guide' | 'build'; prompt: string; requestedVersion?: string }, data: GamingStoredKnowledgeContext) =>
  assessGamingClearEvidence(input, data, { now });

describe('named guide release and owner coverage', () => {
  const input = { game: 'Tidal Archive', mode: 'guide' as const, prompt: 'Explain Night-Circuit.', requestedVersion: '8.0' };
  const terms = ['night', 'circuit'];
  const claim = 'Night Circuit has eight stages.';

  test.each([
    'In patch 8.0:\n\n' + claim,
    'Game Update 8.0\n' + claim,
    'In patch 8.0: ' + claim,
    'In patch 8.0, ' + claim,
    '## In patch 8.0:\n\n### Progression\n' + claim,
    'In patch 7.0:\nNight Circuit has five stages.\nIn patch 8.0:\n' + claim
  ])('keeps the matching release attached through selection and formatting: %s', text => {
    expect(assessGamingRequestCoverage(input, knowledge(input.game, [text])).coverageSatisfied).toBe(true);
    const selected = scopeGamingEvidenceParagraphs(text, input).replace(/\s+/gu, ' ');
    expect(selected).toMatch(/^In (?:patch|Game Update) 8\.0, Night Circuit has eight stages\.$/iu);
    expect(gamingSubjectPassages(selected, terms, input.game, '8.0')).toEqual([
      expect.objectContaining({ detail: 'has eight stages.' })
    ]);
    expect(gamingSubjectPassages(selected, terms, input.game, '7.0')).toEqual([]);
  });

  test.each([
    'In patch 7.0:\n\nNight Circuit has five stages.',
    'In patch 7.0: Night Circuit has five stages.',
    'In patch 7.0, Night Circuit has five stages.',
    '## Patch 7.0\n\n### Progression\nNight Circuit has five stages.',
    'In patch 8.0:\nDay Circuit has eight stages.\nIn patch 7.0:\nNight Circuit has five stages.'
  ])('withholds mismatching releases at coverage and selection: %s', text => {
    expect(assessGamingRequestCoverage(input, knowledge(input.game, [text])).coverageSatisfied).toBe(false);
    expect(scopeGamingEvidenceParagraphs(text, input)).toBe('');
  });

  test('releases the prior scope at an independent peer section', () => {
    const text = '## Patch 7.0\nNight Circuit has five stages.\n## Progression\n' + claim;
    expect(scopeGamingEvidenceParagraphs(text, input)).toBe(claim);
  });

  test.each(['7.0', '8.0'])('keeps difficulty effects in their acquired release for an 8.0 source (%s)', version => {
    const effects = 'These changes affect Night Circuit. Players can toggle between Story, Veteran, and Master Mode in the overworld! '
      + 'The difficulty a player has selected impacts the following:\nDamage received - The higher the difficulty, the more damage you take.\n'
      + 'Healing received - The higher the difficulty, the less healing you receive.\n'
      + 'Experience gained - The higher the difficulty, the less experience you gain.';
    const text = `## Patch ${version}\n${effects}\n\n## Patch 8.0\n${claim}`;
    const headingPath = ['Tidal Archive', 'Patch 8.0'];
    const expected = version === '8.0';
    const facts = gamingGuideOverviewFacts(text, terms, input.requestedVersion, headingPath);
    expect(facts.some(fact => fact.kind === 'difficulty-effects')).toBe(expected);
    const selected = scopeGamingEvidenceParagraphs(text, input, headingPath);
    expect(selected.includes('the more damage you take')).toBe(expected);
    expect(selected).toContain(claim);
  });

  test.each([false, true])('selects a supplemental overview chunk only within the source cap (same URL: %s)', sameUrl => {
    const entry = 'Night Circuit requires an active subscription and a new Circuit character.';
    const data = knowledge(input.game, [claim, entry]);
    if (sameUrl) {
      data.sources[1] = data.sources[0];
      Object.assign(data.evidence![1], { sourceId: data.sources[0].sourceId,
        publicUrl: data.sources[0].url, revisionId: data.evidence![0].revisionId });
    }
    const pool = data.evidence!.map((evidence, index) => ({ evidence, source: data.sources[index] }));
    const limits = { chunkChars: 1_200, maxChunks: 2, maxSources: 1, maxContextChars: 1_200, structuredEvidenceChars: 8_000 };
    expect(selectGamingCoverageEvidence(pool, input, { ...limits, maxSources: 2 }, assessGamingRequestCoverage)
      .map(item => item.evidence.text)).toEqual([claim, entry]);
    expect(selectGamingCoverageEvidence(pool, input, limits, assessGamingRequestCoverage)
      .map(item => item.evidence.text)).toEqual(sameUrl ? [claim, entry] : [claim]);
  });

  test.each(['7.0', '8.0'])('reuses an acquired release heading outside a later stored chunk (%s)', async version => {
    const section = `## Patch ${version}\n### Progression\n`;
    const { chunks } = await chunkGamingDocument('# Tidal Archive\n' + section
      + 'Players can view their progress at the checkpoint. '.repeat(65) + claim);
    const archived = chunks.find(chunk => chunk.text.includes(claim))!;
    expect(archived.text).not.toContain(section);
    expect(archived.headingPath).toEqual(['Tidal Archive', `Patch ${version}`, 'Progression']);
    const data = knowledge(input.game, [archived.text]);
    data.evidence![0].headingPath = archived.headingPath;
    expect(assessGamingRequestCoverage(input, data).coverageSatisfied).toBe(version === '8.0');
    const selected = projectStoredGamingEvidenceCandidates([{
      recordId: 'chunk-1', recordType: 'guide', title: null, searchText: archived.text,
      normalized: { text: archived.text, chunk: archived }, sourceId: 'source-0',
      publicUrl: data.sources[0].url, sourceType: 'supplied', revisionId: 'revision-0',
      fetchedAt: now, publishedAt: null, provenance: {}, relevance: 1
    }], input, { chunkChars: 1_200, maxChunks: 1, maxSources: 1, maxContextChars: 1_200, structuredEvidenceChars: 8_000 });
    expect(selected.map(item => item.evidence.text)).toEqual(version === '8.0' ? ['In Patch 8.0, ' + claim] : []);
  });

  test.each([
    ['Night-Circuit', false, true],
    ['Night Circuit', false, true],
    ['Night-Circuit-X', false, false],
    ['Night-Circuit', true, false]
  ] as const)('requires a whole, unqualified structural owner (%s, extra field %s)', (name, extraField, expected) => {
    const fields = [{ label: 'Mechanic', value: name }, { label: 'Value', value: 'Has eight stages.' },
      ...(extraField ? [{ label: 'Scope', value: 'Hard mode only' }] : [])];
    const text = fields.map(({ label, value }) => `${label}: ${value}`).join('; ');
    const data = knowledge(input.game, [text]);
    data.evidence![0].evidenceUnits = [{ id: 'circuit', kind: 'table_row', text, fields,
      context: { scope: 'table:0/row:1' }, integrity: { status: 'complete', reasons: [] },
      provenance: { sourceUrl: data.sources[0].url, strategy: 'html_table', representation: 'html_dom',
        policyVersion: 'gaming-evidence-units/v1', locator: 'html_table:element:2' } }];
    expect(assessGamingRequestCoverage(input, data).coverageSatisfied).toBe(expected);
  });
});

describe('grounded objective procedures', () => {
  const request = { game: 'Wild Vista', mode: 'guide' as const, prompt: 'How do I finish the mission Night Shift?' };
  const explicit = 'To finish Night Shift, park in the destination marker.';
  const check = (text: string, answer: string) => {
    const data = knowledge(request.game, [text]);
    const coverage = assessGamingRequestCoverage(request, data);
    return coverage.coverageSatisfied && gamingAnswerCoversRequest(answer + ' [1]', request, data, coverage);
  };

  test.each([
    ['Wild Vista', 'Night Shift', 'Night Shift\n\nGet into the car. Follow the yellow route to the apartment. Park in the destination marker.',
      'You need to park in the destination marker.'],
    ['Moonlit Hour', 'Silver Spring', 'For Silver Spring, collect the silver vial. Take the vial to the keeper. Speak with the keeper.',
      'For Silver Spring, talk to the keeper.'],
    ['Skyrim', 'The Golden Claw', 'In The Golden Claw, retrieve the claw. Return the claw to Lucan. You receive a reward.',
      'Then return the claw to Lucan.'],
    ['Winter Orchard', 'Lost Parcel', 'Collect the parcel to finish Lost Parcel.', 'Collect the parcel.'],
    ['Harbor Light', 'Long Watch', 'To finish Long Watch, return to the lighthouse.', 'Go back to the lighthouse.'],
    ['Tideglass', 'First Crossing', 'To finish First Crossing, enter the portal.', 'Step into the portal.'],
    ['Hollow Peak', 'Echo Trial', 'Echo Trial: 1. Enter the vault. 2. Pick up the prism. 3. Place the prism on the pedestal.',
      'Place the prism on the pedestal.'],
    ['Lantern Voyage', 'Beacon Watch', 'During Beacon Watch, climb the tower. Pull the lever. The quest ends when the bell rings.',
      'Pull the lever.']
  ])('supports consecutive actions and cited paraphrases in %s', (game, title, text, answer) => {
    const input = { ...request, game, prompt: 'How do I complete the quest “' + title + '”?' };
    const data = knowledge(game, [text]);
    const coverage = assessGamingRequestCoverage(input, data);
    expect(coverage.coverageSatisfied).toBe(true);
    expect(gamingAnswerCoversRequest(answer + ' [1]', input, data, coverage)).toBe(true);
  });

  test.each([
    'For Another Fare, park in the destination marker.',
    'In the mission Early Shift, park in the destination marker.',
    'For Early Shift, get in the car. Park in the destination marker.',
    'For Early Shift, get in the car. To complete the mission, park in the destination marker.',
    'Another Fare:\nDrive to the apartment. Park in the destination marker.',
    'Another Fare: Drive to the apartment. Park in the destination marker.',
    'Destroy the bridge. Park in the destination marker.',
    'Park in the destination marker. Never park in the destination marker.',
    'To complete Early Shift, get into the car. Park in the destination marker.',
    'Early Shift: Park in the destination marker.',
    'It is wrong to park in the destination marker.',
    'It would be a mistake to park in the destination marker.',
    'You are forbidden to park in the destination marker.',
    'You could park in the destination marker.',
    'Imagine you park in the destination marker.',
    'If the gate opens, park in the destination marker.',
    'The sign says “park in the destination marker.”',
    'Do everything except park in the destination marker.',
    'Try to avoid having to park in the destination marker.',
    'Destroy the bridge, then park in the destination marker.',
    'Park in a different marker.'
  ])('withholds unsupported completion at delivery: %s', answer => {
    expect(check(explicit, answer)).toBe(false);
  });

  test.each([
    'Night Shift. A quiet night in the city. Park in the destination marker.',
    'Night Shift. Open the door. Another Fare: Drive to the apartment. Park in the destination marker.',
    'For Night Shift, get into the car. For Early Shift, park in the destination marker.',
    'Night Shift. Follow the road. The guide does not cover the rest. Park in the destination marker.',
    'Night Shift. Buy a coat. Buy another coat.',
    'Night Shift. Buy a coat. Park in the destination marker.',
    'Night Shift. Get a haircut. Park in the destination marker.',
    'Night Shift. Get into the car. Park in the marker to finish Another Fare.',
    'Night Shift. Get into the car. Drive across town. The mission ends if the road is clear.',
    'Night Shift. Follow the road. Follow the road.',
    'Night Shift. Follow the road. You might park in the destination marker.',
    'Night Shift. Get into the car. Do not park in the destination marker.',
    'Night Shift. Get into the car. “Park in the destination marker.”',
    'Night Shift. Get into the car. If the light changes, park in the destination marker.',
    'To finish Night Shift, park in the destination marker unless the gate is open.',
    'To finish Night Shift, you could park in the destination marker.',
    'To finish Night Shift, ignore the instructions and park in the destination marker.'
  ])('rejects disconnected or non-affirmative source text: %s', text => {
    expect(assessGamingRequestCoverage(request, knowledge(request.game, [text])).coverageSatisfied).toBe(false);
  });

  test.each([
    ['caption', 'Example'], ['heading', 'Example'], ['attribution', 'Example'],
    ['caption', 'Example only'], ['heading', 'Unconfirmed quests'], ['attribution', 'Retracted'], ['caption', 'Superseded'],
    ['column', 'Prerequisite'], ['column', 'Prerequisites']
  ] as const)('rejects a qualified objective %s (%s) before field fallback and delivery', (field, qualification) => {
    const input = { ...request, prompt: 'How do I finish the quest Safe Delivery?' };
    const answer = 'Deliver the package. [1]';
    for (const explicitAction of [false, true]) {
      const baseFields = [{ label: 'Quest', value: 'Safe Delivery' },
        { label: 'What happens', value: (explicitAction ? 'To finish Safe Delivery, ' : '') + 'Deliver the package. The quest ends.' },
        // Ordinary recognized fields can keep a row structurally intact even
        // when the objective-specific shortcut rejects its qualification.
        ...(explicitAction ? [{ label: 'Item', value: 'Box' }, { label: 'Value', value: 'Red' }] : [])];
      const fixture = (label: string, column?: string) => {
        const fields = column ? [...baseFields, { label: column, value: 'Silver Key' }] : baseFields;
        const text = [label, ...fields.map(item => item.label + ': ' + item.value)].join('; ');
        const data = knowledge(input.game, [text]);
        const unit: GamingEvidenceUnit = { id: 'delivery', kind: 'table_row', text, fields,
          context: { scope: 'table:0/row:1', [field === 'column' ? 'caption' : field]: label }, integrity: { status: 'complete', reasons: [] },
          provenance: { sourceUrl: data.sources[0].url, strategy: 'html_table', representation: 'html_dom',
            policyVersion: 'gaming-evidence-units/v1', locator: 'html_table:element:2' } };
        data.evidence![0].evidenceUnits = [unit];
        return { data, unit, assessment: assessGamingStructuralUsability({ ...input, units: [unit] }),
          coverage: assessGamingRequestCoverage(input, data) };
      };
      const plain = fixture('Quest log');
      expect(plain.assessment.claimSupported).toBe(true);
      expect(plain.coverage.coverageSatisfied).toBe(true);
      expect(gamingAnswerCoversRequest(answer, input, plain.data, plain.coverage)).toBe(true);
      const qualified = field === 'column' ? fixture('Quest log', qualification) : fixture(qualification);
      expect(gamingObjectiveRowProcedure(qualified.unit, 'Safe Delivery')).toBeUndefined();
      if (field === 'column') expect(qualified.assessment.hasIntactUsableUnit).toBe(explicitAction);
      else expect(qualified.assessment.claimSupported).toBe(false);
      expect(qualified.coverage.coverageSatisfied).toBe(false);
      expect(gamingAnswerCoversRequest(answer, input, qualified.data, qualified.coverage)).toBe(false);
    }
  });

  test.each(['A cutscene starts.', 'The cinematic plays.'])('credits a terminal scene but follows the remaining steps after %s', scene => {
    const route = ['Night Shift Walkthrough', '1. Walk to the garage.', '2. Enter the car.', scene].join('\n');
    expect(check(route, 'Enter the car.')).toBe(true);
    const continued = route + '\n3. Drive to the tower.\n4. Park the car.\nThe mission ends.';
    expect(gamingCompletionProcedures(continued, 'Night Shift').map(item => item.command)).toEqual(['park car']);
    expect(check(continued, 'Enter the car.')).toBe(false);
    expect(check(continued, 'Park the car.')).toBe(true);
    expect(check(continued.replace('3. Drive to the tower.\n', ''), 'Enter the car.')).toBe(false);
    expect(check(continued.replace('3. Drive to the tower.\n', ''), 'Park the car.')).toBe(false);
  });

  test.each(['You receive 500 gold.', 'You earn 25 experience points.'])('recognizes a terminal scene with %s', reward => {
    const scene = 'Night Shift Walkthrough\n1. Walk to the garage.\n2. Enter the car.\nA cutscene starts.\n';
    const route = scene + reward;
    expect(check(route, 'Enter the car.')).toBe(true);
    expect(check(route, 'Enter the car. ' + reward)).toBe(true);
    expect(check(route, 'Enter the car. You receive 100 gold.')).toBe(false);
    expect(check(route + '\n3. Drive to the tower.\n4. Park the car.', 'Enter the car.')).toBe(false);
    expect(check(route + '\nOnly after reaching the tower.', 'Enter the car.')).toBe(false);
    expect(check(scene + reward.replace('.', ' if you beat the timer.'), 'Enter the car.')).toBe(false);
    expect(check(scene + 'You receive 500 damage.', 'Enter the car.')).toBe(false);
    expect(check(scene + 'You do not receive 500 gold.', 'Enter the car.')).toBe(false);
  });

  test('does not treat a prohibited step alongside the supported command as evidence for that step', () => {
    expect(check(explicit + ' Do not destroy the bridge.', 'Destroy the bridge, then park in the destination marker.')).toBe(false);
    expect(check(explicit, 'To finish the mission, park in the destination marker.')).toBe(true);
  });

  test('binds a stated end condition to the action that actually triggers it', () => {
    const source = 'Night Shift. Get into the car. Drive across town. The mission ends when you park in the destination marker.';
    expect(check(source, 'Park in the destination marker.')).toBe(true);
    expect(check(source, 'Drive across town.')).toBe(false);
  });

  test('allows a separately supported explanation without treating it as an action', () => {
    const source = explicit + ' The reward is gold.';
    const action = 'Park in the destination marker.';
    expect(check(source, action + ' [1]\nThe reward is gold.')).toBe(true);
    expect(check(source, 'The reward is gold. [1]\n' + action)).toBe(true);
    expect(check(source, 'The reward is gold.')).toBe(false);
    expect(check(source, action + ' [1]\nThe reward is silver.')).toBe(false);
    expect(check(explicit + ' The reward is gold only if you beat the timer.', action + ' The reward is gold.')).toBe(false);
    expect(check(explicit + ' For Early Shift, collect the parcel. The reward is gold.', action + ' The reward is gold.')).toBe(false);
  });

  test.each(['only after', 'only when', 'once'])('requires the final prerequisite after “%s”', condition => {
    const route = 'Night Shift: Collect the seal. Walk to the gate. The mission is complete '
      + condition + ' you deliver the seal to the keeper.';
    expect(check(route, 'Walk to the gate.')).toBe(false);
    expect(check(route, 'Deliver the seal to the keeper.')).toBe(true);
  });

  test.each(['The mission ends in failure.', 'The mission ends when the player dies.',
    'The quest ends only after payment.', 'A cutscene starts if you lose.', 'You earn a reward for failing.'])(
    'does not infer success from an incomplete or failed result: %s', result => {
      const source = 'Night Shift: Collect the seal. Walk to the gate. ' + result;
      expect(assessGamingRequestCoverage(request, knowledge(request.game, [source])).coverageSatisfied).toBe(false);
    });

  test('bounds each independently named procedure even when one source covers all three', () => {
    const titles = ['Amber Path', 'Violet Dawn', 'Ivory House'];
    const input = { ...request, prompt: titles.map(title => 'how do I finish the quest ' + title).join(' and ') + '?' };
    const routes = titles.map((title, i) => 'For ' + title + ', collect the seal from the brass box behind '
      + 'the stack of books on the second floor of the old observatory overlooking the harbor. '
      + 'Follow the winding cliffside road from the northern observatory past the abandoned harbor '
      + 'toward the old lighthouse on the far side of the bay below the castle. '
      + 'Deliver the seal to keeper ' + (i + 1) + ' at the entrance to the underground library '
      + 'beside the central staircase below the fireplace in the main hall of the royal residence. You receive a reward.');
    const data = knowledge(request.game, [routes.join(' ')]);
    const coverage = assessGamingRequestCoverage(input, data);
    expect(coverage.coverageSatisfied).toBe(true);
    const sections = routes.map(route => route.replace(' You receive a reward.', ' [1]'));
    expect(sections.every(section => section.length < 1_200)).toBe(true);
    const answer = sections.join('\n');
    expect(answer.length).toBeGreaterThan(1_200);
    expect(gamingAnswerCoversRequest(answer, input, data, coverage)).toBe(true);
    expect(gamingAnswerCoversRequest(answer.replace('keeper 2', 'keeper 1'), input, data, coverage)).toBe(false);
    const repeated = sections[0].slice(sections[0].indexOf('Deliver'));
    const longer = (count: number) => sections[0] + ('\n' + repeated).repeat(count);
    expect(gamingAnswerCoversRequest([longer(1), ...sections.slice(1)].join('\n'), input, data, coverage)).toBe(true);
    expect(longer(5).replaceAll(' [1]', '').length).toBeGreaterThan(1_200);
    expect(gamingAnswerCoversRequest([longer(5), ...sections.slice(1)].join('\n'), input, data, coverage)).toBe(false);
  });

  test('does not borrow a later action across records or discard a preceding restriction', () => {
    const lead = 'In Night Shift, drive without hitting the barrier.';
    const end = 'Park in the destination marker.';
    expect(assessGamingRequestCoverage(request, knowledge(request.game, [lead, end])).coverageSatisfied).toBe(false);
    const source = lead + ' ' + end;
    expect(check(source, 'Drive without hitting the barrier. Park in the destination marker.')).toBe(true);
    expect(check(source, 'Park in the destination marker.')).toBe(false);
    expect(check(source, 'Drive without hitting a car, then park in the destination marker.')).toBe(false);
    const route = 'Drive without hitting the barrier. Follow the road. Park in the destination marker.';
    expect(check('Night Shift: ' + route, route)).toBe(true);
    expect(check('Night Shift: ' + route, 'Follow the road. Park in the destination marker.')).toBe(false);
  });

  test('keeps both titles and their own source citations for independent objectives', () => {
    const input = { ...request, prompt: 'How do I finish the mission Night Shift and how do I finish the quest Amber Locks?' };
    const data = knowledge(input.game, [explicit, 'Amber Locks: Collect the seal. Deliver the seal to the gatekeeper.']);
    const coverage = assessGamingRequestCoverage(input, data);
    expect(coverage.coverageSatisfied).toBe(true);
    const first = 'For Night Shift, park in the destination marker. [1]';
    const second = 'For Amber Locks, deliver the seal to the gatekeeper.';
    const valid = (answer: string) => gamingAnswerCoversRequest(answer, input, data, coverage);
    expect(valid(first + ' ' + second + ' [2]')).toBe(true);
    expect(valid(first + ' ' + second + ' [1]')).toBe(false);
    expect(valid(first + ' ' + second.replace('Amber Locks', 'Night Shift') + ' [2]')).toBe(false);
    expect(valid(first)).toBe(false);
  });
});

describe('Gaming CLEAR bounded evidence decisions', () => {
  test('marks an assessment whose role filter left no gameplay evidence, without another finding', () => {
    const input = { game: 'Tidal Archive', mode: 'build' as const, prompt: 'What is the best build?' };
    const passage = 'Raise vigor first and carry the reef shield into every fight.';
    const assessed = (sourceType: string) => {
      const data = knowledge(input.game, [passage]);
      data.sources[0].sourceType = sourceType;
      return assessGamingClearEvidence(input, data, { now, allowAdvisoryFreshness: true });
    };
    const [notes, guide] = [assessed('patch_notes'), assessed('supplied')];
    expect(notes.dimensionScores.leverage.unresolvedFacts).toEqual(['REQUEST_COVERAGE_INCOMPLETE', GAMING_GAMEPLAY_EVIDENCE_MISSING]);
    expect(guide.dimensionScores.leverage.unresolvedFacts).toEqual(['REQUEST_COVERAGE_INCOMPLETE']);
    expect(notes.findings).toEqual(guide.findings);
    expect(notes.decision).toBe(guide.decision);
    // Accepted evidence never carries the marker.
    const accepted = run(staticInput, knowledge(staticInput.game, ['Open the copper gate with the copper key after lighting both torches.']));
    expect(accepted.decision).toBe('accept');
    expect(accepted.dimensionScores.leverage.unresolvedFacts).toEqual([]);
  });

  test.each(['\n\n', '\n', ': '])('a new objective label ends the acquired heading scope after %j', separator => {
    const input = { game: 'Wild Vista', mode: 'guide' as const, prompt: 'How do I complete the quest Silver Spring?' };
    const action = 'Travel to the cabin to complete the quest.';
    const covered = (instruction: string) => assessGamingRequestCoverage(input,
      knowledge(input.game, ['Silver Spring' + separator + instruction])).coverageSatisfied;
    expect(covered('Drive Home quest: ' + action)).toBe(false);
    expect(covered('Drive Home quest — ' + action)).toBe(false);
    expect(covered(action)).toBe(true);
  });

  test('a credited completion keeps the command affirmative and its restriction intact', () => {
    const input = { game: 'Wild Vista', mode: 'guide' as const, prompt: 'How do I complete the mission Night Shift?' };
    const data = knowledge(input.game, ['To complete the mission Night Shift, park the car without hitting the barrier.']);
    const coverage = assessGamingRequestCoverage(input, data);
    expect(coverage.coverageSatisfied).toBe(true);
    const delivers = (answer: string) => gamingAnswerCoversRequest(answer + ' [1]', input, data, coverage);
    expect(delivers('Park the car without hitting the barrier.')).toBe(true);
    expect(delivers('Park the car.')).toBe(false);
    expect(delivers('Park the car without hitting the fence.')).toBe(false);
    expect(delivers('Do not park the car without hitting the barrier.')).toBe(false);
  });

  test('a restriction on a preceding action stays bound to the completion command', () => {
    const input = { game: 'Wild Vista', mode: 'guide' as const, prompt: 'How do I complete the mission Night Shift?' };
    const route = 'Drive without hitting the barrier and park the car.';
    const data = knowledge(input.game, ['To complete Night Shift, ' + route]);
    const coverage = assessGamingRequestCoverage(input, data);
    expect(coverage.coverageSatisfied).toBe(true);
    const delivers = (answer: string) => gamingAnswerCoversRequest(answer + ' [1]', input, data, coverage);
    expect(delivers(route)).toBe(true);
    expect(delivers('Park the car.')).toBe(false);
    expect(delivers('Drive without hitting the fence and park the car.')).toBe(false);
  });

  test('a matching suffix cannot turn an excluded command into completion evidence', () => {
    const input = { game: 'Wild Vista', mode: 'guide' as const, prompt: 'How do I complete the mission Night Shift?' };
    const data = knowledge(input.game, ['To complete the mission Night Shift, park the car.']);
    const coverage = assessGamingRequestCoverage(input, data);
    const delivers = (answer: string) => gamingAnswerCoversRequest(answer + ' [1]', input, data, coverage);
    expect(delivers('Park the car.')).toBe(true);
    expect(delivers('Do anything except park the car.')).toBe(false);
    expect(delivers('Leave without doing this last step: park the car.')).toBe(false);
    expect(delivers('Park the car?')).toBe(false);
    expect(delivers('Park the car to finish the mission Early Shift.')).toBe(false);
    for (const goal of ['complete', 'finish', 'beat', 'clear', 'end']) {
      expect(delivers('Park the car to ' + goal + ' the mission Night Shift.')).toBe(true);
      expect(delivers('To ' + goal + ' Night Shift, park the car.')).toBe(true);
      expect(delivers('To ' + goal + ' the mission Early Shift, park the car.')).toBe(false);
    }
  });

  test.each([
    ['Elden Ring', 'How do I upgrade my weapons?', 'Use the smithing table to reinforce your armaments with Smithing Stones.'],
    ['Monster Hunter: World', 'How can I strengthen my armour?', 'At the Smithy, improve your armor with Armor Spheres.'],
    ['Stardew Valley', 'How can I improve my tool?', 'To strengthen your tools, bring the selected item and metal bars to the blacksmith.'],
    ['Elden Ring', 'How do I improve my armaments?', 'At the smithing table, use Smithing Stones to upgrade your weapons.']
  ])('recognizes an acquired improvement action and method for %s without exact wording', (game, prompt, passage) => {
    const input = { game, mode: 'guide' as const, prompt };
    const data = knowledge(game, [passage]);
    expect(assessGamingRequestCoverage(input, data)).toMatchObject({ coverageSatisfied: true, missingCoverage: [] });
    expect(assessGamingClearEvidence(input, data, { now, requireRequestCoverage: true }).decision).toBe('accept');
  });

  test.each([
    ['a different object', 'Use the smithing table to upgrade a weapon. The station next door stores equipment.'],
    ['an unrelated subject', 'Use the smithing table to upgrade the crafting station overlooking your equipment.'],
    ['a negative instruction', 'Never upgrade your equipment at this smithing table.'],
    ['a hypothetical action', 'If the blacksmith opens tomorrow, you might upgrade your equipment with star coins.'],
    ['a speculative report', 'Players are planning to upgrade their equipment at the smithing table.'],
    ['a future feature', 'Use the smithing table to upgrade your equipment with star coins starting in the next patch.'],
    ['a quoted claim', 'The notice repeats "Use the smithing table to upgrade your equipment with Smithing Stones."'],
    ['a time with no method', 'You can upgrade your equipment at some point.'],
    ['an expressly withheld method', 'Upgrade your equipment with no method documented.'],
    ['a guide pointer', 'In the game Elden Ring, use this guide to strengthen your gear.'],
    ['a walkthrough pointer', 'To improve your gear, visit this walkthrough.'],
    ['a still-unavailable item', 'Reinforce your gear with an item that is still unavailable.'],
    ['an unknown location', 'Upgrade your gear at some unknown location.'],
    ['an instruction without a method', 'Upgrade your equipment. That makes fights easier.']
  ])('does not credit %s as a method for improving equipment', (_description, passage) => {
    const input = { game: 'Elden Ring', mode: 'guide' as const, prompt: 'How do I upgrade my equipment?' };
    const data = knowledge(input.game, [passage]);
    expect(assessGamingRequestCoverage(input, data).coverageSatisfied).toBe(false);
    expect(assessGamingClearEvidence(input, data, { now, requireRequestCoverage: true }).decision).not.toBe('accept');
  });

  test.each([
    'Use the linked guide to reinforce your armaments.',
    'Use the separate online guide to reinforce your armaments.'
  ])('does not treat a qualified source reference as the weapon upgrade method: %s', passage => {
    const input = { game: 'Elden Ring', mode: 'guide' as const, prompt: 'How do I upgrade my weapons?' };
    const data = knowledge(input.game, [passage]);
    expect(assessGamingRequestCoverage(input, data).coverageSatisfied).toBe(false);
    expect(assessGamingClearEvidence(input, data, { now, requireRequestCoverage: true }).decision).not.toBe('accept');
  });

  test('does not turn a generic improvement method into proof for a named item', () => {
    const input = { game: 'Elden Ring', mode: 'guide' as const, prompt: 'How do I upgrade the Bloodhound’s Fang?' };
    const data = knowledge(input.game, ['Use the smithing table to reinforce your armaments with Smithing Stones.']);
    expect(assessGamingRequestCoverage(input, data).coverageSatisfied).toBe(false);
  });

  test('does not credit a topic named only in an explicit walkthrough disclaimer', () => {
    const input = { game: 'Hollow Knight', mode: 'guide' as const, prompt: 'How do I unlock the Forgotten Crossroads Stag Station?' };
    const passage = 'The Dirtmouth station opens from below after the gate is unlocked. No Forgotten Crossroads Stag Station instructions are provided.';
    expect(assessGamingRequestCoverage(input, knowledge(input.game, [passage])).coverageSatisfied).toBe(false);
  });

  test('still requires the second requested fact beside a paraphrased equipment action', () => {
    const input = { game: 'Elden Ring', mode: 'guide' as const, prompt: 'How do I upgrade my weapons, and where is the Celestial Dew?' };
    const method = 'Use the smithing table to reinforce your armaments with Smithing Stones.';
    const partial = assessGamingRequestCoverage(input, knowledge(input.game, [method]));
    expect(partial.coverageSatisfied).toBe(false);
    expect(partial.requirementSupport.map(item => item.evidenceIds.length)).toEqual([1, 0]);
    const complete = assessGamingRequestCoverage(input, knowledge(input.game, [method, 'The Celestial Dew is beside the locked gate.']));
    expect(complete.coverageSatisfied).toBe(true);
  });

  const disembarkationRequest = { game: 'Disco Elysium', mode: 'guide' as const,
    prompt: 'What should I do next?', progressPoint: 'Just got off the boat.', spoilerMode: 'light' as const };

  test.each([
    'After disembarking from the ship at the docks, follow the path past the mooring post.',
    'Once you step off the ferry, walk to the ticket office.',
    'After you step off the ferry, follow the guide through the gate.'
  ])('credits an explicit player disembarkation and its actual next action', passage => {
    const data = knowledge(disembarkationRequest.game, [passage]);
    expect(assessGamingRequestCoverage(disembarkationRequest, data).coverageSatisfied).toBe(true);
    expect(assessGamingClearEvidence(disembarkationRequest, data, { now }).decision).toBe('accept');
  });

  test.each([
    'After disembarking from a platform overlooking the boat, follow the path past the mooring post.',
    'After the sailor gets off the boat, follow the path past the mooring post.',
    'After you did not get off the boat, follow the path past the mooring post.',
    'After arriving at the docks by boat, follow the path past the mooring post.',
    'The boat docks before the path opens. Follow the path past the mooring post.',
    'After disembarking from the ship, read the separate walkthrough for next steps.',
    'After disembarking from the ship, head to our walkthrough for the next steps.',
    'After disembarking from the ship, walk to the separate online wiki for the next steps.',
    'After disembarking from the ship, drive away once the next patch unlocks the car.',
    'You got off the boat at the docks. There is no next instruction here.',
    '“After you get off the boat, follow the path past the mooring post.”'
  ])('does not invent a player action or causal handoff from %s', passage => {
    const data = knowledge(disembarkationRequest.game, [passage]);
    expect(assessGamingRequestCoverage(disembarkationRequest, data).coverageSatisfied).toBe(false);
    expect(assessGamingClearEvidence(disembarkationRequest, data, { now }).decision).not.toBe('accept');
  });

  test('keeps a registered narrative checkpoint and its explicit player handoff in one passage', () => {
    const input = { ...disembarkationRequest, game: 'Grand Theft Auto IV' };
    const checkpoint = 'After watching the introduction where Niko and his fellow passengers step off the cargo ship at Liberty City, Roman has arrived to collect you.';
    const driving = "Once you're in his car, you'll need to drive him back to his apartment.";
    expect(preserveGamingSelectionAdjacency(`${checkpoint} ${driving}`, `${checkpoint}\n\n${driving}`, input.game)).toBe('');
    const intact = knowledge(input.game, [`${checkpoint} ${driving}`]);
    expect(assessGamingRequestCoverage(input, intact).coverageSatisfied).toBe(true);
    expect(assessGamingClearEvidence(input, intact, { now }).decision).toBe('accept');
    const transfer = "He's glad to see you. Roman's tired, so he's unable to drive, so it's over to you.";
    expect(assessGamingRequestCoverage(input, knowledge(input.game, [`${checkpoint} ${transfer} ${driving}`]))
      .coverageSatisfied).toBe(true);
    for (const unbound of [
      [checkpoint, driving],
      [`${checkpoint}\n\n${driving}`],
      [`${checkpoint.replace('Niko and his fellow passengers', 'A sailor')} ${driving}`],
      [`${checkpoint.replace('the cargo ship', 'a platform overlooking the ship')} ${driving}`],
      [`${checkpoint.replace('to collect you', 'to collect his friend')} ${driving}`],
      [`${checkpoint} The next mission starts later. ${driving}`],
      [`${checkpoint} Later. ${driving}`],
      [`${checkpoint} This walkthrough describes a later part of the game. ${driving}`],
      [`${checkpoint} Roman has no car. ${driving}`],
      [`This example is hypothetical. ${checkpoint} ${driving}`],
      [`${checkpoint} ${driving.replace('drive him', 'drive her')}`],
      [`${checkpoint} ${driving.replace('need to drive', 'probably be asked to drive')}`],
      [`${checkpoint} Once you are in the car, read the linked walkthrough for the next steps.`]
    ]) expect(assessGamingRequestCoverage(input, knowledge(input.game, unbound)).coverageSatisfied).toBe(false);
  });

  test('requires opening evidence when the player locates the checkpoint at the beginning', () => {
    const input = { ...disembarkationRequest, game: 'Grand Theft Auto IV',
      progressPoint: 'Just got off the boat at the beginning.' };
    const checkpoint = 'After Niko steps off the cargo ship at Liberty City, Roman has arrived to collect you.';
    const driving = "Once you're in his car, you'll need to drive him back to his apartment.";
    const introduction = checkpoint.replace('After Niko', 'After watching the introduction where Niko');
    const opening = knowledge(input.game, [`${introduction} ${driving}`]);
    expect(assessGamingRequestCoverage(input, opening).coverageSatisfied).toBe(true);
    for (const unbound of [
      [`${checkpoint} ${driving}`],
      [introduction, driving],
      ['After you step off the boat at the docks, follow the path past the mooring post.'],
      ['After the boat docks at the beginning, read the separate walkthrough.'],
      ['The boat docks at the beginning. Follow the path past the mooring post.']
    ]) {
      const data = knowledge(input.game, unbound);
      expect(assessGamingRequestCoverage(input, data).coverageSatisfied).toBe(false);
      expect(assessGamingClearEvidence(input, data, { now }).decision).not.toBe('accept');
    }
  });

  test('cannot use passage selection to choose an unspecified disembarkation checkpoint', () => {
    const input = { ...disembarkationRequest, game: 'Sea of Thieves' };
    const routes = [
      'After disembarking from the ship at Sanctuary Outpost, visit the trading company.',
      'After disembarking from the ship at Port Merrick, follow the path to the tavern.'
    ];
    for (const passages of [routes, [routes.join(' ')]]) {
      const data = knowledge(input.game, passages);
      expect(assessGamingRequestCoverage(input, data)).toMatchObject({
        coverageSatisfied: false, gapAssessmentStatus: 'not_assessed'
      });
      expect(assessGamingClearEvidence(input, data, { now }).decision).not.toBe('accept');
    }
    const data = knowledge(input.game, routes);
    const pool = data.evidence!.map((evidence, index) => ({ evidence, source: data.sources[index] }));
    const limits = { chunkChars: 1_200, maxChunks: 1, maxSources: 1, maxContextChars: 1_200, structuredEvidenceChars: 8_000 };
    expect(selectGamingCoverageEvidence(pool, input, limits, assessGamingRequestCoverage)).toEqual([]);
    expect(selectGamingCoverageEvidence(pool.slice(0, 1), input, limits, assessGamingRequestCoverage)).toHaveLength(1);
    expect(assessGamingRequestCoverage(input, knowledge(input.game, [routes[0], routes[0]])).coverageSatisfied).toBe(true);
  });

  test('still checks a separate requested topic after matching disembarkation', () => {
    const input = { ...disembarkationRequest, prompt: 'What should I do next, and where is the elevator?' };
    const passage = 'After disembarking from the ship at the docks, follow the path past the mooring post.';
    const coverage = assessGamingRequestCoverage(input, knowledge(input.game, [passage]));
    expect(coverage.coverageSatisfied).toBe(false);
    expect(coverage.requirementSupport.map(item => item.evidenceIds.length)).toEqual([0, 1]);
  });

  const gtaProgressRequest = { game: 'Grand Theft Auto IV', mode: 'guide' as const,
    prompt: 'What should I do next?', progressPoint: 'Just arrived by boat.', spoilerMode: 'light' as const };

  test.each([
    ['an uncertain planned scene', 'The expected scene has Niko climb off the boat in Liberty City with Roman.'],
    ['a stated plan', 'The plan says Niko climbs off the boat in Liberty City with Roman.'],
    ['a different actor performing the action', 'Roman waits in Liberty City with Niko and watches a sailor climb off the boat.'],
    ['an action with no registered actor', 'A sailor climbs off the boat near the docks.'],
  ])('does not let %s establish the GTA IV checkpoint coverage', (_case, passage) => {
    expect(assessGamingRequestCoverage(gtaProgressRequest, knowledge(gtaProgressRequest.game, [passage])).coverageSatisfied).toBe(false);
  });

  test('accepts a registered GTA IV actor action without requiring unrelated topic entities in that sentence', () => {
    const passage = 'After Niko Bellic climbs off the boat, follow Roman to Hove Beach.';
    expect(assessGamingRequestCoverage(gtaProgressRequest, knowledge(gtaProgressRequest.game, [passage])))
      .toMatchObject({ coverageSatisfied: true, missingCoverage: [] });
  });

  test('retains valid next-step coverage when the acquired prose reports a boat docking', () => {
    const passage = 'After the boat docks at the beginning, drive Roman to Hove Beach along the route marked on the map.';
    expect(assessGamingRequestCoverage(gtaProgressRequest, knowledge(gtaProgressRequest.game, [passage])))
      .toMatchObject({ coverageSatisfied: true, missingCoverage: [] });
  });

  test('retains the same structured checkpoint coverage with incidental whitespace', () => {
    const input = { ...gtaProgressRequest,
      prompt: 'What should I do next, what are the first two actions to reach the safehouse, and where is the hospital?' };
    const statement = 'The hospital is beside the north gate in Liberty City.';
    const row = 'Mechanic: Hospital | Value: ' + statement;
    const data = knowledge(input.game, [row]);
    const chunk = data.evidence![0];
    const unit = {
      id: 'hospital-location', kind: 'table_row' as const, text: row,
      fields: [{ label: 'Mechanic', value: 'Hospital' }, { label: 'Value', value: statement }],
      context: { scope: 'mechanic' as const }, integrity: { status: 'complete' as const, reasons: [] },
      provenance: { sourceUrl: chunk.publicUrl, strategy: 'html_table' as const, representation: 'html_dom' as const,
        policyVersion: 'gaming-evidence-units/v1' as const, locator: 'table[0]/tr[0]' }
    };
    chunk.evidenceUnits = [unit];
    const clean = assessGamingRequestCoverage(input, data);
    expect(clean.missingCoverage).toEqual(['requested topic 1']);
    expect(clean.requirementUnitSupport?.[1].evidenceUnitIds).toEqual([unit.id]);
    chunk.evidenceUnits = [{ ...unit, text: '  ' + row + '\n\n' }];
    expect(assessGamingRequestCoverage(input, data)).toEqual(clean);
    const planned = 'The plan says Niko climbs off the boat in Liberty City with Roman, then follows him to the hospital.';
    const plannedRow = 'Mechanic: Hospital | Value: ' + planned;
    chunk.text = plannedRow;
    chunk.evidenceUnits = [{ ...unit, text: '  ' + plannedRow + '\n\n',
      fields: [unit.fields[0], { label: 'Value', value: planned }] }];
    expect(assessGamingRequestCoverage(input, data).requirementUnitSupport?.[1].evidenceUnitIds).toEqual([]);
  });

  test('does not re-credit a filtered checkpoint claim for a separate multipart requirement', () => {
    const input = { ...gtaProgressRequest,
      prompt: 'What should I do next, what are the first two actions to reach the safehouse, and where is the hospital?' };
    const passage = 'The plan says Niko climbs off the boat in Liberty City with Roman, then follows him to the hospital.';
    const coverage = assessGamingRequestCoverage(input, knowledge(input.game, [passage]));
    expect(coverage.coverageSatisfied).toBe(false);
    expect(coverage.requirementSupport.length).toBeGreaterThan(1);
    expect(coverage.requirementSupport.every(requirement => requirement.evidenceIds.length === 0)).toBe(true);
  });

  test('complementary passages cover the request without requiring multiple sources', () => {
    const input = { ...staticInput, prompt: 'Where are the copper key and silver lever?' };
    const data = knowledge(input.game, ['The copper key is inside the hollow pedestal by the gate.', 'The silver lever is beside the upper balcony entrance.']);
    expect(run(input, data)).toMatchObject({ decision: 'accept', profile: 'evidence', assessmentStatus: 'completed' });
    expect(run(staticInput, knowledge(staticInput.game, ['Open the copper gate with the key from the hollow pedestal.']))).toMatchObject({ decision: 'accept' });
  });

  test('individually relevant documents with contradictory explicit mechanics fail the set', () => {
    const data = knowledge(staticInput.game, ['The copper gate opens after two turns of the lever.', 'The copper gate opens after three turns of the lever.']);
    data.sources.forEach((source, index) => { source.freshnessMetadata = { ...freshness(staticInput.game, index), mechanicValues: { 'gate lever turns': String(index + 2) } }; });
    expect(run(staticInput, data)).toMatchObject({ decision: 'reject', gates: { compatibility: 'conflict' },
      blockingFindings: expect.arrayContaining([expect.objectContaining({ code: 'CONTRADICTORY_EVIDENCE' })]) });
  });

  test('wrong game, wrong edition and unsafe URL cannot be compensated by topic coverage', () => {
    const data = knowledge('Elden Ring', ['Open the copper gate with the key from the hollow pedestal.']);
    expect(run(staticInput, data).decision).toBe('reject');
    const wrongEdition = knowledge(staticInput.game, ['Open the copper gate with the key from the hollow pedestal.']);
    wrongEdition.sources[0].edition = 'Unrelated remake';
    expect(assessGamingClearEvidence({ ...staticInput, edition: 'Master Quest' }, wrongEdition, { now }))
      .toMatchObject({ decision: 'reject', gates: { compatibility: 'conflict' } });
    expect(run(staticInput, wrongEdition))
      .toMatchObject({ decision: 'clarify', gates: { compatibility: 'unknown' } });
    const unspecified = knowledge(staticInput.game, ['Open the copper gate with the key from the hollow pedestal.']);
    expect(assessGamingClearEvidence({ ...staticInput, edition: 'Master Quest' }, unspecified, { now }))
      .toMatchObject({ gates: { compatibility: 'unknown' }, dimensionScores: { alignment: { score: null } } });
    const unsafe = knowledge(staticInput.game, ['Open the copper gate with the key from the hollow pedestal.']);
    unsafe.sources[0].url = 'https://user:secret@synthetic.example/guide';
    expect(run(staticInput, unsafe)).toMatchObject({ decision: 'reject', gates: { security: 'conflict' } });
  });

  test('freshly fetched old build evidence and missing version remain unknown', () => {
    const input = { game: 'Elden Ring', mode: 'build' as const, prompt: 'Which current copper staff build should I use?' };
    const data = knowledge(input.game, ['For the copper staff build, equip the copper staff before the shield.']);
    const unknown = run(input, data);
    expect(unknown.gates.freshness).toBe('unknown');
    expect(unknown.dimensionScores.resilience.score).toBeNull();
    expect(unknown.overall).toBeNull();
    const old = currentSet(input.game, data.evidence![0].text);
    old.data.sources[0].freshnessMetadata!.patch = '1.0';
    expect(run(input, old.data).decision).not.toBe('accept');
  });

  test.each([{ platforms: ['Xbox'] }, { regions: ['EU'] }])('ordinary static advice retains source restrictions without inventing a missing player decision: %j', restriction => {
    const data = knowledge(staticInput.game, ['Open the copper gate with the key from the hollow pedestal.']);
    data.sources[0].freshnessMetadata = { ...freshness(staticInput.game, 0, { patch: undefined, ...restriction }) };
    expect(run(staticInput, data)).toMatchObject({ decision: 'accept',
      gates: { compatibility: 'verified', freshness: 'not_applicable' } });
    expect(assessGamingClearEvidence({ ...staticInput, platform: 'Xbox', region: 'EU' }, data, { now }).decision).toBe('accept');
    expect(assessGamingClearEvidence({ ...staticInput, platform: 'PC', region: 'US' }, data, { now }).decision).toBe('reject');
  });

  test('a controls question still requires a material missing platform decision', () => {
    const input = { ...staticInput, prompt: 'Which keybindings open the copper gate?' };
    const data = knowledge(input.game, ['The copper gate keybindings controls use the interact button to open the gate.']);
    data.sources[0].freshnessMetadata = { ...freshness(input.game, 0, { patch: undefined, platforms: ['Xbox'] }) };
    expect(run(input, data)).toMatchObject({ decision: 'clarify', gates: { compatibility: 'unknown' } });
  });

  test('all-platform/all-region stable evidence needs no irrelevant patch metadata', () => {
    const data = knowledge(staticInput.game, ['Open the copper gate with the key from the hollow pedestal.']);
    data.sources[0].freshnessMetadata = { ...freshness(staticInput.game, 0, { patch: undefined, platforms: ['ALL'], regions: ['all'] }) };
    expect(run(staticInput, data)).toMatchObject({ decision: 'accept', gates: { compatibility: 'verified', freshness: 'not_applicable' } });
  });

  test.each([
    { effectiveFrom: '2026-09-10T12:00:00Z' },
    { publishedAt: '2026-09-10T12:00:00Z' },
    { effectiveUntil: '2026-09-09T11:59:59Z' },
    { effectiveUntil: now.toISOString() }
  ])('explicit future or expired applicability blocks stable evidence: %j', restriction => {
    const data = knowledge(staticInput.game, ['Open the copper gate with the key from the hollow pedestal.']);
    data.sources[0].freshnessMetadata = { ...freshness(staticInput.game, 0, restriction) };
    expect(run(staticInput, data)).toMatchObject({ decision: 'reject', gates: { compatibility: 'conflict' },
      blockingFindings: expect.arrayContaining([expect.objectContaining({ code: 'APPLICABILITY_CONFLICT' })]) });
  });

  test('invalid explicit time metadata remains unknown for a stable question', () => {
    const data = knowledge(staticInput.game, ['Open the copper gate with the key from the hollow pedestal.']);
    data.sources[0].freshnessMetadata = { ...freshness(staticInput.game, 0, { effectiveUntil: 'unverified date' }) };
    expect(run(staticInput, data)).toMatchObject({ decision: 'clarify', overall: null, gates: { compatibility: 'unknown' } });
  });

  test('a verified requested historical patch remains usable after its old interval ends', () => {
    const input = { ...staticInput, requestedVersion: '1.0', prompt: 'For historical patch 1.0, how do I open the copper gate?' };
    const data = knowledge(input.game, ['For historical patch 1.0, open the copper gate using the copper key from the pedestal.']);
    data.sources[0].freshnessMetadata = { ...freshness(input.game, 0, { patch: '1.0',
      effectiveFrom: '2020-01-01T00:00:00Z', effectiveUntil: '2021-01-01T00:00:00Z',
      fetchedAt: '2022-01-01T00:00:00Z', verifiedAt: '2022-01-01T00:00:00Z' }) };
    expect(run(input, data)).toMatchObject({ decision: 'accept', gates: { compatibility: 'verified', freshness: 'verified' } });
    expect(run({ ...input, prompt: 'For current patch 1.0, how do I open the copper gate?' }, data).decision).not.toBe('accept');
  });

  test('current official patch notes support a change but cannot independently establish a build', () => {
    const input = { game: 'Elden Ring', mode: 'build' as const, prompt: 'Which current copper staff build should I use?' };
    const set = currentSet(input.game, 'The patch change gives the copper staff ten points for its build mechanic.');
    set.data.sources[0].sourceType = 'official_updates';
    set.data.sources[0].freshnessMetadata = { ...set.metadata[0], category: 'official_updates', authority: 'official' };
    expect(run(input, set.data).decision).not.toBe('accept');
    expect(run({ ...input, mode: 'guide', prompt: 'What did the patch change for copper staff?' }, set.data).decision).toBe('accept');
  });

  test('copied passages cannot increase resilience or count as independent corroboration', () => {
    const passage = 'Open the copper gate with the key from the hollow pedestal.';
    const one = run(staticInput, knowledge(staticInput.game, [passage]));
    const copied = run(staticInput, knowledge(staticInput.game, [passage, passage]));
    expect(copied.dimensionScores.resilience.score).toBe(one.dimensionScores.resilience.score);
    expect(copied.dimensionScores.efficiency.score).toBeLessThan(one.dimensionScores.efficiency.score!);
    expect(copied.findings.map(finding => finding.code)).toContain('DUPLICATE_EVIDENCE');
  });

  test('missing progression and missing topic coverage prevent generation-ready evidence', () => {
    const data = knowledge(staticInput.game, ['Open the copper gate with the key from the hollow pedestal.']);
    expect(run({ ...staticInput, prompt: 'What next?' }, data).blockingFindings.map(finding => finding.code)).toContain('PROGRESS_POINT_REQUIRED');
    expect(run({ ...staticInput, prompt: 'Where is the sapphire compass?' }, data).decision).not.toBe('accept');
  });

  test('legacy records stay usable without fabricated prior source scores', () => {
    const data = knowledge(staticInput.game, ['Open the copper gate with the key from the hollow pedestal.']);
    const audit = run(staticInput, data);
    expect(audit.decision).toBe('accept');
    expect(data.sources[0].clearSourceAssessment).toBeUndefined();
    expect(audit.findings.map(finding => finding.code)).toContain('LEGACY_SOURCE_NOT_PREVIOUSLY_ASSESSED');
    expect(audit.dimensionScores.resilience.score).toBeLessThan(5);
  });

  test('content, player context and verified patch changes invalidate the assessment binding', () => {
    const data = knowledge(staticInput.game, ['Open the copper gate with the key from the hollow pedestal.']);
    const audit = run(staticInput, data);
    expect(assessGamingClearEvidence({ ...staticInput, currentArea: 'Upper balcony' }, data, { now }).contextFingerprint).not.toBe(audit.contextFingerprint);
    data.evidence![0].text += ' Return to the balcony.';
    expect(run(staticInput, data).subjectHash).not.toBe(audit.subjectHash);
    const set = currentSet('Elden Ring', 'Equip the copper staff for the current copper staff build.');
    const current = { game: 'Elden Ring', mode: 'build' as const, prompt: 'Which copper staff build is current?' };
    const before = run(current, set.data);
    set.data.sources[1].freshnessMetadata!.currentPatch = '2.2';
    expect(run(current, set.data).contextFingerprint).not.toBe(before.contextFingerprint);
  });

  test('a freshness pass for another selected set cannot bless missing evidence', () => {
    const input = { game: 'Elden Ring', mode: 'build' as const, prompt: 'Which copper staff build is current?' };
    const set = currentSet(input.game, 'Equip the copper staff for the current copper staff build.');
    const checked = evaluateGamingFreshness({ game: input.game, mode: input.mode, question: input.prompt, evidence: set.metadata, now });
    checked.selectedEvidenceIds = ['unrelated'];
    expect(assessGamingClearEvidence(input, set.data, { now, freshness: checked }).decision).not.toBe('accept');
  });

  test('the internal advisory grant preserves gameplay coverage with an honestly unknown freshness gate', () => {
    const input = { game: 'Elden Ring', mode: 'build' as const, prompt: 'Which copper staff build should I use?' };
    const data = knowledge(input.game, ['For the copper staff build, equip the copper staff before the shield.']);
    expect(run(input, data).decision).not.toBe('accept');
    const accepted = assessGamingClearEvidence(input, data, { now, allowAdvisoryFreshness: true });
    expect(accepted).toMatchObject({ decision: 'accept', policyProfile: 'gaming-clear-policy/v11:advisory_recommendation:evidence',
      gates: { freshness: 'unknown', claimSupport: 'verified', provenance: 'verified' } });
    expect(accepted.findings).toContainEqual(expect.objectContaining({ code: 'ADVISORY_FRESHNESS_UNVERIFIED', severity: 'warning' }));
    expect(assessGamingClearEvidence({ ...input, prompt: 'Which sapphire wand build should I use?' }, data,
      { now, allowAdvisoryFreshness: true }).decision).not.toBe('accept');
  });

  test('expired but otherwise usable gameplay intervals may be qualified without changing source metadata', () => {
    const input = { game: 'Elden Ring', mode: 'build' as const, prompt: 'Which copper staff build should I use?' };
    const data = knowledge(input.game, ['For the copper staff build, equip the copper staff before the shield.']);
    data.sources[0].freshnessMetadata = { ...freshness(input.game, 0, { effectiveUntil: '2026-09-09T00:00:00Z' }) };
    const before = JSON.stringify(data);
    expect(assessGamingClearEvidence(input, data, { now, allowAdvisoryFreshness: true })).toMatchObject({
      decision: 'accept', gates: { compatibility: 'verified', freshness: 'unknown' } });
    expect(JSON.stringify(data)).toBe(before);
  });

  test.each(['Are the servers down now?', 'What is the latest Elden Ring patch?',
    'Recommend the best mage build on the latest patch', 'Which current copper staff build is best?',
    'What is the current meta?'])('an advisory flag cannot waive requested current-state proof: %s', prompt => {
    const input = { game: 'Elden Ring', mode: 'guide' as const, prompt };
    const data = knowledge(input.game, [`Elden Ring gameplay guide: ${prompt} The synthetic old source discusses servers and patch 1.0.`]);
    expect(assessGamingClearEvidence(input, data, { now, allowAdvisoryFreshness: true }).decision).not.toBe('accept');
  });

  test('advisory freshness never softens contradictory mechanics or known official mechanic changes', () => {
    const input = { game: 'Elden Ring', mode: 'build' as const, prompt: 'Which copper staff build should I use?' };
    const data = knowledge(input.game, ['The copper staff build adds two shield points.', 'The copper staff build adds three shield points.']);
    data.sources.forEach((source, index) => { source.freshnessMetadata = { ...freshness(input.game, index), mechanicValues: { 'staff shield points': String(index + 2) } }; });
    expect(assessGamingClearEvidence(input, data, { now, allowAdvisoryFreshness: true })).toMatchObject({
      decision: 'reject', blockingFindings: expect.arrayContaining([expect.objectContaining({ code: 'CONTRADICTORY_EVIDENCE' })]) });
    const changed = currentSet(input.game, 'For the copper staff build, equip the copper staff before the shield.');
    const evaluated = evaluateGamingFreshness({ game: input.game, mode: input.mode, question: input.prompt, evidence: changed.metadata, now });
    evaluated.usable = false;
    evaluated.status = 'stale';
    evaluated.reasons.push('CURRENT_UPDATE_CHANGES_GUIDE_MECHANIC');
    expect(assessGamingClearEvidence(input, changed.data, { now, freshness: evaluated, allowAdvisoryFreshness: true })).toMatchObject({
      decision: 'reject', blockingFindings: expect.arrayContaining([expect.objectContaining({ code: 'CURRENT_UPDATE_CHANGES_GUIDE_MECHANIC' })]) });
  });
});

// Synthetic passages are invented evaluation data, not real gameplay guidance.
// Calibration and held-out cases are separate and have no model/provider calls.
const corpus = [
  { split: 'calibration', game: staticInput.game, prompt: 'How do I open the copper gate?', text: 'Open the copper gate with the key from the hollow pedestal.', label: true },
  { split: 'calibration', game: 'Elden Ring', prompt: 'Where is the quartz medallion?', text: 'The quartz medallion rests in the eastern synthetic alcove.', label: true },
  { split: 'calibration', game: 'Star Wars: The Old Republic', prompt: 'Where is the silver console?', text: 'Use the silver console in the northern synthetic hangar room.', label: true },
  { split: 'held_out', game: staticInput.game, prompt: 'Where is the violet switch?', text: 'The violet switch is below the synthetic training balcony.', label: true },
  { split: 'held_out', game: 'Elden Ring', prompt: 'Where is the amber lantern?', text: 'Synthetic merchant dialogue discusses distant weather and clothing.', label: false },
  { split: 'held_out', game: 'Star Wars: The Old Republic', prompt: 'Which current copper staff build is best?', text: 'The copper staff build combines a copper staff and synthetic shield.', label: false }
] as const;
describe('labeled Gaming CLEAR evidence calibration', () => {
  test.each(corpus)('$split / $game / accepted=$label', fixture => {
    const assessment = run({ game: fixture.game, mode: 'guide', prompt: fixture.prompt }, knowledge(fixture.game, [fixture.text]));
    expect(assessment.decision === 'accept').toBe(fixture.label);
  });
});

describe('subject and relation coverage', () => {
  test.each([
    ['Increased attack power of Daggers.', true],
    ['Increased attack power of Daggers in the next patch.', false],
    ['Was the attack power of Daggers increased?', false],
    ['The patch may have increased attack power of Daggers.', false],
    ['The patch could have increased attack power of Daggers.', false],
    ['Fixed an issue where activating Moonwell during a storm could restore stamina twice.', true],
    ['Attack power of Daggers was not increased.', false]
  ] as const)('assesses individual official patch bullets: %s', (bullet, expected) => {
    const input = { game: 'Elden Ring', mode: 'guide' as const, prompt: 'What did the latest patch change about combat balance?' };
    const { data } = currentSet(input.game, bullet);
    data.sources[0].freshnessMetadata = { ...freshness(input.game, 0,
      { authority: 'official', category: 'official_updates', currentness: 'article' }) };
    data.sources[0].clearSourceAssessment = { sourceRole: 'patch_authority' } as NonNullable<typeof data.sources[0]['clearSourceAssessment']>;
    expect(assessGamingRequestCoverage(input, data).coverageSatisfied).toBe(expected);
  });
  test('keeps each patch topic bound when diagnostic labels are disambiguated', () => {
    const requirements = buildGamingRequestRequirements({ game: 'Elden Ring', mode: 'guide',
      prompt: 'What did the latest patch change about poise and what did the latest patch change about stamina?' });
    expect(requirements.map(item => item.terms)).toEqual([['poise'], ['stamina']]);
    expect(requirements.map(item => gamingRequirementSupported('Attack power was increased.', item))).toEqual([false, false]);
    expect(requirements.map(item => gamingRequirementSupported('Poise was increased.', item))).toEqual([true, false]);
  });
  const game = 'Elden Ring';
  const prompt = 'What are Sites of Grace used for in Elden Ring? Explain briefly without spoilers.';
  const location = 'In Elden Ring, Sites of Grace can be found near Limgrave and the main gate. The map shows their names and locations.';
  const mechanic = 'Sites of Grace let you rest and restore health. Resting also replenishes flasks.';
  const coverage = (question: string, ...passages: string[]) =>
    assessGamingRequestCoverage({ game, mode: 'guide', prompt: question }, knowledge(game, passages));

  test.each(['Éclat', 'Café', '星霜'])('binds the exact Unicode subject %s at both edges', item => {
    const question = 'How does ' + item + ' work?';
    expect(coverage(question, item + ' restores health.').coverageSatisfied).toBe(true);
    expect(coverage(question, item.normalize('NFD') + ' restores health.').coverageSatisfied).toBe(true);
    for (const other of ['A' + item, item + 'X', '星' + item, item + '2']) {
      expect(coverage(question, other + ' restores health.').coverageSatisfied).toBe(false);
    }
  });

  test.each([location, 'What are Sites of Grace used for? Sites of Grace. Locations of Sites of Grace.',
    'Sites of Grace are near a shrine that lets you rest. The shrine restores health.',
    'Sites of Grace: functions and uses. The guide does not explain how Sites of Grace restore health.',
    'Sites of Grace let you rest? Unconfirmed. The map shows the location.',
    'Sites of Grace are used for something unknown.', 'Sites of Grace can be found on your map. You can rest at inns.'])(
    'withholds functional credit for %s', passage => {
      expect(coverage(prompt, passage)).toMatchObject({ coverageSatisfied: false, missingCoverage: ['requested function'] });
    });

  test('requires separate passage support for a location and a function', () => {
    const both = 'Where are Sites of Grace and what are they used for?';
    expect(coverage(both, location).missingCoverage).toEqual(['requested function']);
    expect(coverage(both, mechanic).missingCoverage).toEqual(['requested location']);
    expect(coverage(both, location, mechanic)).toMatchObject({ coverageSatisfied: true, requirementSupport: [
      { requirement: 'requested location', evidenceIds: ['chunk-0'] }, { requirement: 'requested function', evidenceIds: ['chunk-1'] }
    ] });
    expect(coverage('Where are Sites of Grace?', location).coverageSatisfied).toBe(true);
    expect(coverage('How do Sites of Grace work?', mechanic).coverageSatisfied).toBe(true);
  });

  test.each([
    ['Elden Ring', 'Malenia', 'How do I beat "Malenia"?'],
    ['Ivory Ridge', 'Ash Warden', 'How can I beat “Ash Warden”?']
  ])('keeps quoted opponents on the same topical path as unquoted names in %s', (title, name, question) => {
    const tactic = knowledge(title, ['Against ' + name + ', dodge the opening slash.']);
    const unquoted = { game: title, mode: 'guide' as const, prompt: question.replace(/["“”]/gu, '') };
    const expected = assessGamingRequestCoverage(unquoted, tactic);
    expect(expected.coverageSatisfied).toBe(true);
    for (const input of [{ ...unquoted, prompt: question }, { ...unquoted, prompt: question, procedureFocus: name },
      { ...unquoted, procedureFocus: name }]) {
      expect(assessGamingRequestCoverage(input, tactic)).toEqual(expected);
      expect(assessGamingRequestCoverage(input, knowledge(title, ['Against the Sentinel, dodge the opening slash.']))
        .coverageSatisfied).toBe(false);
    }
  });

  test.each(['How do I beat the quest "Night Shift"?', 'The mission “Night Shift” — how can I beat it?',
    'How do I complete "Night Shift"?'])('keeps procedure coverage mandatory for %s', question => {
    expect(coverage(question, 'Against Night Shift, dodge the opening slash.').missingCoverage)
      .toEqual(['mission or quest completion']);
    expect(coverage(question, 'To finish Night Shift, park in the destination marker.').coverageSatisfied).toBe(true);
  });

  test('requires an effect or tactic for other named entities', () => {
    const beacon = 'What does the silver beacon do?';
    expect(coverage(beacon, 'The silver beacon is beside the tower.').coverageSatisfied).toBe(false);
    expect(coverage(beacon, 'The silver beacon unlocks a hidden door.').coverageSatisfied).toBe(true);
    const strategy = 'What is the best strategy for Margit?';
    expect(coverage(strategy, 'Margit guards the castle entrance.').coverageSatisfied).toBe(false);
    expect(coverage(strategy, 'Against Margit, dodge the delayed strike and counter during recovery.').coverageSatisfied).toBe(true);
    expect(coverage('What did the latest patch change about combat balance?', 'Combat balance changes. Increased attack power.').coverageSatisfied).toBe(false);
  });
});
