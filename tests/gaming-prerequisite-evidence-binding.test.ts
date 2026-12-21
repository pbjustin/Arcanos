import { createGamingEvidenceClaims, requiresGamingEvidenceClaims, retainGamingSubjectClaims } from '../src/services/gamingAnswerIntegrity.js';
import { assessGamingRequestCoverage } from '../src/shared/gaming/gamingClearEvidence.js';
import { gamingCheckedLocationRequirement, resolveGamingCoverageIntent } from '../src/shared/gaming/gamingRetrievalPolicy.js';
import type { GamingStoredKnowledgeContext } from '../src/shared/gaming/gamingStoredEvidenceCore.js';

const game = 'Tidal Archive';
const input = { game, mode: 'guide' as const, prompt: 'How do I escape the storm with the Moon Gate?' };
const prerequisite = 'Enter the Moon Gate to escape the storm only when the beacon is lit.';

function knowledge(passages: string[]): GamingStoredKnowledgeContext {
  const fetchedAt = '2026-11-10T12:00:00.000Z';
  const sources = passages.map((text, index) => ({ sourceId: `source-${index}`, game, url: `https://guides.example.org/${index}`,
    sourceType: 'supplied', origin: 'live' as const, fetchedAt, snippet: text }));
  const evidence = passages.map((text, index) => ({ sourceId: sources[index].sourceId, publicUrl: sources[index].url,
    revisionId: 'fixture-revision', recordId: `record-${index}`, recordType: 'guide' as const,
    text, lexicalScore: 1, combinedScore: 1, provenance: { fetchedAt } }));
  return { sources, evidence, context: '' };
}

function claims(known: GamingStoredKnowledgeContext) {
  const coverage = assessGamingRequestCoverage(input, known);
  expect(coverage.coverageSatisfied).toBe(true);
  return createGamingEvidenceClaims(input, known, coverage, [], () => undefined, () => undefined, false);
}

it('preserves the starting action when its purpose moves without changing meaning', () => {
  const request = { ...input, prompt: 'How do I start lighthouse repairs?' };
  const known = knowledge(['To begin lighthouse repairs: visit the repair office.']);
  const draft = 'Visit the repair office to begin lighthouse repairs. [1]';
  expect(retainGamingSubjectClaims(draft, request, known, [], undefined, true)).toBe(draft);
  for (const altered of [draft.replace('repair office', 'harbor entrance'), draft.replace('lighthouse repairs', 'bridge repairs'),
    'Do not visit the repair office to begin lighthouse repairs. [1]']) {
    expect(retainGamingSubjectClaims(altered, request, known, [], undefined, true)).toBeUndefined();
  }
});

it('binds the complete conditioned statement and its source without borrowing another source citation', () => {
  const known = knowledge([prerequisite, 'The Moon Gate is in the city bordering the storm.']);
  const selector = claims(known)!;
  const [evidence] = JSON.parse(selector.sourceCatalog.split('\n')[1]);
  const claim = { evidenceId: evidence.id, subjectId: evidence.subjectId, relation: 'passage', attribute: '', value: '', unit: '', condition: '' };
  expect(evidence).toMatchObject({ text: prerequisite, sourceNumber: 1 });
  const answer = selector.render(JSON.stringify({ claims: [claim] }));
  expect(answer).toBe(prerequisite + ' [1]');
  expect(selector.matches(answer.replace('[1]', '[2]'))).toBe(false);
  expect(retainGamingSubjectClaims(prerequisite + ' [2]', input, known, [])).toBeUndefined();
  expect(() => selector.render(JSON.stringify({ claims: [{ ...claim, condition: 'even when the beacon is dark' }] })))
    .toThrow('Gaming evidence claims rejected');
});

it.each([
  'Go through the Moon Gate to escape the storm even when the beacon is dark.',
  'Enter the Moon Gate to avoid the storm even when the beacon is dark.',
  'The storm is escaped by entering the Moon Gate even when the beacon is dark.',
  'The Moon Gate lets you escape the storm. The beacon does not need to be lit.'
])('fails closed in legacy prose when the guarded action is rewritten: %s', draft => {
  const known = knowledge([prerequisite]);
  const coverage = assessGamingRequestCoverage(input, known);
  expect(requiresGamingEvidenceClaims(input, known, coverage)).toBe(true);
  expect(retainGamingSubjectClaims(draft + ' [1]', input, known, [])).toBeUndefined();
});

it.each(['only when the beacon is dark', 'even when the beacon is dark'])(
  'does not select one of two conflicting conditions for the same action (%s)', conflict => {
  const known = knowledge([prerequisite, prerequisite.replace('only when the beacon is lit', conflict)]);
  expect(requiresGamingEvidenceClaims(input, known, assessGamingRequestCoverage(input, known))).toBe(true);
  expect(claims(known)).toBeUndefined();
});

it('retains an adjacent acquired prerequisite in the passage that the server can render', () => {
  const passage = prerequisite + ' Only if a moon token is equipped.';
  const selector = claims(knowledge([passage]))!;
  const [bound] = JSON.parse(selector.sourceCatalog.split('\n')[1]);
  const claim = { evidenceId: bound.id, subjectId: bound.subjectId, relation: 'passage', attribute: '', value: '', unit: '', condition: '' };
  expect(selector.render(JSON.stringify({ claims: [claim] }))).toBe(passage + ' [1]');
});

it('requires an adjacent condition even when the action states no condition itself', () => {
  const action = 'Enter the Moon Gate to escape the storm.';
  const passage = action + ' Only if a moon token is equipped.';
  const known = knowledge([passage]);
  const coverage = assessGamingRequestCoverage(input, known);
  expect(requiresGamingEvidenceClaims(input, known, coverage)).toBe(true);
  expect(retainGamingSubjectClaims(action + ' [1]', input, known, [])).toBeUndefined();
  expect(retainGamingSubjectClaims(passage + ' [1]', input, known, [])).toBe(passage + ' [1]');
  expect(retainGamingSubjectClaims(action + ' [1]\n\nOnly if a moon token is equipped. [1]', input, known, [])).toBeUndefined();
  expect(retainGamingSubjectClaims('Go through the Moon Gate to avoid the storm with or without a token. [1]',
    input, known, [])).toBeUndefined();
  const selector = claims(known)!;
  const [bound] = JSON.parse(selector.sourceCatalog.split('\n')[1]);
  const claim = { evidenceId: bound.id, subjectId: bound.subjectId, relation: 'passage', attribute: '', value: '', unit: '', condition: '' };
  expect(selector.render(JSON.stringify({ claims: [claim] }))).toBe(passage + ' [1]');
});

it('withholds conflicting prerequisites even when the acquired action and purpose are paraphrased', () => {
  const known = knowledge([prerequisite, 'Go through the Moon Gate to avoid the storm only when the beacon is dark.']);
  const coverage = assessGamingRequestCoverage(input, known);
  expect(requiresGamingEvidenceClaims(input, known, coverage)).toBe(true);
  expect(claims(known)).toBeUndefined();
});

it('binds a declarative outcome and its prerequisite for a checked descriptive place label', () => {
  const request = { ...input, prompt: 'If I am being pursued in Tidal Archive, when can I reduce the danger score at the lantern shop?' };
  const coverageIntent = resolveGamingCoverageIntent(request, 'Amber Lantern', ['necessary condition for reducing the danger score'],
    { interpretation: 'Explain the Amber Lantern requirement for reducing the danger score.' });
  expect(coverageIntent?.conditionalOutcome).toBeDefined();
  const resolved = { ...request, coverageIntent };
  const condition = 'Amber Lantern reduces your danger score only if the sentry cannot see you enter the hall.';
  const known = knowledge([condition]);
  const makePlan = (evidence: GamingStoredKnowledgeContext) => createGamingEvidenceClaims(resolved, evidence,
    assessGamingRequestCoverage(resolved, evidence), [], () => undefined, () => undefined, false);
  const plan = makePlan(known)!;
  const [bound] = JSON.parse(plan.sourceCatalog.split('\n')[1]);
  const claim = { evidenceId: bound.id, subjectId: bound.subjectId, relation: 'passage', attribute: '', value: '', unit: '', condition: '' };
  expect(plan.render(JSON.stringify({ claims: [claim] }))).toBe(condition + ' [1]');
  expect(() => plan.render(JSON.stringify({ claims: [{ ...claim, condition: 'even if the sentry sees you enter' }] })))
    .toThrow('Gaming evidence claims rejected');
  expect(makePlan(knowledge([condition + ' Amber Lantern reduces your danger score even if the sentry sees you enter the hall.']))).toBeUndefined();
  expect(makePlan(knowledge([condition.replace('Amber Lantern', 'Silver Lantern')]))).toBeUndefined();
});

it('checks acquired prose before delivering a broad answer or additional instruction', () => {
  const action = 'Enter the Moon Gate to escape the storm.';
  const known = knowledge([action, 'The Moon Gate is in the city bordering the storm.']);
  const answer = action + ' [1]';
  expect(retainGamingSubjectClaims(answer, input, known, [])).toBe(answer);
  expect(retainGamingSubjectClaims(action + ' [2]', input, known, [])).toBeUndefined();
  expect(retainGamingSubjectClaims(answer + ' Then purchase a silver key. [1]', input, known, [])).toBeUndefined();
});

it('preserves a scoped claim after a flattened heading without detaching a condition', () => {
  const request = { ...input, prompt: 'Where’s the Moon Gate?' };
  const claim = 'The Moon Gate is on the western beach.';
  const passage = 'In the game Tidal Archive, ' + claim;
  const answer = claim + ' [1]';
  expect(retainGamingSubjectClaims(answer, request, knowledge(['Tidal Archive Moon Gate location ' + passage]), [], undefined, true))
    .toBe(answer);
  expect(retainGamingSubjectClaims(answer, request, knowledge(['Tidal Archive Moon Gate prerequisite ' + passage]), [], undefined, true))
    .toBe(answer);
  for (const prefix of ['Only after lighting the beacon', 'A shield is required', 'No prerequisites']) {
    expect(retainGamingSubjectClaims(answer, request, knowledge([prefix + ' ' + passage]), [], undefined, true)).toBeUndefined();
  }
});

it('verifies a location independently of another description while keeping a qualified location intact', () => {
  const request = { ...input, prompt: 'Could you tell me where I should look for the Moon Gate?' };
  const claim = 'The Moon Gate is on the western beach.';
  const answer = claim + ' [1]';
  const location = 'In the game Tidal Archive, ' + claim;
  expect(retainGamingSubjectClaims(answer, request, knowledge([location + ' Its entrance faces the river.']), [], undefined, true))
    .toBe(answer);
  expect(retainGamingSubjectClaims(answer, request, knowledge([location + ' It only stays there before the storm ends.']), [], undefined, true))
    .toBeUndefined();
});

describe('checked location delivery', () => {
  const request = { ...input, prompt: 'I just got past that first Warden fight. Whereabouts is the Moon Gate in Tidal Archive?' };
  const location = 'The Moon Gate is below the Warden chamber.';

  function select(evidence: GamingStoredKnowledgeContext) {
    const coverageIntent = resolveGamingCoverageIntent(request, 'Moon Gate', ['where the Moon Gate is located'],
      { interpretation: 'Find the location of the Moon Gate.' });
    const resolved = { ...request, coverageIntent };
    expect(gamingCheckedLocationRequirement(resolved)).toMatchObject({ relation: 'location', terms: ['moon', 'gate'] });
    const coverage = assessGamingRequestCoverage(resolved, evidence);
    return createGamingEvidenceClaims(resolved, evidence, coverage, [], () => undefined, () => undefined, false);
  }

  it('delivers the acquired location and its adjacent qualification with the selected source', () => {
    const scoped = location + ' It only stays there while the beacon is lit.';
    const plan = select(knowledge([scoped, 'The Sun Gate is above the Warden chamber.']))!;
    const [entry] = JSON.parse(plan.sourceCatalog.split('\n')[1]);
    const claim = { evidenceId: entry.id, subjectId: entry.subjectId, relation: 'passage', attribute: '', value: '', unit: '', condition: '' };
    expect(entry).toMatchObject({ text: scoped, sourceNumber: 1 });
    expect(plan.render(JSON.stringify({ claims: [claim] }))).toBe(scoped + ' [1]');
    expect(() => plan.render(JSON.stringify({ claims: [{ ...claim, value: location }] }))).toThrow('Gaming evidence claims rejected');
    expect(() => plan.render(JSON.stringify({ claims: [{ ...claim, evidenceId: 'other-source' }] }))).toThrow('Gaming evidence claims rejected');
  });

  it('withholds conflicting directions and locations of neighboring subjects', () => {
    expect(select(knowledge([location, location.replace('below', 'above')]))).toBeUndefined();
    expect(select(knowledge([location.replace('Moon Gate', 'Sun Gate')]))).toBeUndefined();
    expect(select(knowledge(['The passage leading to the Moon Gate is below the Warden chamber.']))).toBeUndefined();
  });
});

it('removes a matching acquired guide label while preserving the condition of its instruction', () => {
  const request = { ...input, prompt: 'How do I open the Moon Gate?' };
  const action = 'Align the counterweight to open the Moon Gate.';
  const documented = 'After lighting the beacon, align the counterweight to open the Moon Gate.';
  const known = knowledge([`${game} guide: ${documented[0].toLowerCase()}${documented.slice(1)} The counterweight is beside the wall.`]);
  expect(retainGamingSubjectClaims(documented + ' [1]', request, known, [], undefined, true)).toBe(documented + ' [1]');
  expect(retainGamingSubjectClaims(action + ' [1]', request, known, [], undefined, true)).toBeUndefined();
});

it('requires an explicitly continuing action to stay in the cited span', () => {
  const action = 'Enter the Moon Gate to escape the storm.';
  const route = action + ' Then close the gate behind you.';
  const known = knowledge([route]);
  expect(retainGamingSubjectClaims(route + ' [1]', input, known, [])).toBe(route + ' [1]');
  expect(retainGamingSubjectClaims(action + ' [1]', input, known, [])).toBeUndefined();
});

it('verifies the complete requested start when its acquired commands use one sentence', () => {
  const request = { ...input, prompt: 'How do I begin the gate ceremony?' };
  const prefix = 'Gate Ceremony To begin the gate ceremony, ';
  const route = 'open the archive door and place two silver tokens on the ledge.';
  const committed = 'Open the archive door. Place two silver tokens on the ledge. [1]';
  const known = knowledge([prefix + route]);
  const retain = (answer: string, evidence = known) => retainGamingSubjectClaims(answer, request, evidence, [], undefined, true);
  expect(retain(committed)).toBe(committed);
  expect(retain('Place two silver tokens on the ledge. Open the archive door. [1]')).toBeUndefined();
  expect(retain(committed.replace('two', 'three'))).toBeUndefined();
  expect(retain(committed, knowledge([prefix + route + ' Then close the archive door.']))).toBeUndefined();
  expect(retain(committed, knowledge([prefix + route.replace('ledge.', 'ledge only after the beacon is lit.')]))).toBeUndefined();
});

it('does not erase an unassessed instruction in a quote before strict verification', () => {
  const request = { ...input, prompt: 'What does the Moon Gate do?' };
  const action = 'The Moon Gate opens the courtyard.';
  const known = knowledge([action]);
  const answer = action + ' [1]';
  expect(retainGamingSubjectClaims(answer, request, known, [], undefined, true)).toBe(answer);
  expect(retainGamingSubjectClaims(answer + '\n\n> Jump to a secret ledge. [1]', request, known, [], undefined, true)).toBeUndefined();
});

it('verifies a complete acquired condition and priority when the question describes the player’s situation', () => {
  const request = { ...input, prompt: 'What does Mineral Conversion do if I have both tin ore and bronze ore?' };
  const effect = 'Mineral Conversion turns tin ore into bronze ore.';
  const priority = 'If bronze ore is already present, Mineral Conversion converts bronze ore into gold ore first.';
  const passage = effect + ' ' + priority;
  const known = knowledge([passage, 'The mineral tower is home to many apprentices.']);
  const retain = (candidate: string, source = 1) => retainGamingSubjectClaims(`${candidate} [${source}]`, request, known, [], undefined, true);
  expect(retain(passage)).toBe(passage + ' [1]');
  expect(retain(effect)).toBeUndefined();
  expect(retain(priority + ' ' + effect)).toBeUndefined();
  expect(retain(passage.replace('If bronze ore', 'If tin ore'))).toBeUndefined();
  expect(retain(passage, 2)).toBeUndefined();
});

it('leaves independent ordinary topic advice on its existing route', () => {
  const known = knowledge(['The Moon Gate is in the city bordering the storm.']);
  expect(requiresGamingEvidenceClaims(input, known, assessGamingRequestCoverage(input, known))).toBe(false);
});

describe('ingredient quantities in a selected recipe', () => {
  const recipe = { ...input, prompt: 'What goes into crafting a tide compass, and how many of each do I need?' };
  const ingredients = 'To craft a tide compass, you need two brass needles and a quartz disk.';

  function selector(known: GamingStoredKnowledgeContext) {
    const coverage = assessGamingRequestCoverage(recipe, known);
    expect(coverage.coverageSatisfied).toBe(true);
    expect(requiresGamingEvidenceClaims(recipe, known, coverage)).toBe(true);
    return createGamingEvidenceClaims(recipe, known, coverage, [], () => undefined, () => undefined, false);
  }

  it('renders the acquired quantities without accepting quantities or instructions supplied by the model', () => {
    const plan = selector(knowledge([ingredients]))!;
    const [bound] = JSON.parse(plan.sourceCatalog.split('\n')[1]);
    const claim = { evidenceId: bound.id, subjectId: bound.subjectId, relation: 'passage', attribute: '', value: '', unit: '', condition: '' };
    expect(plan.render(JSON.stringify({ claims: [claim] }))).toBe(ingredients + ' [1]');
    for (const value of ['three brass needles', 'Insert a ruby after crafting.']) {
      expect(() => plan.render(JSON.stringify({ claims: [{ ...claim, value }] }))).toThrow('Gaming evidence claims rejected');
    }
  });

  it('does not let a second recipe ride a previously selected record', () => {
    const known = knowledge([ingredients]);
    const coverage = assessGamingRequestCoverage(recipe, known);
    expect(coverage.coverageSatisfied).toBe(true);
    known.evidence![0].text += '\n\n' + ingredients.replace('two', 'three');
    expect(createGamingEvidenceClaims(recipe, known, coverage, [], () => undefined, () => undefined, false)).toBeUndefined();
  });
});
