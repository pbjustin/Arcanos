import { assessGamingClearEvidence, assessGamingRequestCoverage } from '../src/shared/gaming/gamingClearEvidence.js';
import { assessGamingAnswerCoverage, checkGamingAnswerIntegrity, createGamingEvidenceClaims, createGamingProseCitations, gamingAnswerCoversRequest, hasGamingAnswerClaimCoverage,
  retainGamingSubjectClaims } from '../src/services/gamingAnswerIntegrity.js';
import { buildGamingRequestRequirements, buildGamingRetrievalTerms, gamingGuideOverviewFacts, gamingTermCoverage, resolveGamingCoverageIntent, scopeGamingEvidenceParagraphs } from '../src/shared/gaming/gamingRetrievalPolicy.js';
import { selectStoredGamingEvidence, type GamingStoredKnowledgeContext } from '../src/shared/gaming/gamingStoredEvidenceCore.js';
import type { GamingEvidenceUnit } from '../src/shared/gaming/gamingEvidenceUnits.js';
import type { GamingClaimCounts } from '../src/shared/gaming/liveValidationObservation.js';

const game = 'Elden Ring';
const preparation = 'At Church of Elleh in early Elden Ring, what is one safe preparation step before continuing? Avoid spoilers.';
// Synthetic acquired passages exercise coverage only; these are not captured publisher pages.
function knowledge(texts: string[], requestedGame = game): GamingStoredKnowledgeContext {
  const fetchedAt = '2026-10-11T00:00:00.000Z';
  const sources = texts.map((text, index) => ({ sourceId: `candidate-${index}`, game: requestedGame,
    url: `https://guides.example.org/ordinary-${index}`, sourceType: 'supplied', origin: 'live' as const, fetchedAt, snippet: text }));
  return { context: texts.join('\n\n'), sources, evidence: texts.map((text, index) => ({
    sourceId: sources[index].sourceId, revisionId: `revision-${index}`, recordId: `record-${index}`, recordType: 'guide',
    publicUrl: sources[index].url, text, lexicalScore: 1, combinedScore: 1, provenance: { fetchedAt }
  })) };
}


describe('evidence-bound delivery safeguards', () => {
  it('requires the citation that supplies the condition for an action and its purpose', () => {
    const input = { game: 'Tidal Archive', mode: 'guide' as const, prompt: 'How do I escape the storm with the Moon Gate?' };
    const claim = 'Enter the Moon Gate to escape the storm only when the beacon is lit.';
    const data = knowledge([claim, 'The Moon Gate is in the city that borders the storm. The lighthouse keeps the beacon lit.'], input.game);
    const coverage = assessGamingRequestCoverage(input, data);
    expect(coverage.coverageSatisfied).toBe(true);
    expect(assessGamingAnswerCoverage(claim + ' [1]', input, data, coverage))
      .toEqual([expect.objectContaining({ accepted: true, evidenceIds: ['record-0'], reason: 'COVERED' })]);
    for (const citation of ['[2]', '[1, 2]']) {
      expect(assessGamingAnswerCoverage(claim + ' ' + citation, input, data, coverage))
        .toEqual([expect.objectContaining({ accepted: false, reason: 'CITATION_MISMATCH' })]);
    }
  });

  const request = { game: 'Tidal Archive', mode: 'guide' as const, prompt: 'Explain Night Circuit.' };
  const text = 'Night Circuit has eight stages. It uses a separate timer for each stage.';
  const overview = [
    'Night Circuit uses the difficulty setting called Master for the whole journey.',
    'Night Circuit requires an active subscription and a newly created Circuit character.',
    'Night Circuit lets players track stages and objectives in the Legacy Window (Y).',
    'Night Circuit rewards include a trophy, a mount, and a banner when the entire Night Circuit is complete.'
  ].join(' ');
  const plan = (data: GamingStoredKnowledgeContext, requiredSourceIds: string[] = [],
    input: Parameters<typeof createGamingEvidenceClaims>[0] = request, sourceScoped = false) => {
    const traces: GamingClaimCounts[] = [];
    const selector = createGamingEvidenceClaims(input, data, assessGamingRequestCoverage(input, data), requiredSourceIds,
      () => undefined, counts => traces.push(counts), sourceScoped, sourceScoped);
    expect(selector).toBeDefined();
    const rows = JSON.parse(selector!.sourceCatalog.split('\n')[1]) as Array<{ id: string; subjectId: string }>;
    const claims = rows.map(row => ({ evidenceId: row.id, subjectId: row.subjectId,
      relation: 'passage', attribute: '', value: '', unit: '', condition: '' }));
    return { selector: selector!, traces, claims };
  };

  it('binds a broad qualified gameplay overview to intact relevant source passages', () => {
    const input = { game: 'Star Wars: The Old Republic', mode: 'guide' as const, requestedVersion: '8.0',
      prompt: 'All right, let’s test it. Tell me more about Ventures in Star Wars: The Old Republic 8.0.' };
    const gameplay = 'SWTOR Classic Ventures require a new character and begin with a sequence of class objectives on Veteran difficulty.';
    const data = knowledge([gameplay + '\n\nStarships are available after the prologue.'], input.game);
    expect(assessGamingRequestCoverage(input, data)).toMatchObject({ coverageSatisfied: true });
    const { selector, traces, claims } = plan(data, ['candidate-0'], input, true);
    expect(claims).toHaveLength(1);
    expect(selector.render(JSON.stringify({ claims }))).toBe(gameplay + ' [1]');
    expect(traces.at(-1)).toMatchObject({ supported: 1, qualifications: 'preserved' });
    expect(selector.delivery).toBe('VERIFIED');
    expect(() => selector.render(JSON.stringify({ claims: [{ ...claims[0], value: 'eight objectives' }] }))).toThrow();
    expect(() => selector.render(JSON.stringify({ claims: [{ ...claims[0], evidenceId: 'another-guide' }] }))).toThrow();
    expect(() => selector.render('Guide published on November 23, 2026. ' + gameplay + ' [1]')).toThrow();
  });

  it('refuses a qualified passage catalog built from title or location mentions for a mechanic question', () => {
    const input = { ...request, prompt: 'What does the Prism Ward do?' };
    const data = knowledge(['Prism Ward is at the west end of the archive.'], input.game);
    expect(createGamingEvidenceClaims(input, data, assessGamingRequestCoverage(input, data), [],
      () => undefined, () => undefined, true, true)).toBeUndefined();
  });

  it('keeps adjacent prerequisites and warnings on a qualified overview passage', () => {
    const input = { ...request, prompt: 'Tell me more about Circuits.' };
    const prerequisite = 'An active subscription is required before creating a character.';
    const gameplay = 'Circuits begin with a sequence of class objectives on Expert difficulty.';
    const warning = 'They can only be started on a new character.';
    const { selector, claims } = plan(knowledge([[prerequisite, gameplay, warning].join('\n\n')], input.game), [], input, true);
    expect(selector.render(JSON.stringify({ claims }))).toBe([prerequisite, gameplay, warning].join(' ') + ' [1]');
  });

  it('keeps acquired source date labels out of the qualified gameplay catalog', () => {
    const input = { ...request, prompt: 'Tell me more about Circuits.' };
    const gameplay = 'Circuits begin with a sequence of class objectives on Expert difficulty.';
    const data = knowledge(['Source updated at: 2024-04-15. ' + gameplay], input.game);
    const { selector, claims } = plan(data, [], input, true);
    expect(selector.render(JSON.stringify({ claims }))).toBe(gameplay + ' [1]');
  });

  it('preserves material conflicts between known facts on a qualified request', () => {
    const input = { ...request, requestedVersion: '8.0' };
    const { selector, claims, traces } = plan(knowledge([text, 'Night Circuit has five stages.'], input.game), [], input, true);
    expect(() => selector.render(JSON.stringify({ claims }))).toThrow();
    expect(traces.at(-1)).toMatchObject({ contradicted: 1, substantiveContentSurvived: false });
  });

  it('accepts a semantically equivalent supported count without dropping its condition', () => {
    const input = { ...request, prompt: 'How many stages does Night Circuit have?' };
    const gameplay = 'Night Circuit has eight stages if the silver gate is open.';
    const { selector, claims } = plan(knowledge([gameplay], input.game), [], input, true);
    const count = { ...claims[0], relation: 'count', value: '8', unit: 'stages', condition: 'if the silver gate is open' };
    expect(selector.render(JSON.stringify({ claims: [count] }))).toBe(gameplay + ' [1]');
    for (const unsupported of [{ ...count, value: '9' }, { ...count, condition: '' }]) {
      expect(() => selector.render(JSON.stringify({ claims: [unsupported] }))).toThrow();
    }
  });

  it('requires the exact trusted qualification and disallows independent assertions about date and release compatibility', () => {
    const notice = 'Source [1] was last updated on 2026-10-11. Compatibility with game version 8.0 has not been independently verified.';
    const data = knowledge([text], request.game);
    const check = (answer: string) => checkGamingAnswerIntegrity({ answer, prompt: request.prompt, knowledge: data, advisory: false,
      leadingQualifications: [notice], sourceScopedNotice: notice, requireCitation: true });
    const gameplay = text + ' [1]';
    expect(check(notice + '\n\n' + gameplay)).toBeUndefined();
    expect(check(notice.replace('2026-10-11', '2026-10-12') + '\n\n' + gameplay)).toBe('FRESHNESS_WARNING_REQUIRED');
    expect(check(gameplay)).toBe('FRESHNESS_WARNING_REQUIRED');
    expect(check(notice + '\n\n' + gameplay + '\n\nThe guide was published on 2026-10-12.')).toBe('UNSUPPORTED_CURRENTNESS_CLAIM');
    expect(check(notice + '\n\n' + gameplay + '\n\nThis setup works in 8.0.')).toBe('UNSUPPORTED_CURRENTNESS_CLAIM');
    expect(check(notice + '\n\n' + gameplay.replace('[1]', '[2]'))).toBe('CITATION_NOT_FOUND');
  });

  it.each(['It has five stages.', 'It does not have eight stages.'])('rejects a conflicting count in the same passage: %s', conflict => {
    const data = knowledge(['Night Circuit has eight stages. ' + conflict], request.game);
    const { selector, traces, claims } = plan(data);
    expect(claims).toHaveLength(1);
    expect(() => selector.render(JSON.stringify({ claims }))).toThrow('Gaming evidence claims rejected');
    expect(traces[0]).toMatchObject({ supported: 0, contradicted: 1, substantiveContentSurvived: false });
  });

  it.each([false, true])('rejects duplicate binding keys with a malformed sibling: %s', malformedSibling => {
    const { selector, traces, claims } = plan(knowledge([text], request.game));
    const invalid = JSON.stringify({ claims: malformedSibling ? [...claims, {}] : claims })
      .replace('"evidenceId":', '"evidenceId":"fabricated","evidenceId":');
    expect(() => selector.render(invalid)).toThrow('Gaming evidence claims rejected');
    expect(traces[0]).toMatchObject({ supported: 0, notAssessed: 1, substantiveContentSurvived: false });
  });

  it('continues to retain an independent binding beside an unambiguous malformed row', () => {
    const { selector, traces, claims } = plan(knowledge([text], request.game));
    const answer = selector.render(JSON.stringify({ claims: [...claims, {}] }));
    expect(answer).toContain(text + ' [1]');
    expect(answer).toContain('Some details could not be verified');
    expect(selector.delivery).toBe('PARTIAL');
    expect(traces[0]).toMatchObject({ supported: 1, notAssessed: 1, substantiveContentSurvived: true });
  });

  it('requires a count of the requested unit in the delivered passage', () => {
    const input = { ...request, prompt: 'How many stages does Night Circuit have?' };
    const data = knowledge(['Night Circuit has a stage timer. It has two routes.', 'Night Circuit has six stages.'], input.game);
    const { selector, traces, claims } = plan(data, [], input);
    expect(claims).toHaveLength(1);
    const wrongUnit = { ...claims[0], relation: 'count', value: '6', unit: 'routes' };
    expect(() => selector.render(JSON.stringify({ claims: [wrongUnit] }))).toThrow('Gaming evidence claims rejected');
    expect(traces[0]).toMatchObject({ coverageGaps: 1, substantiveContentSurvived: false });
    expect(selector.render(JSON.stringify({ claims }))).toBe('Night Circuit has six stages. [2]');
  });

  it.each([
    ['stages', 'Night Circuit has six stages. It uses a separate timer for each stage.'],
    ['levels', 'Night Circuit contains six levels. It uses a separate timer for each level.'],
    ['rounds', 'Night Circuit has six rounds and awards a reward for each completed round.']
  ])('selects a complete count of %s over the shorter mention of that unit', (unit, counted) => {
    const input = { ...request, prompt: `How many ${unit} does Night Circuit have?` };
    const mention = `Night Circuit has a ${unit.slice(0, -1)} timer. It has two routes.`;
    const records = [mention, counted].map((text, index) => ({ recordId: `count-${index}`, recordType: 'guide' as const,
      title: null, searchText: text, normalized: { text }, sourceId: 's', publicUrl: 'https://guides.example.org/guide',
      sourceType: 'supplied', revisionId: 'revision', fetchedAt: new Date(0), publishedAt: null, provenance: {}, relevance: 1 }));
    const selected = selectStoredGamingEvidence(records, { ...input, requireRequestCoverage: true },
      { chunkChars: 900, maxChunks: 2, maxSources: 1, maxContextChars: 5_000, structuredEvidenceChars: 8_000 },
      undefined, assessGamingRequestCoverage);
    expect(selected.map(item => item.evidence.recordId)).toEqual(['count-1']);
    expect(assessGamingRequestCoverage(input, knowledge([mention], input.game)).coverageSatisfied).toBe(false);
    expect(assessGamingRequestCoverage(request, knowledge([mention], input.game)).coverageSatisfied).toBe(true);
  });

  it('keeps release scope and conditions on the count selected by CLEAR', () => {
    const input = { ...request, prompt: 'How many stages does Night Circuit have?', requestedVersion: '8.0' };
    const eligible = 'Night Circuit has six stages if the silver gate is open.';
    const data = knowledge(['Night Circuit has nine stages.', eligible], input.game);
    data.evidence![0].headingPath = ['Game Update 8.1'];
    data.evidence![1].headingPath = ['Game Update 8.0'];
    const { selector, claims } = plan(data, [], input);
    expect(assessGamingRequestCoverage(input, data).requirementSupport[0].evidenceIds).toEqual(['record-1']);
    expect(selector.render(JSON.stringify({ claims }))).toBe(`In Game Update 8.0, ${eligible} [2]`);
  });

  it('requires a matching unit and release for a count in a structured mechanic row', () => {
    const input = { ...request, prompt: 'How many stages does Night Circuit have?', requestedVersion: '8.0' };
    const data = knowledge(['Night Circuit has a stage timer.', 'Night Circuit has six stages.', 'Night Circuit has nine stages.'], input.game);
    const values = ['Has a stage timer.', 'Has six stages.', 'Has nine stages.'];
    for (const [index, evidence] of data.evidence!.entries()) {
      evidence.headingPath = [index === 2 ? 'Game Update 8.1' : 'Game Update 8.0'];
      evidence.evidenceUnits = [{ id: `count-unit-${index}`, kind: 'table_row', text: evidence.text,
        fields: [{ label: 'Mechanic', value: 'Night Circuit' }, { label: 'Value', value: values[index] }],
        context: { scope: 'Night Circuit' }, provenance: { sourceUrl: evidence.publicUrl, strategy: 'html_table',
          policyVersion: 'gaming-evidence-units/v1', locator: `table[0]/tr[${index}]`, representation: 'html_dom' },
        integrity: { status: 'complete', reasons: [] } }];
    }
    const coverage = assessGamingRequestCoverage(input, data);
    expect(coverage.requirementUnitSupport?.[0].evidenceUnitIds).toEqual(['count-unit-1']);
    const { selector, claims } = plan(data, [], input);
    expect(selector.render(JSON.stringify({ claims }))).toBe('Night Circuit has six stages. [2]');
  });

  it('binds literal overview mechanics to each selected source that actually supports them', () => {
    const input = { ...request, prompt: 'Tell me more about Circuits in Tidal Archive.' };
    const mechanic = 'Players join Circuits by creating a new Circuit character.';
    const progression = 'Circuits use a separate timer for each objective.';
    const data = knowledge([mechanic, progression], input.game);
    const coverage = assessGamingRequestCoverage(input, data);
    expect(coverage).toMatchObject({ coverageSatisfied: true, requirementSupport: [{ evidenceIds: ['record-0', 'record-1'] }] });
    const binding = createGamingProseCitations(input, data, () => undefined, true);
    expect(binding).toBeDefined();
    const catalog = JSON.parse(binding!.sourceCatalog.split('\n')[1]) as { id: string }[];
    const bind = (ids: string[]) => binding!.render(JSON.stringify({ blocks: [{ text: mechanic, sourceIds: ids }] }));
    expect(retainGamingSubjectClaims(bind([catalog[0].id]), input, data, [], undefined, true)).toBe(mechanic + ' [1]');
    for (const ids of [[catalog[1].id], catalog.map(row => row.id)]) {
      const answer = bind(ids);
      expect(assessGamingAnswerCoverage(answer, input, data, coverage, undefined, undefined, [], undefined, true))
        .toEqual([expect.objectContaining({ accepted: false, reason: 'CITATION_MISMATCH' })]);
      expect(retainGamingSubjectClaims(answer, input, data, [], undefined, true)).toBeUndefined();
    }
  });

  it('uses the complete structured citation group for its own paragraph only', () => {
    const input = { game: 'Elden Ring', mode: 'guide' as const, prompt: 'What are Sites of Grace used for?' };
    const text = 'Sites of Grace can restore health. Sites of Grace can refill flasks.';
    const data = knowledge([text, text], input.game);
    const binding = createGamingProseCitations(input, data, () => undefined);
    expect(binding).toBeDefined();
    const catalog = JSON.parse(binding!.sourceCatalog.split('\n')[1]) as { id: string }[];
    const render = (block: string) => binding!.render(JSON.stringify({ blocks: [{ text: block, sourceIds: catalog.map(row => row.id) }] }));
    const answer = render(text);
    const coverage = assessGamingRequestCoverage(input, data);
    expect(assessGamingAnswerCoverage(answer, input, data, coverage, undefined, undefined, [], undefined, true))
      .toEqual([expect.objectContaining({ accepted: true })]);
    expect(retainGamingSubjectClaims(answer, input, data, [], undefined, true)).toBe(text + ' [1, 2]');
    expect(retainGamingSubjectClaims('Sites of Grace can restore health.\n\nSites of Grace can refill flasks. [1, 2]',
      input, data, [], undefined, true)).toBeUndefined();
    expect(assessGamingAnswerCoverage(text + ' [1, 2]', input, data, coverage))
      .toEqual([expect.objectContaining({ accepted: false, reason: 'CITATION_MISMATCH' })]);
  });

  it('requires explicitly selected sources in delivery and invalidates approval on revision drift', () => {
    const data = knowledge([text, 'Night Circuit has timed objectives. Its objectives use a visible timer.'], request.game);
    const { selector, claims, traces } = plan(data, ['candidate-1']);
    expect(claims).toHaveLength(2);
    expect(() => selector.render(JSON.stringify({ claims: claims.slice(0, 1) }))).toThrow('Gaming evidence claims rejected');
    expect(traces[0]).toMatchObject({ supported: 1, coverageGaps: 1, substantiveContentSurvived: false });
    const delivered = selector.render(JSON.stringify({ claims }));
    expect(delivered).toContain('[2]');
    expect(selector.matches(delivered)).toBe(true);
    data.evidence![1].revisionId = 'changed-revision';
    expect(selector.matches(delivered)).toBe(false);
  });

  it('keeps approved optional and required source excerpts in an overview', () => {
    expect(gamingGuideOverviewFacts(overview, ['night', 'circuit']).map(fact => fact.kind)).toEqual(['difficulty', 'entry', 'tracking', 'rewards']);
    const requiredGuide = 'Night Circuit has timed objectives. Its objectives use a visible timer.';
    const data = knowledge([overview + ' ' + text, requiredGuide], request.game);
    const normal = plan(data);
    const synthesized = normal.selector.render(JSON.stringify({ claims: normal.claims }));
    expect(synthesized).toContain('**Difficulty:**');
    expect(synthesized).toContain(requiredGuide + ' [2]');

    const required = plan(data, ['candidate-1']);
    const result = required.selector.render(JSON.stringify({ claims: required.claims }));
    expect(result).toContain(requiredGuide + ' [2]');
    expect(required.selector.matches(result)).toBe(true);
  });

  it('does not turn incomplete category labels into an exhaustive overview list', () => {
    const progression = 'Night Circuit has eight stages. There are three primary categories: Sprint - Race the clock. '
      + 'Endurance - Finish every lap.';
    const deliver = (details: string) => {
      const { selector, claims } = plan(knowledge([overview + ' ' + details], request.game));
      return selector.render(JSON.stringify({ claims }));
    };
    const complete = deliver(progression + ' Drift - Earn points on turns.');
    expect(complete).toContain('**Difficulty:**');
    expect(complete).toContain(progression + ' Drift - Earn points on turns.');

    const incomplete = deliver(progression);
    expect(incomplete).toMatch(/(?:eight|8) stages/iu);
    expect(incomplete).toContain(progression);
    expect(incomplete).not.toContain('Drift');
    expect(incomplete).not.toMatch(/Its primary categories are /iu);
  });

  it('separates a confirmed conflict in complete category lists from missing labels', () => {
    const categories = 'Night Circuit has eight stages. There are three primary categories: Sprint - Race the clock. '
      + 'Endurance - Finish every lap. Drift - Earn points on turns.';
    const { selector, traces, claims } = plan(knowledge([
      categories, categories.replace('Drift - Earn points on turns.', 'Precision - Pass every checkpoint.')
    ], request.game));
    expect(claims).toHaveLength(2);
    expect(() => selector.render(JSON.stringify({ claims: claims.slice(0, 1) }))).toThrow('Gaming evidence claims rejected');
    expect(traces[0]).toMatchObject({ contradicted: 1, substantiveContentSurvived: false });
  });

  it('keeps an independent count when two non-exhaustive category lists give different examples', () => {
    const count = 'Night Circuit has eight stages.';
    const examples = (rows: string) => 'Night Circuit primary categories include ' + rows;
    const { selector, traces, claims } = plan(knowledge([
      count,
      examples('Sprint - Race the clock. Endurance - Finish every lap.'),
      examples('Precision - Pass every checkpoint. Drift - Earn points on turns.')
    ], request.game));
    expect(claims).toHaveLength(3);
    expect(selector.render(JSON.stringify({ claims: claims.slice(0, 1) }))).toContain(count + ' [1]');
    expect(traces[0]).toMatchObject({ contradicted: 0, substantiveContentSurvived: true });
  });

  it('withholds conflicting explicit totals even when the category lists are non-exhaustive', () => {
    const count = 'Night Circuit has eight stages.';
    const description = 'primary categories include Sprint - Race the clock. Endurance - Finish every lap.';
    const { selector, traces, claims } = plan(knowledge([
      count,
      `Night Circuit has three ${description}`,
      `Night Circuit has four ${description}`
    ], request.game));
    expect(claims).toHaveLength(3);
    expect(() => selector.render(JSON.stringify({ claims: claims.slice(0, 1) }))).toThrow('Gaming evidence claims rejected');
    expect(traces[0]).toMatchObject({ contradicted: 1, substantiveContentSurvived: false });
  });

  it('keeps overview facts within the release inherited from the stored heading', () => {
    const terms = ['night', 'circuit'];
    expect(gamingGuideOverviewFacts(overview, terms, '8.0', ['Patch 8.0', 'Mode details'])).toHaveLength(4);
    expect(gamingGuideOverviewFacts(overview, terms, '8.0', ['Patch 8.1', 'Mode details'])).toEqual([]);
  });

  it.each([
    'Night Circuit has eight stages. It has eight stages and awards a reward for each completed stage only on flawless runs.',
    'Night Circuit has eight stages and awards a reward for each completed stage. Only flawless runs earn stage rewards.'
  ])('does not drop restrictions on stage rewards from the overview', progression => {
    const { selector, claims } = plan(knowledge([overview + ' ' + progression], request.game));
    const answer = selector.render(JSON.stringify({ claims }));
    expect(answer).toContain('**Difficulty:**');
    expect(answer).toMatch(/(?:eight|8) stages/iu);
    expect(answer).toContain(progression);
    expect(answer).not.toContain('You earn rewards as you complete each stage.');
  });
});

describe('subject ownership in a single verified guide', () => {
  const input = { game: 'Star Wars: The Old Republic', mode: 'guide' as const, requestedVersion: '8.0',
    prompt: 'Tell me more about these expert venture mode in Star Wars Zero Republic 8.0' };
  // Reconstruct the observed boundary with authored prose. No private trace text.
  const tail = 'Exploration - Visit landmarks. Combat - Defeat opponents. General - Learn skills. ';
  const owner = '(Expert Venture progress window) Players progress through Expert Venture across 8 stages and earn rewards. ';
  const list = 'There are 3 primary categories: Exploration - Discover locations. Heroic Missions - Finish missions. '
    + 'High Value Targets - Find rare opponents. Note that categories change in later stages.';
  const bad = 'Expert Venture has eight stages. Its primary categories are Exploration, Combat and General [1].';
  const good = 'Expert Venture has eight stages [1]. Its primary categories are Exploration, Heroic Missions and High Value Targets [1].';
  const entries = 'Exploration, Heroic Missions and High Value Targets';

  it('does not deliver guidance whose factual support could not be assessed on either route', () => {
    const request = { game: 'Tidal Archive', mode: 'guide' as const, prompt: 'Any low-spoiler advice before entering?' };
    const data = knowledge(['Follow the lanterns into the courtyard.'], request.game);
    const draft = 'Follow the lanterns into the courtyard. [1]';
    const decisions = assessGamingAnswerCoverage(draft, request, data, assessGamingRequestCoverage(request, data));
    expect(decisions).toEqual([expect.objectContaining({ accepted: false, reason: 'NOT_ASSESSED' })]);
    expect(hasGamingAnswerClaimCoverage(decisions)).toBe(false);
    expect(hasGamingAnswerClaimCoverage([])).toBe(false);
    // One rule serves the older direct route and the hybrid route.
    for (const hybrid of [false, true]) expect(retainGamingSubjectClaims(draft, request, data, [], undefined, hybrid)).toBeUndefined();
  });

  it.each([
    'Expert Venture has eight progression stages [1].',
    'Expert Venture has 8.00 stages [1].',
    'Expert Venture progresses across eight stages [1].',
    'Expert Venture is an eight-stage progression system [1].',
    `Expert Venture has eight stages and its primary categories are ${entries} [1].`,
    good + ' Categories can change in later stages [1].'
  ])('retains each supported progression detail verbatim: %s', answer => {
    const data = knowledge([owner + list], input.game);
    expect(retainGamingSubjectClaims(answer, input, data, [])).toBe(answer);
  });

  it('binds each progression claim to the cited passage, including later-stage changes', () => {
    const data = knowledge([owner, 'Expert Venture has three primary categories: ' + entries + '. Note that categories change in later stages.'], input.game);
    const coverage = assessGamingRequestCoverage(input, data);
    const count = 'Expert Venture has eight stages [1].';
    const categories = `Expert Venture primary categories are ${entries} [2].`;
    const later = 'Categories can change in later stages [2].';
    const answer = [count, categories, later].join(' ');
    expect(retainGamingSubjectClaims(answer, input, data, [])).toBe(answer);
    for (const wrong of [count.replace('[1]', '[2]'), categories.replace('[2]', '[1]'),
      count + ' ' + later.replace('[2]', '[1]'), count + ' ' + later.replace('can change', 'never change'),
      count + ' ' + later.replace('later stages', 'every stage')]) {
      expect(gamingAnswerCoversRequest(wrong, input, data, coverage)).toBe(false);
    }
    const mixed = [count, 'Expert Venture requires a pass [1].', categories, 'It grants a bonus [2].'].join(' ');
    expect(retainGamingSubjectClaims(mixed, input, data, [])).toBe(count + ' ' + categories);
  });

  it.each(['optional', 'later', 'secondary'])('does not promote %s categories to primary', modifier => {
    const data = knowledge([`Expert Venture has eight stages. Its ${modifier} categories are ${entries}.`], input.game);
    const coverage = assessGamingRequestCoverage(input, data);
    expect(coverage.coverageSatisfied).toBe(true);
    expect(gamingAnswerCoversRequest(good, input, data, coverage)).toBe(false);
  });

  it('does not extend progression matching to altered counts, conditions, units or releases', () => {
    const data = knowledge([owner + list], input.game);
    for (const detail of ['has five progression stages', 'has eight missions', 'has eight stages only for subscribers',
      'might have eight stages', 'has up to eight stages', 'has eight stages in update 8.1',
      `has eight stages and its primary categories are ${entries.replace('Heroic Missions', 'Combat')}`]) {
      expect(retainGamingSubjectClaims('Expert Venture ' + detail + ' [1].', input, data, [])).toBeUndefined();
    }
  });

  it('preserves subject ownership after flattening an adjacent heading pair in a synthetic racing guide', () => {
    const request = { game: 'Forza Horizon 5', mode: 'guide' as const, prompt: 'Explain Night Circuit.' };
    const text = '## Night Circuit\nIt has six stages. Its primary categories are Sprints and Drifts.\n'
      + '## Day Circuit\nIt has nine stages. Its primary categories are Sprints and Jumps.';
    const scoped = scopeGamingEvidenceParagraphs(text, request);
    expect(scoped).not.toMatch(/Day Circuit|nine|Jumps/u);
    const data = knowledge([scoped], request.game);
    const answer = 'Night Circuit has 6 stages and its primary categories are Sprints and Drifts [1].';
    expect(retainGamingSubjectClaims(answer, request, data, [])).toBe(answer);
    for (const wrong of [answer.replace('6', '9'), answer.replace('Drifts', 'Jumps')]) {
      expect(retainGamingSubjectClaims(wrong, request, data, [])).toBeUndefined();
    }
  });

  it('keeps the source limit on changes when the list follows a parenthetical sentence ending', () => {
    const text = 'Players will progress the Expert Venture across 8 stages in total and upon completion receive rewards (see below!) '
      + 'Within each stage players will need to complete objectives which are split into 3 primary categories: '
      + 'Exploration - Discover landmarks. Heroic Missions - Finish missions. High Value Targets - Find enemies. '
      + 'Note that in some stages, these categories will change as players pursue objectives tied to later eras.';
    const data = knowledge([text], input.game);
    const answer = good + ' Categories can change during later stages [1].';
    expect(retainGamingSubjectClaims(answer, input, data, [])).toBe(answer);
    expect(gamingAnswerCoversRequest(answer.replace('can change during later', 'always change in every'),
      input, data, assessGamingRequestCoverage(input, data))).toBe(false);
  });

  it('preserves condition direction and unit identity across grammatical variants', () => {
    const request = { game: 'Tidal Archive', mode: 'guide' as const, prompt: 'Explain Lantern Mode.' };
    const data = knowledge(['Lantern Mode requires two keys if the bridge is raised. It lasts 8 seconds.'], request.game);
    const coverage = assessGamingRequestCoverage(request, data);
    const accepts = (detail: string) => gamingAnswerCoversRequest(detail + ' [1].', request, data, coverage);
    expect(accepts('If the bridge is raised, Lantern Mode needs 2 keys')).toBe(true);
    expect(accepts('Lantern Mode lasts eight secs')).toBe(true);
    for (const claim of ['Lantern Mode requires two keys', 'Lantern Mode lasts eight minutes',
      'Lantern Mode requires two keys unless the bridge is raised', 'Lantern Mode needs two keys if the bridge is lowered',
      'Lantern Mode does not require two keys if the bridge is raised']) expect(accepts(claim)).toBe(false);
  });

  it('does not discard a restriction or transfer a dependent claim to a different subject during retention', () => {
    const data = knowledge([owner + list], input.game);
    const count = 'Expert Venture has eight stages [1].';
    expect(retainGamingSubjectClaims(count + ' Only if you subscribe [1].', input, data, [])).toBeUndefined();
    const mixed = count + ' Classic Venture has five stages [1]. Its primary categories are ' + entries + ' [1].';
    expect(retainGamingSubjectClaims(mixed, input, data, [])).toBe(count);
    expect(retainGamingSubjectClaims('Expert Venture has eight stages [1] and Expert Venture requires a pass [1].',
      input, data, [])).toBe('Expert Venture has eight stages [1]');
  });

  it('does not authorize a count from conditional or contradictory passages, even with a matching source', () => {
    const answer = 'Expert Venture has 8 stages [1].';
    for (const passages of [[owner, 'Expert Venture has five stages.'], ['Expert Venture has eight stages. Only if you subscribe.'],
      [owner, 'Expert Venture does not have eight stages.'], ['Expert Venture has eight stages. But only for subscribers.'],
      ['Expert Venture has eight stages and earns rewards only when a key is equipped.']]) {
      const data = knowledge(passages, input.game);
      expect(gamingAnswerCoversRequest(answer, input, data, assessGamingRequestCoverage(input, data))).toBe(false);
    }
  });

  it('keeps the explicit release of each passage in a multi-version guide', () => {
    const count = 'Expert Venture has eight stages [1].';
    const older = 'In patch 7.0, Expert Venture has five stages.';
    const applicable = 'In update 8.0, Expert Venture has eight stages.';
    expect(assessGamingRequestCoverage(input, knowledge([older], input.game)).coverageSatisfied).toBe(false);
    const text = older + ' ' + applicable;
    expect(scopeGamingEvidenceParagraphs(text, input)).toBe(applicable);
    const data = knowledge([text], input.game);
    expect(retainGamingSubjectClaims(count, input, data, [])).toBe(count);
    expect(retainGamingSubjectClaims(count.replace('eight', 'five'), input, data, [])).toBeUndefined();
  });

  it('does not turn a negated or alternative clause into an unconditional requirement', () => {
    for (const statement of ['has either two stages or four stages and requires a ticket',
      'never has rewards and requires a ticket', 'can have stages and require a ticket']) {
      const data = knowledge(['Expert Venture ' + statement + '.'], input.game);
      expect(retainGamingSubjectClaims('Expert Venture requires a ticket [1].', input, data, [])).toBeUndefined();
    }
  });

  it('keeps limits after the last label and rejects unsupported mechanisms even with a second valid citation', () => {
    const conditional = knowledge([owner + list.split(' Note')[0] + ' Only for subscribers.'], input.game);
    expect(gamingAnswerCoversRequest(good, input, conditional, assessGamingRequestCoverage(input, conditional))).toBe(false);
    const data = knowledge([owner, 'Expert Venture requires a pass.'], input.game);
    expect(gamingAnswerCoversRequest('Expert Venture has eight stages [1, 2].', input, data,
      assessGamingRequestCoverage(input, data))).toBe(false);
    const conflict = knowledge(['Expert Venture requires a pass.', 'Expert Venture does not require a pass.'], input.game);
    expect(gamingAnswerCoversRequest('Expert Venture requires a pass [1].', input, conflict,
      assessGamingRequestCoverage(input, conflict))).toBe(false);
  });

  it('keeps quantity, predicate, unit and scope together for another game', () => {
    const request = { game: 'Forza Horizon 5', mode: 'guide' as const, prompt: 'How many stages does Night Circuit have?' };
    const data = knowledge(['Night Circuit has six stages. Its primary categories are Sprints and Drifts.'], request.game);
    expect(buildGamingRequestRequirements(request)[0]).toMatchObject({ terms: ['night', 'circuit'], facet: 'stages' });
    const answer = 'Night Circuit progresses through six stages [1].';
    expect(retainGamingSubjectClaims(answer, request, data, [])).toBe(answer);
    for (const invalid of ['Night Circuit has eight stages [1].', 'Night Circuit has six levels [1].',
      'Night Circuit primary categories are Sprints and Drifts [1].']) {
      expect(retainGamingSubjectClaims(invalid, request, data, [])).toBeUndefined();
    }
  });

  it('evaluates every factual row under a named heading or a matching cited release frame', () => {
    const request = { game: 'Forza Horizon 5', mode: 'guide' as const, requestedVersion: '2.0', prompt: 'Explain Night Circuit.' };
    const details = ['has six stages', 'has four laps', 'has two checkpoints', 'has three routes', 'requires a ticket',
      'requires a route token', 'grants a badge', 'grants a banner', 'has a practice lane', 'includes a warmup', 'uses a scoring meter'];
    const canonical = details.map(detail => 'Night Circuit ' + detail + '.').join(' ');
    const data = knowledge([canonical], request.game);
    data.sources[0].verifiedPatchVersion = request.requestedVersion;
    const control = canonical + ' [1]';
    expect(retainGamingSubjectClaims(control, request, data, [])).toBe(control);
    const resolutions: string[] = [];
    const binding = createGamingProseCitations(request, data, resolution => { resolutions.push(resolution); });
    if (!binding) throw new Error('Expected an authoritative citation binding');
    const [{ id }] = JSON.parse(binding.sourceCatalog.split('\n')[1]) as { id: string }[];
    const text = ['## How Night Circuit works', 'In Forza Horizon 5 2.0, Night Circuit ' + details[0] + '.',
      ...details.slice(1).map(detail => 'It ' + detail + '.')].join('\n');
    const answer = binding.render(JSON.stringify({ blocks: [{ text, sourceIds: [id] }] }));
    expect(resolutions).toEqual(['RESOLVED_ASSOCIATION_WITHOUT_MARKER']);
    expect(checkGamingAnswerIntegrity({ answer, prompt: request.prompt, knowledge: data, advisory: false, requireCitation: true })).toBeUndefined();
    const traces: GamingClaimCounts[] = [];
    const retained = retainGamingSubjectClaims(answer, request, data, [], counts => { traces.push(counts); }, true);
    expect(traces).toEqual([expect.objectContaining({ supported: details.length, unsupported: 0, subjectBindingFailures: 0,
      citationBindingFailures: 0, substantiveContentSurvived: true })]);
    expect(retained).toBe(answer);
  });

  it('keeps a version stated beside the game bound to the documentation actually cited', () => {
    const request = { game: 'Forza Horizon 5', mode: 'guide' as const, requestedVersion: '2.0', prompt: 'Explain Night Circuit.' };
    const passage = 'Night Circuit has six stages.';
    const data = knowledge([passage, passage], request.game);
    data.sources[0].verifiedPatchVersion = '2.0';
    const fact = 'In Forza Horizon 5 2.0, ' + passage;
    expect(retainGamingSubjectClaims(fact + ' [1]', request, data, [])).toBe(fact + ' [1]');
    expect(retainGamingSubjectClaims(fact + ' [2]', request, data, [])).toBeUndefined();
    expect(retainGamingSubjectClaims(fact + ' [1, 2]', request, data, [])).toBeUndefined();
  });

  it('does not let an unverified release inherit an already established subject', () => {
    const data = knowledge(['Expert Venture has eight stages. Note that In SWTOR 8.1, Expert Venture has five stages.'], input.game);
    data.sources[0].verifiedPatchVersion = '8.0';
    const supported = 'Expert Venture has eight stages [1].';
    const wrongRelease = 'In SWTOR 8.1, Expert Venture has five stages [1].';
    expect(retainGamingSubjectClaims(supported + ' ' + wrongRelease, input, data, [])).toBe(supported);
  });

  it('never turns a possibility into a guarantee or changes a stated condition', () => {
    const data = knowledge([owner + list.replace('categories change', 'categories may change')], input.game);
    const coverage = assessGamingRequestCoverage(input, data);
    expect(gamingAnswerCoversRequest(good + ' Categories can change in later stages [1].', input, data, coverage)).toBe(true);
    for (const invalid of ['Categories change in later stages', 'Categories always change in later stages',
      'Categories can change in earlier stages', 'Categories never change in later stages']) {
      expect(gamingAnswerCoversRequest(good + ' ' + invalid + ' [1].', input, data, coverage)).toBe(false);
    }
  });

  it('requires the requested classification after partial retention', () => {
    const request = { ...input, prompt: 'What are the primary objective categories of Expert Venture?' };
    const other = 'Its secondary categories are Combat and General.';
    const data = knowledge([owner + other + ' ' + list], input.game);
    expect(assessGamingRequestCoverage(request, knowledge([owner + other], input.game)).coverageSatisfied).toBe(false);
    expect(retainGamingSubjectClaims('Expert Venture secondary categories are Combat and General [1].', request, data, [])).toBeUndefined();
    expect(retainGamingSubjectClaims(good, request, data, [])).toBe(good);
    expect(retainGamingSubjectClaims('Expert Venture has eight stages [1]. Its primary categories are Combat and General [1].',
      request, data, [])).toBeUndefined();
  });

  it('binds numbers inside a descriptive link to its actual destination', () => {
    const data = knowledge([owner + list, tail], input.game);
    const check = (label: string) => checkGamingAnswerIntegrity({
      answer: `[${label}](${data.sources[0].url})`, prompt: input.prompt, knowledge: data, advisory: false
    });
    expect(check('Expert Venture [1]')).toBeUndefined();
    for (const label of ['Expert Venture [2]', 'Expert Venture [Source 99]', 'Expert Venture [1, 2]', 'Expert Venture Source 2']) {
      expect(check(label)).toBe('CITATION_SOURCE_MISMATCH');
    }
  });

  it('rejects the observed attribution even with a valid citation and a matching version', () => {
    const data = knowledge([tail + owner + list.split(' Heroic')[0]], input.game);
    data.sources[0].verifiedPatchVersion = '8.0';
    const coverage = assessGamingRequestCoverage(input, data);
    expect(checkGamingAnswerIntegrity({ answer: bad, knowledge: data, prompt: input.prompt, advisory: false })).toBeUndefined();
    expect(assessGamingAnswerCoverage(bad, input, data, coverage)).toContainEqual(expect.objectContaining({ accepted: false }));
    expect(gamingAnswerCoversRequest(good, input, data, coverage)).toBe(false);
  });

  it('starts at the actual owner and keeps each list item and its qualification together', () => {
    const scoped = scopeGamingEvidenceParagraphs(tail + owner + list, { ...input, spoilerMode: 'full' });
    expect(scoped.replace(/\s+/gu, ' ')).toBe(owner + list);
    const data = knowledge([scoped], input.game);
    const coverage = assessGamingRequestCoverage(input, data);
    expect(coverage.coverageSatisfied).toBe(true);
    expect(gamingAnswerCoversRequest(good, input, data, coverage)).toBe(true);
    for (const wrong of [bad, good.replace('eight', 'five'), good.replace('Heroic Missions', '"Combat"'),
      'Expert Venture has 3 stages [1].', 'Expert Venture has eight stages and requires a silver pass [1].'])
      expect(gamingAnswerCoversRequest(wrong, input, data, coverage)).toBe(false);
  });

  it('chooses the owner and complete list over a cheaper mention in the same required guide', () => {
    const records = [
      'In update 8.0, Classic Venture mode has five stages and requires a red seal.',
      'Expert Venture has a vendor selling optional supplies.',
      tail.repeat(4) + owner + list
    ].map((text, i) => ({ recordId: 'record-' + i, recordType: 'guide' as const, title: null,
      searchText: text, normalized: { text }, sourceId: 's', publicUrl: 'https://guides.example.org/guide',
      sourceType: 'supplied', revisionId: 'revision', fetchedAt: new Date(0), publishedAt: null, provenance: {}, relevance: 1 }));
    const select = (pool: typeof records) => selectStoredGamingEvidence(pool, { ...input,
      requireRequestCoverage: true, requiredSourceIds: ['s'], semanticTerms: ['classic', 'venture'] },
    { chunkChars: 900, maxChunks: 6, maxSources: 3, maxContextChars: 5000, structuredEvidenceChars: 8000 },
    undefined, assessGamingRequestCoverage);
    expect(select(records.slice(0, 1))).toEqual([]);
    expect(select(records).map(item => item.evidence.text)).toEqual([owner + list]);
  });

  it('cannot pool a sibling, a topic label or a shared URL to license an unrelated claim', () => {
    const other = 'In update 8.0, Classic Venture mode has 5 stages. Its categories are Story, Exploration, Combat and General.';
    for (const text of [other, 'Expert Venture\n\n' + other, 'Expert Venture is not covered. ' + other]) {
      expect(assessGamingRequestCoverage(input, knowledge([text], input.game)).coverageSatisfied).toBe(false);
    }
    const data = knowledge([other, owner + list], input.game);
    data.evidence![0].publicUrl = data.sources[0].url = data.sources[1].url;
    const coverage = assessGamingRequestCoverage(input, data);
    expect(coverage.requirementSupport[0].evidenceIds).toEqual(['record-1']);
    expect(gamingAnswerCoversRequest(bad, input, data, coverage)).toBe(false);
    expect(gamingAnswerCoversRequest(good, input, data, coverage)).toBe(false);
    expect(gamingAnswerCoversRequest(bad.replace('[1]', '[2]'), input, data, coverage)).toBe(false);
    expect(gamingAnswerCoversRequest(good.replaceAll('[1]', '[2]'), input, data, coverage)).toBe(true);
    const link = (indices: string) => `[${indices}](${data.sources[0].url})`;
    expect(gamingAnswerCoversRequest(good.replaceAll('[1]', link('2')), input, data, coverage)).toBe(true);
    for (const ids of ['1', '1, 2']) {
      expect(gamingAnswerCoversRequest(good.replaceAll('[1]', link(ids) + ' [2]'), input, data, coverage)).toBe(false);
    }
  });

  it.each(['What are the primary categories of Expert Venture?', 'What are Expert Venture’s categories?',
    'What are the Expert Venture categories?'])('requires the requested list for %s', prompt => {
    const request = { ...input, prompt };
    const data = knowledge([owner + list], input.game);
    expect(assessGamingRequestCoverage(request, knowledge([owner], input.game)).coverageSatisfied).toBe(false);
    expect(retainGamingSubjectClaims(good, request, data, [])).toBe(good);
    expect(retainGamingSubjectClaims(bad, request, data, [])).toBeUndefined();
  });

  it('does not credit labels found only in descriptions or infer a complete list from an excerpt', () => {
    const request = { ...input, prompt: 'Explain expert venture.' };
    const data = knowledge([owner + list.replace('Finish missions', 'Finish combat missions').replace('rare', 'general')], input.game);
    const coverage = assessGamingRequestCoverage(request, data);
    const heading = '## Expert Venture\n**Primary categories:**\n- Exploration\n- ';
    expect(gamingAnswerCoversRequest(heading + 'Combat\n- General [1].', request, data, coverage)).toBe(false);
    expect(gamingAnswerCoversRequest(heading + 'Heroic Missions\n- High Value Targets [1].', request, data, coverage)).toBe(true);
    const partial = knowledge([owner + list.split(' Heroic')[0]], input.game);
    expect(gamingAnswerCoversRequest('Expert Venture primary categories are Exploration [1].', request,
      partial, assessGamingRequestCoverage(request, partial))).toBe(false);
    expect(retainGamingSubjectClaims(good + ' It requires a golden seal [1].', request, data, [])).toBe(good);
  });

  it('keeps the next list out of the preceding list under the same subject', () => {
    const text = owner + list + ' Its rewards include the following: Badges - Mark progress. Titles - Show milestones.';
    const data = knowledge([text], input.game);
    const coverage = assessGamingRequestCoverage(input, data);
    expect(gamingAnswerCoversRequest(good, input, data, coverage)).toBe(true);
    expect(gamingAnswerCoversRequest(good.replace('Heroic Missions', 'Badges'), input, data, coverage)).toBe(false);
    expect(gamingAnswerCoversRequest(good.replace('Targets', 'Targets, Badges and Titles'), input, data, coverage)).toBe(false);
  });

  it('rejects conflicting closed classifications even when the answer cites the matching source', () => {
    const request = { game: 'Forza Horizon 5', mode: 'guide' as const, prompt: 'What are the primary categories of Night Circuit?' };
    const text = 'Night Circuit has eight stages. Its primary categories are Rescue and Recon - Find stranded scouts. Time Trials - Beat the clock.';
    const data = knowledge([text], request.game);
    const answer = 'Night Circuit primary categories are Time Trials and Rescue and Recon [1].';
    expect(retainGamingSubjectClaims(answer, request, data, [])).toBe(answer);
    expect(retainGamingSubjectClaims('Night Circuit primary categories are Its primary categories are Rescue and Recon and Time Trials [1].',
      request, data, [])).toBeUndefined();
    const conflicting = knowledge([text, 'Night Circuit primary categories are Drift Challenges.'], request.game);
    expect(retainGamingSubjectClaims(answer, request, conflicting, [])).toBeUndefined();
    const conflictingInline = knowledge(['Night Circuit primary categories are Rescue and Recon.',
      'Night Circuit primary categories are Time Trials.'], request.game);
    expect(retainGamingSubjectClaims('Night Circuit primary categories are Rescue and Recon [1].', request, conflictingInline, [])).toBeUndefined();
  });

  it('never gives an uncited claim a citation from a different paragraph during retention', () => {
    const request = { game: 'Forza Horizon 5', mode: 'guide' as const, prompt: 'Explain Night Circuit.' };
    const data = knowledge(['Night Circuit has eight stages. Night Circuit requires two keys.'], request.game);
    const requirement = 'Night Circuit requires two keys. [1]';
    const answer = ['Night Circuit has eight stages.', requirement, 'Night Circuit has five stages. [1]'].join('\n\n');
    expect(retainGamingSubjectClaims(answer, request, data, [])).toBe(requirement);
  });

  it.each([['', true], ['## Overview', true], ['## Gold Class', false], ['## Overview of Gold Class', false],
    ['## Overview — requires 3 keys', false]])('checks neutral versus substantive heading %s', (heading, accepted) => {
    const request = { game: 'Tidal Archive', mode: 'guide' as const, prompt: 'Explain Silver Class.' };
    const data = knowledge(['Silver Class has eight stages.'], request.game);
    const answer = [heading, 'Silver Class has eight stages [1].'].filter(Boolean).join('\n\n');
    expect(retainGamingSubjectClaims(answer, request, data, [])).toBe(accepted ? answer : undefined);
  });

  it.each(['no longer requires a ticket', 'doesn’t require a ticket', 'may require a ticket',
    'requires a ticket or a pass', 'has up to eight stages', 'has 3 stages, while Gold Mode has 8 stages',
    'unlocks Gold Mode, which has 8 stages', '\n## Gold Mode\nIt has eight stages'])(
    'rejects an unrestricted or misattributed claim from %s', description => {
      const request = { game: 'Tidal Archive', mode: 'guide' as const, prompt: 'Explain Silver Class.' };
      const data = knowledge(['Silver Class ' + description + '.'], request.game);
      for (const detail of ['requires a ticket', 'has eight stages']) {
        expect(gamingAnswerCoversRequest('Silver Class ' + detail + ' [1].', request, data,
          assessGamingRequestCoverage(request, data))).toBe(false);
      }
    });

  it.each([
    ['Forza Horizon 5', 'Night Circuit', 'Day Circuit'],
    ['Diablo IV', 'Veteran Mode', 'Normal Mode'],
    ['Tidal Archive', 'Silver Class', 'Gold Class']
  ])('keeps shared rules and separates adjacent headings in %s (synthetic)', (requestedGame, subject, other) => {
    const request = { game: requestedGame, mode: 'guide' as const, prompt: 'Explain ' + subject + '.',
      semanticTerms: other.toLowerCase().split(' ') };
    const shared = 'Both ' + subject + ' and ' + other + ' require a ticket.';
    const passage = shared + '\n## ' + subject + '\nIt requires 2 blue keys.\n## ' + other + '\nIt requires 7 red keys.';
    const scoped = scopeGamingEvidenceParagraphs(passage, request);
    expect(scoped).toContain(shared);
    expect(scoped).toContain('2 blue keys');
    expect(scoped).not.toContain('7 red keys');
    const data = knowledge([passage], requestedGame);
    const coverage = assessGamingRequestCoverage(request, data);
    expect(coverage.coverageSatisfied).toBe(true);
    for (const [detail, ok] of [['requires a ticket', true], ['requires two blue keys', true],
      ['requires 7 red keys', false], ['requires two red keys', false], ['requires seven blue keys', false]] as const) {
      expect(gamingAnswerCoversRequest(subject + ' ' + detail + ' [1].', request, data, coverage)).toBe(ok);
    }
  });
});

describe('ordinary gameplay request coverage', () => {
  test('binds a location relationship to the named subject rather than a neighboring object', () => {
    const input = { game: 'Tidal Archive', mode: 'guide' as const,
      prompt: 'I just got past the Overseer fight. Whereabouts is the Lantern Lift?' };
    const coverageIntent = resolveGamingCoverageIntent(input, 'Lantern Lift', ['where Lantern Lift is located']);
    expect(coverageIntent).toBeDefined();
    const request = { ...input, coverageIntent };
    const matched = 'The Lantern Lift is below the Overseer arena.';
    expect(assessGamingRequestCoverage(request, knowledge([matched], input.game)).coverageSatisfied).toBe(true);
    for (const wrong of ['The Harbor Lift is below the Overseer arena.',
      'The marker beside Lantern Lift is below the Overseer arena.',
      'Walk to Lantern Lift below the Overseer arena and turn north.']) {
      expect(assessGamingRequestCoverage(request, knowledge([wrong], input.game))).toMatchObject({
        coverageSatisfied: false, missingCoverage: ['requested location']
      });
    }
  });
  test('requires an amount for the requested ingredient in the acquired recipe', () => {
    const input = { game: 'Tidal Archive', mode: 'guide' as const,
      prompt: 'How much copper goes into a craftable chest in Tidal Archive?' };
    const source = 'Crafting a chest requires 12 copper and resin.';
    expect(assessGamingRequestCoverage(input, knowledge([source], input.game))).toMatchObject({ coverageSatisfied: true });
    for (const wrong of [source.replace('12 copper', 'copper'), source.replace('12 copper', '12 iron'),
      source.replace('a chest', 'a crate')]) {
      expect(assessGamingRequestCoverage(input, knowledge([wrong], input.game))).toMatchObject({
        coverageSatisfied: false, missingCoverage: ['required ingredient quantity']
      });
    }
  });
  test.each([
    ['Minecraft', 'spyglass', 'In Minecraft, crafting a spyglass requires two copper ingots and one amethyst shard.'],
    ['Minecraft', 'spyglass', 'To craft a spyglass, you’ll need two copper ingots and an amethyst shard.'],
    ['Lantern Voyage', 'marsh lamp', 'A marsh lamp is crafted from 4 reeds and 1 lamp wick.']
  ])('uses complete subject-bound amounts in %s with compat request parsing', (requestedGame, item, passage) => {
    const input = { game: requestedGame, mode: 'guide' as const,
      prompt: 'Quick ' + requestedGame + ' question: what goes into crafting a ' + item + ', and how many of each do I need?' };
    expect(assessGamingRequestCoverage(input, knowledge([passage], requestedGame))).toMatchObject({
      coverageSatisfied: true, missingCoverage: [], requirementSupport: [{ requirement: 'required ingredients and quantities' }]
    });
    expect(assessGamingRequestCoverage(input, knowledge([passage.replace(/(?:two|4) /u, '')], requestedGame)))
      .toMatchObject({ coverageSatisfied: false, missingCoverage: ['required ingredients and quantities'] });
    const unrelated = passage.replace(item, 'wooden stool') + ' This guide also mentions the ' + item + '.';
    expect(assessGamingRequestCoverage(input, knowledge([unrelated], requestedGame))).toMatchObject({ coverageSatisfied: false });
    const conflicting = passage.replace(/(?:two|4) /u, '3 ');
    const conflict = knowledge([passage, conflicting], requestedGame);
    expect(assessGamingRequestCoverage(input, conflict)).toMatchObject({ coverageSatisfied: false, materialConflict: true });
    expect(assessGamingClearEvidence(input, conflict).blockingFindings.map(finding => finding.code)).toContain('CONTRADICTORY_EVIDENCE');
  });
  test('requires the starting procedure without making a matched patch label part of its subject', () => {
    const input = { game: 'Tidal Archive', mode: 'guide' as const, requestedVersion: '8.0',
      prompt: 'How do I start Expert Venture in patch 8.0?' };
    const data = knowledge(['To start Expert Venture, activate the silver console before entering the training room.'], input.game);
    data.sources[0].verifiedPatchVersion = '8.0';
    expect(assessGamingRequestCoverage(input, data).coverageSatisfied).toBe(true);
    expect(buildGamingRequestRequirements(input)).toEqual(buildGamingRequestRequirements({
      ...input, prompt: 'How do I start Expert Venture?' }));
    const mismatch = { ...input, requestedVersion: '8.1' };
    expect(buildGamingRequestRequirements(mismatch)[0].terms).toContain('patch');
    expect(assessGamingRequestCoverage(mismatch, data).coverageSatisfied).toBe(false);
  });

  test('distinguishes a verified game preamble from a material location condition', () => {
    const input = { game: 'Tidal Archive', mode: 'guide' as const, prompt: 'Where is the Prism Loom?' };
    for (const [prefix, ok] of [['In the game Tidal Archive', true], ['In Low Tide', false]] as const) {
      const data = knowledge([prefix + ', the Prism Loom is inside the tower.'], input.game);
      const coverage = assessGamingRequestCoverage(input, data);
      expect(coverage.coverageSatisfied).toBe(true);
      expect(gamingAnswerCoversRequest('The Prism Loom is inside the tower. [1]', input, data, coverage)).toBe(ok);
    }
  });

  test.each([
    ['1) Upgrade the Flux Kite at the dock. [1]', 'CONTRADICTORY_ACTION'],
    ['2) Equip the Flux Kite. [1]', 'CONTRADICTORY_ACTION'],
    ['Equip the Ion Kite. [1]', undefined],
    ['Upgrade the Flux Kite at the dock. [1]', 'CONTRADICTORY_ACTION'],
    ['The Flux Kite can be upgraded. [1]', 'CONTRADICTORY_ACTION'],
    ['Upgrade the Ion Kite at the dock. [1]', undefined],
    ['The Flux Kite cannot be upgraded. [1]', undefined],
    ['Do not upgrade the Flux Kite. [1]', undefined]
  ])('checks the named target of an action against selected limitations: %s', (answer, reason) => {
    const selected = knowledge(['The Flux Kite cannot be upgraded. Upgrade the Ion Kite at the dock.\n1) The Flux Kite cannot be equipped.'], 'Wind Harbors');
    expect(checkGamingAnswerIntegrity({ answer, prompt: 'Which kite can I upgrade?', knowledge: selected, advisory: false })).toBe(reason);
  });

  test.each([
    'What should I do at the Church of Elleh before moving on?',
    'How do I avoid heavy rolling in Elden Ring?',
    'Which stat should an early-game Samurai using an Uchigatana level first?',
    'For sword and shield, how should I allocate stats?',
    'With sword, shield and armor, how should I allocate stats?',
    preparation,
    'At Copper Quay in Lantern Voyage, what is one safe preparation step before continuing? Avoid spoilers.'
  ])('does not invent independent requests from a single question: %s', prompt => {
    expect(buildGamingRequestRequirements({ game: prompt.includes('Lantern Voyage') ? 'Lantern Voyage' : game, prompt, mode: 'guide' })).toEqual([]);
  });

  test.each([
    'Avoid spoilers.', 'Keep it spoiler-free.', 'Without story spoilers.', 'and avoid spoilers.',
    ', please keep it brief and spoiler-free.'
  ])('keeps presentation instruction %s out of gameplay terms and requirements', preference => {
    const prompt = `At Church of Elleh in early Elden Ring, what is one safe preparation step before continuing? ${preference}`;
    expect(buildGamingRetrievalTerms({ game, prompt }).focusTerms).toEqual(['church', 'elleh', 'early', 'preparation']);
    expect(buildGamingRequestRequirements({ game, prompt })).toEqual([]);
  });

  test('accepts a narrow attributable preparation passage without an artificial second topic', () => {
    const input = { game, prompt: preparation, mode: 'guide' as const, spoilerMode: 'none' as const };
    const data = knowledge(['At the Church of Elleh, buy the crafting kit from the merchant to enable crafting useful supplies. This optional purchase provides an immediate preparation step.']);
    expect(assessGamingRequestCoverage(input, data)).toMatchObject({ coverageSatisfied: true, missingCoverage: [],
      requirementSupport: [{ requirement: 'requested topic', evidenceIds: ['record-0'] }] });
    expect(assessGamingClearEvidence(input, data, { requireRequestCoverage: true }).gates)
      .toMatchObject({ identity: 'verified', claimSupport: 'verified', provenance: 'verified' });
    expect(assessGamingRequestCoverage(input, knowledge(['Elden Ring is an action role-playing game. Its setting includes many locations.'])).coverageSatisfied).toBe(false);
  });

  test('preserves independent questions, comma lists and spoiler-safe conjunctions', () => {
    for (const prompt of ['Explain equipment load and stamina recovery. Avoid spoilers.',
      'Explain equipment load, stamina recovery, and flask upgrades.',
      'How does equipment load work? How does stamina recovery work?',
      'How do I repair the bridge? Also tell me how to open the gate.',
      'Explain equipment load; explain stamina recovery.',
      'Explain:\n- equipment load\n- stamina recovery',
      'Explain:\n1. equipment load\n2. stamina recovery']) {
      expect(buildGamingRequestRequirements({ game, prompt })).toHaveLength(prompt.includes('flask') ? 3 : 2);
    }
  });

  test('an additional question still needs its own coherent passage', () => {
    const input = { game: 'Lantern Voyage', prompt: 'How do I repair the bridge? Also tell me how to open the gate.', mode: 'guide' as const };
    expect(assessGamingRequestCoverage(input, knowledge(['Repair the bridge by replacing its damaged planks.'], input.game)))
      .toMatchObject({ coverageSatisfied: false, missingCoverage: ['requested topic 2'] });
    expect(assessGamingRequestCoverage(input, knowledge(['Repair the bridge by replacing its damaged planks.',
      'Open the gate by pulling the blue lever.'], input.game))).toMatchObject({ coverageSatisfied: true, missingCoverage: [] });
  });

  test('quoted source attribution does not create a gameplay or edition requirement', () => {
    const input = { game: 'Minecraft', prompt: 'The submitted guide is titled "Minecraft Java". How do I craft a crafting table?' };
    expect(buildGamingRequestRequirements(input)).toEqual([]);
    expect(buildGamingRetrievalTerms(input).focusTerms).toEqual(['craft', 'crafting', 'table']);
  });

  test.each([
    { game, prompt: 'How do I get the Sword of Night and Flame?', terms: ['sword', 'night', 'flame'],
      fragments: ['At night, buy a sword from the shop.', 'The Flame spell is sold by the mage.'],
      intact: 'The Sword of Night and Flame is found in a chest. Follow the passage to obtain that weapon.' },
    { game, prompt: 'How do I get the sword of night and flame?', terms: ['sword', 'night', 'flame'],
      fragments: ['At night, buy a sword from the shop.', 'The Flame spell is sold by the mage.'],
      intact: 'The Sword of Night and Flame is found in a chest. Follow the passage to obtain that weapon.' },
    { game, prompt: 'How do I get the sWoRd OF nIgHt AND fLaMe?', terms: ['sword', 'night', 'flame'],
      fragments: ['At night, buy a sword from the shop.', 'The Flame spell is sold by the mage.'],
      intact: 'The Sword of Night and Flame is found in a chest. Follow the passage to obtain that weapon.' },
    { game: 'Lantern Voyage', prompt: 'How do I get the "Blade of Wind and Rain"?', terms: ['blade', 'wind', 'rain'],
      fragments: ['The Wind spell can sharpen any blade.', 'Rain falls over the harbor.'],
      intact: 'The Blade of Wind and Rain is sold by the harbor merchant.' }
  ])('requires one coherent passage for the coordinated target in $game', ({ game: requestedGame, prompt, terms, fragments, intact }) => {
    const input = { game: requestedGame, prompt, mode: 'guide' as const };
    expect(buildGamingRequestRequirements(input)).toEqual([{ requirement: 'requested topic 1', terms }]);
    expect(assessGamingRequestCoverage(input, knowledge(fragments, requestedGame)))
      .toMatchObject({ coverageSatisfied: false, missingCoverage: ['requested topic 1'] });
    expect(assessGamingRequestCoverage(input, knowledge([intact], requestedGame)))
      .toMatchObject({ coverageSatisfied: true, missingCoverage: [], requirementSupport: [{ evidenceIds: ['record-0'] }] });
  });

  test('keeps an additional request outside a coordinated target in any case', () => {
    const input = { game, prompt: 'How do I get the sword of night and flame and explain stamina?', mode: 'guide' as const };
    expect(buildGamingRequestRequirements(input)).toEqual([
      { requirement: 'requested topic 1', terms: ['sword', 'night', 'flame'] },
      { requirement: 'requested topic 2', terms: ['stamina'] }
    ]);
    expect(assessGamingRequestCoverage(input, knowledge(['The Sword of Night and Flame is found in a chest.'])))
      .toMatchObject({ coverageSatisfied: false, missingCoverage: ['requested topic 2'] });
    expect(assessGamingRequestCoverage(input, knowledge(['The Sword of Night and Flame is found in a chest.',
      'Stamina replenishes when you stop spending it.'])))
      .toMatchObject({ coverageSatisfied: true, missingCoverage: [] });
    expect(buildGamingRequestRequirements({ ...input, prompt: 'How do I get the sword of night and explain stamina?' }))
      .toEqual([{ requirement: 'requested topic 1', terms: ['sword', 'night'] }, { requirement: 'requested topic 2', terms: ['stamina'] }]);
  });

  test('does not assume two titlecase subjects name one coordinated object', () => {
    const input = { game: 'Lantern Voyage', prompt: 'Explain Wind and Rain.', mode: 'guide' as const };
    expect(buildGamingRequestRequirements(input)).toHaveLength(2);
    expect(assessGamingRequestCoverage(input, knowledge(['Wind pushes ships toward the coast.', 'Rain replenishes the garden beds.'], input.game)))
      .toMatchObject({ coverageSatisfied: true, missingCoverage: [] });
  });

  test.each([
    { game, prompt: 'Explain the effects of poison and bleeding.',
      passages: ['The effects of poison are gradual damage over time.',
        'Bleeding causes a burst of damage when the buildup meter fills.'] },
    { game: 'Lantern Voyage', prompt: 'Explain the location of amber gate and copper bridge.',
      passages: ['The location of the amber gate is at the north end of the village.',
        'The copper bridge connects the harbor with the forest.'] }
  ])('keeps independent subjects after a generic relationship in $game', ({ game: requestedGame, prompt, passages }) => {
    const input = { game: requestedGame, prompt, mode: 'guide' as const };
    expect(buildGamingRequestRequirements(input)).toHaveLength(2);
    expect(assessGamingRequestCoverage(input, knowledge(passages, requestedGame)))
      .toMatchObject({ coverageSatisfied: true, missingCoverage: [] });
    expect(assessGamingRequestCoverage(input, knowledge(passages.slice(0, 1), requestedGame)))
      .toMatchObject({ coverageSatisfied: false, missingCoverage: ['requested topic 2'] });
  });

  test('keeps safe objects and material before/after objectives as gameplay terms', () => {
    expect(buildGamingRetrievalTerms({ game: 'Lantern Voyage', prompt: 'Where is the copper safe code?' }).focusTerms)
      .toEqual(['copper', 'safe', 'code']);
    expect(buildGamingRetrievalTerms({ game: 'Lantern Voyage', prompt: 'What should I do before activating the amber gate?' }).focusTerms)
      .toEqual(['activating', 'amber', 'gate']);
  });

  test.each([
    { game, prompt: 'Explain the mechanics of equipment load and weapon upgrades.',
      passages: ['Equipment load determines whether an equipped character uses a heavy roll.',
        'Weapon upgrades improve the damage of a weapon at a smithing table.'] },
    { game: 'Stardew Valley', prompt: 'Explain the benefits of watering and fertilizing.',
      passages: ['Watering allows crops to grow through each day.',
        'Fertilizing improves the quality of crops.'] }
  ])('keeps generic relationship requests separately groundable in $game', ({ game: requestedGame, prompt, passages }) => {
    const input = { game: requestedGame, prompt, mode: 'guide' as const };
    expect(assessGamingRequestCoverage(input, knowledge(passages, requestedGame)))
      .toMatchObject({ coverageSatisfied: true, missingCoverage: [] });
    expect(buildGamingRequestRequirements(input)).toHaveLength(2);
    expect(assessGamingRequestCoverage(input, knowledge(passages.slice(0, 1), requestedGame)))
      .toMatchObject({ coverageSatisfied: false, missingCoverage: ['requested topic 2'] });
  });

  test('retains partial evidence and requires one coherent passage for each independent request', () => {
    const input = { game: 'Lantern Voyage', prompt: 'Explain amber gate activation and copper bridge repair. Avoid spoilers.', mode: 'guide' as const };
    const partial = knowledge(['Amber gate activation requires pulling the nearby lever.'], input.game);
    expect(assessGamingRequestCoverage(input, partial)).toMatchObject({ coverageSatisfied: false,
      missingCoverage: ['requested topic 2'], requirementSupport: [{ evidenceIds: ['record-0'] }, { evidenceIds: [] }] });
    const complete = knowledge(['Amber gate activation requires pulling the nearby lever.', 'Copper bridge repair requires replacing the damaged plank.'], input.game);
    expect(assessGamingRequestCoverage(input, complete)).toMatchObject({ coverageSatisfied: true, missingCoverage: [],
      requirementSupport: [{ evidenceIds: ['record-0'] }, { evidenceIds: ['record-1'] }] });
    const unrelated = knowledge(['Amber gate activation requires pulling the nearby lever.',
      'Copper jewelry is sold in the harbor.', 'Bridge artwork decorates the bedroom.', 'Armor repair is available at the smith.'], input.game);
    expect(assessGamingRequestCoverage(input, unrelated)).toMatchObject({ coverageSatisfied: false, missingCoverage: ['requested topic 2'] });
  });

  test('does not expose location or player text through requirement diagnostics', () => {
    const input = { game, prompt: 'Explain private Moonstone gate activation and secret Wren cavern repair.', currentArea: 'Personal party room' };
    expect(JSON.stringify(assessGamingRequestCoverage(input, knowledge([])))).not.toMatch(/Moonstone|Wren|Personal/u);
  });

  test('a source disclaimer cannot establish the gameplay coverage it expressly disclaims', () => {
    const input = { game, prompt: 'How do I avoid heavy rolling in Elden Ring?', mode: 'guide' as const };
    const text = 'In Elden Ring, poison and scarlet rot are status effects that cause damage over time. '
      + 'This base-game article describes status ailments and does not explain equipment load, heavy rolling, '
      + 'weapon upgrades or early Samurai stat allocation.';
    expect(gamingTermCoverage(text, ['heavy', 'rolling'])).toBe(0);
    expect(assessGamingRequestCoverage(input, knowledge([text])).coverageSatisfied).toBe(false);
    expect(assessGamingClearEvidence(input, knowledge([text]), { requireRequestCoverage: true }).gates.claimSupport)
      .toBe('unknown');
  });

  test('a disclaimer about an unsupported second topic cannot complete multi-topic coverage', () => {
    const input = { game, prompt: 'Explain equipment load and weapon upgrades.', mode: 'guide' as const };
    const data = knowledge(['Equipment load determines rolling behavior based on the weight of equipped items.',
      'This guide does not explain weapon upgrades. It describes poison and scarlet rot status ailments.']);
    expect(assessGamingRequestCoverage(input, data)).toMatchObject({ coverageSatisfied: false,
      missingCoverage: ['requested topic 2'], requirementSupport: [{ evidenceIds: ['record-0'] }, { evidenceIds: [] }] });
  });

  test.each([
    'Equipment load determines rolling behavior. This guide does not explain weapon upgrades. Reduce equipped weight to avoid heavy rolling.',
    'This guide does not explain weapon upgrades; equipment load determines whether heavy rolling occurs.',
    'Equipment load determines whether heavy rolling occurs; this guide does not explain weapon upgrades.',
    'This guide does not explain weapon upgrades, but equipment load determines whether heavy rolling occurs.'
  ])('retains actual gameplay facts beside a source coverage disclaimer: %s', text => {
    const single = { game, prompt: 'How do I avoid heavy rolling in Elden Ring?', mode: 'guide' as const };
    const multi = { game, prompt: 'Explain equipment load and weapon upgrades.', mode: 'guide' as const };
    expect(assessGamingRequestCoverage(single, knowledge([text])).coverageSatisfied).toBe(true);
    expect(assessGamingRequestCoverage(multi, knowledge([text]))).toMatchObject({ coverageSatisfied: false,
      missingCoverage: ['requested topic 2'] });
  });

  test.each([
    'Do not exceed the heavy equipment load threshold to avoid heavy rolling. Remove equipped armor until load is medium.',
    'Heavy rolling does not give the same mobility as medium rolling. Reduce equipment load to improve mobility.'
  ])('negative gameplay advice remains affirmative topic evidence: %s', text => {
    const input = { game, prompt: 'How do I avoid heavy rolling in Elden Ring?', mode: 'guide' as const };
    expect(gamingTermCoverage(text, ['heavy', 'rolling'])).toBe(1);
    expect(assessGamingRequestCoverage(input, knowledge([text])).coverageSatisfied).toBe(true);
  });

  test('retains a source limitation beside the selected gameplay passage without granting it coverage', () => {
    const input = { game, prompt: 'How do I avoid heavy rolling in Elden Ring?', mode: 'guide' as const };
    const text = 'Equipment load determines whether heavy rolling occurs. This guide does not explain weapon upgrades.';
    expect(scopeGamingEvidenceParagraphs(text, input)).toContain('This guide does not explain weapon upgrades.');
    expect(gamingTermCoverage(text, ['weapon', 'upgrades'])).toBe(0);
  });

  test('common CLEAR checks require every explicit request even without the v2 coverage opt-in', () => {
    const input = { game, prompt: 'Explain equipment load and weapon upgrades.', mode: 'guide' as const };
    const partial = knowledge(['Equipment load determines rolling behavior based on the weight of equipped items.']);
    const complete = knowledge(['Equipment load determines rolling behavior based on the weight of equipped items.',
      'Weapon upgrades improve damage when applied at an early smithing table.']);
    const partialAssessment = assessGamingClearEvidence(input, partial);
    expect(partialAssessment.gates.claimSupport).toBe('unknown');
    expect(partialAssessment.blockingFindings.map(finding => finding.code)).toContain('QUESTION_COVERAGE_INSUFFICIENT');
    expect(assessGamingClearEvidence(input, complete).gates.claimSupport).toBe('verified');
  });

  test('common CLEAR checks preserve atomic named-object coverage without the v2 coverage opt-in', () => {
    const input = { game, prompt: 'How do I get the Sword of Night and Flame?', mode: 'guide' as const };
    expect(assessGamingClearEvidence(input, knowledge(['At night, buy a sword from the shop.'])).gates.claimSupport)
      .toBe('unknown');
    expect(assessGamingClearEvidence(input, knowledge(['The Sword of Night and Flame is found in a chest.'])).gates.claimSupport)
      .toBe('verified');
  });

  test('common CLEAR checks cannot omit an unsupported topic when the explicit requirement limit overflows', () => {
    const input = { game, mode: 'guide' as const, prompt: 'Explain equipment load, stamina recovery, weapon upgrades, '
      + 'flask upgrades, poison resistance, armor weight, jump attacks, shield blocking, and rune recovery.' };
    const partial = knowledge(['Equipment load depends on armor weight. Stamina recovery occurs when you rest from actions. '
      + 'Weapon upgrades improve damage, and flask upgrades improve healing. Poison resistance reduces buildup. '
      + 'Jump attacks and shield blocking provide combat options.']);
    expect(assessGamingClearEvidence(input, partial).gates.claimSupport).toBe('unknown');
  });

  function tupleKnowledge(records: Array<Record<string, string>>, partial = false): GamingStoredKnowledgeContext {
    const url = 'https://guides.example.org/ordinary-0';
    const units: GamingEvidenceUnit[] = records.map((record, index) => ({ id: `tuple-${index}`, kind: 'table_row',
      text: `Testspace\n${Object.entries(record).map(([label, value]) => `${label}: ${value}`).join(' | ')}`,
      fields: Object.entries(record).map(([label, value]) => ({ label, value })),
      context: { scope: `table-1/row-${index}`, heading: 'Testspace' },
      provenance: { sourceUrl: url, strategy: 'html_table', policyVersion: 'gaming-evidence-units/v1',
        locator: `table[0]/tr[${index + 1}]`, representation: 'html_dom' },
      integrity: partial ? { status: 'partial', reasons: ['incomplete_record'] } : { status: 'complete', reasons: [] }
    }));
    const data = knowledge([units.map(unit => unit.text).join('\n\n')], 'Testspace');
    data.evidence![0].evidenceUnits = units;
    return data;
  }
  const tupleQuestion = 'Which system, body and PML site reports Platinum?';
  test('reuses only credited field claims for delivery', () => {
    const input = { game: 'Testspace', mode: 'guide' as const, prompt: 'What are Sites of Grace used for?' };
    const records = tupleKnowledge([{ Mechanic: 'Sites of Grace', Value: 'Sites of Grace let you rest.' },
      { Mechanic: 'Inn', Value: 'An inn restores health.' }]);
    const coverage = assessGamingRequestCoverage(input, records);
    expect(coverage.coverageSatisfied).toBe(true);
    expect(gamingAnswerCoversRequest('Sites of Grace let you rest. [1]', input, records, coverage)).toBe(true);
    expect(gamingAnswerCoversRequest('Sites of Grace restore health. [1]', input, records, coverage)).toBe(false);
  });
  const completeTuple = { System: 'TEST-ORION-01', Body: 'B 2', Site: 'PML 7', Resource: 'Platinum' };

  test('complete parser-owned tuples do not need to repeat request-formatting verbs', () => {
    const input = { game: 'Testspace', mode: 'guide' as const, prompt: tupleQuestion };
    const data = tupleKnowledge([completeTuple]);
    expect(data.context).not.toContain('reports');
    expect(assessGamingRequestCoverage(input, data)).toMatchObject({ coverageSatisfied: true, missingCoverage: [] });
    expect(assessGamingClearEvidence(input, data).gates.claimSupport).toBe('verified');
  });

  test.each<{ name: string; records: Array<Record<string, string>>; partial?: boolean }>([
    { name: 'partial extraction', records: [completeTuple], partial: true },
    { name: 'missing site field', records: [{ System: 'TEST-ORION-01', Body: 'B 2', Resource: 'Platinum' }] },
    { name: 'mixed rows', records: [{ System: 'TEST-ORION-01', Body: 'B 2', Resource: 'Platinum' },
      { System: 'TEST-OTHER-02', Body: 'B 2', Site: 'PML 7', Resource: 'Iron' }] },
    { name: 'contradictory same-location records', records: [completeTuple, { ...completeTuple, Resource: 'Iron' }] }
  ])('request-formatting support cannot admit $name', ({ records, partial }) => {
    const input = { game: 'Testspace', mode: 'guide' as const, prompt: tupleQuestion };
    const data = tupleKnowledge(records, partial);
    expect(assessGamingRequestCoverage(input, data).coverageSatisfied).toBe(false);
    expect(assessGamingClearEvidence(input, data).gates.claimSupport).toBe('unknown');
  });

  test('request-formatting support cannot swap requested values between tuple fields', () => {
    const input = { game: 'Testspace', mode: 'guide' as const,
      prompt: 'Which system T-1, body B 2 and PML site reports Platinum?' };
    const data = tupleKnowledge([{ System: 'B 2', Body: 'T-1', Site: 'PML 7', Resource: 'Platinum' }]);
    expect(assessGamingRequestCoverage(input, data).coverageSatisfied).toBe(false);
    expect(assessGamingClearEvidence(input, data).gates.claimSupport).toBe('unknown');
  });

  test.each(['Explain stamina recovery.', 'Which patch?'])('a complete tuple cannot support an independent side question: %s', question => {
    const input = { game: 'Testspace', mode: 'guide' as const, prompt: `${tupleQuestion} ${question}` };
    const data = tupleKnowledge([completeTuple]);
    expect(assessGamingRequestCoverage(input, data).coverageSatisfied).toBe(false);
    expect(assessGamingClearEvidence(input, data).gates.claimSupport).toBe('unknown');
  });

  test('a patch-context preamble does not create an independent gameplay requirement', () => {
    const input = { game, mode: 'guide' as const, prompt: 'On the current patch, how do I open the return route?' };
    expect(buildGamingRequestRequirements(input)).toEqual([]);
    expect(buildGamingRetrievalTerms(input).focusTerms).toContain('patch');
    expect(buildGamingRequestRequirements({ ...input, prompt: 'Explain current patch changes and stamina recovery.' }))
      .toHaveLength(2);
  });

  test('complete structured lookup proof does not depend on repeating a formatting verb', () => {
    const input = { game: 'Testspace', mode: 'guide' as const, prompt: 'Where is Platinum? Give system, body, site and resource.' };
    expect(assessGamingRequestCoverage(input, tupleKnowledge([completeTuple])).coverageSatisfied).toBe(true);
    expect(assessGamingClearEvidence(input, tupleKnowledge([completeTuple])).gates.claimSupport).toBe('verified');
  });

  test('a shared mechanical predicate does not become a mandatory list topic', () => {
    const input = { game, mode: 'guide' as const, prompt: 'How do Intelligence, staves, and spell choices work?' };
    const complete = knowledge(['Intelligence determines sorcery requirements.',
      'Staves provide the equipment used to cast sorceries.', 'Spell choices depend on the equipped staff requirements.']);
    expect(buildGamingRequestRequirements(input).map(requirement => requirement.terms))
      .toEqual([['intelligence'], ['staves'], ['spell', 'choices']]);
    expect(assessGamingRequestCoverage(input, complete)).toMatchObject({ coverageSatisfied: true, missingCoverage: [] });
    expect(assessGamingRequestCoverage(input, knowledge(complete.evidence!.slice(0, 2).map(chunk => chunk.text))))
      .toMatchObject({ coverageSatisfied: false, missingCoverage: ['requested topic 3'] });
  });

  test('scope qualifiers remain controlled by applicability rather than becoming literal gameplay facts', () => {
    const input = { game, mode: 'guide' as const, prompt: 'How do regional Intelligence, staves, and spell choices work?' };
    const data = knowledge(['Intelligence determines sorcery requirements. Staves provide the equipment used to cast sorceries. '
      + 'Spell choices depend on the equipped staff requirements.']);
    data.sources[0].freshnessMetadata = { id: data.sources[0].sourceId, game, url: data.sources[0].url,
      regions: ['EU'], category: 'specialist_guide', authority: 'specialist', currentness: 'none',
      fetchedAt: data.sources[0].fetchedAt, verifiedAt: data.sources[0].fetchedAt, metadataConfidence: 'content_extracted',
      durableAllowed: true, autoStoreAllowed: false, policyVersion: 'gaming-source-policy/v1' };
    expect(buildGamingRequestRequirements(input).map(requirement => requirement.terms))
      .toEqual([['intelligence'], ['staves'], ['spell', 'choices']]);
    expect(assessGamingClearEvidence({ ...input, region: 'EU' }, data).gates)
      .toMatchObject({ claimSupport: 'verified', compatibility: 'verified' });
    expect(assessGamingClearEvidence(input, data).gates.compatibility).toBe('unknown');
    expect(assessGamingClearEvidence({ ...input, region: 'US' }, data).gates.compatibility).toBe('conflict');
  });

  test('named work objects and an explicit current-patch question retain their requirements', () => {
    const named = { game: 'Stardew Valley', mode: 'guide' as const, prompt: 'Explain work orders and stamina recovery.' };
    expect(buildGamingRequestRequirements(named).map(requirement => requirement.terms))
      .toEqual([['work', 'orders'], ['stamina', 'recovery']]);
    expect(assessGamingRequestCoverage(named, knowledge(['Orders appear on the notice board.',
      'Stamina recovery occurs after sleeping.'], named.game)).coverageSatisfied).toBe(false);
    const personal = { ...named, prompt: 'How do I find rope and work?' };
    expect(buildGamingRequestRequirements(personal).at(-1)!.terms).toContain('work');
    expect(buildGamingRequestRequirements({ ...named, prompt: 'How do work orders and stamina recovery work?' })[0].terms)
      .toEqual(['work', 'orders']);
    const current = { game, mode: 'guide' as const,
      prompt: 'How do Intelligence, staves, and spell choices work? Explain the latest patch changes.' };
    const partial = knowledge(['Intelligence determines sorcery requirements. Staves cast sorceries. Spell choices depend on staff requirements.']);
    expect(buildGamingRequestRequirements(current).at(-1)!.terms).toEqual(['latest', 'patch', 'changes']);
    expect(assessGamingRequestCoverage(current, partial).coverageSatisfied).toBe(false);
    expect(assessGamingClearEvidence(current, partial).gates.freshness).toBe('unknown');
  });

});

describe('provider-free cross-game claim matching matrix', () => {
  const swtor = 'Star Wars: The Old Republic';
  const eldenRing = 'Elden Ring';
  const skyrim = 'The Elder Scrolls V: Skyrim';
  const gta = 'Grand Theft Auto IV';
  const stageCount = 'Expert Venture has eight stages.';
  const competingCount = 'Expert Venture has seven stages.';
  const siblingCount = 'Classic Venture has five stages.';
  const flaskEffect = 'Cerulean Flasks restore focus.';
  const differentFlask = 'Crimson Flasks restore health.';
  const shoutRequirement = 'Unrelenting Force requires two dragon souls if the stone is active.';
  const missionStart = 'To finish The Cousins Bellic, drive Roman to Hove Beach by following the yellow GPS route and park in the destination marker.';
  const missionEnd = 'The mission is complete after the cutscene.';
  const missionRoute = 'To finish The Cousins Bellic, drive Roman to Hove Beach along the yellow GPS route and park in the destination marker.';
  const group = {
    swtor: { game: swtor, prompt: 'How many stages does Expert Venture have?', requestedVersion: '8.0' },
    eldenRing: { game: eldenRing, prompt: 'What are Cerulean Flasks used for?' },
    skyrim: { game: skyrim, prompt: 'Explain Unrelenting Force.' },
    gta: { game: gta, prompt: 'How do I complete the mission The Cousins Bellic?' }
  };
  // These are authored passages. Expected outcomes describe the pair's
  // entailment and citation, independent of live publisher facts.
  it.each([
    ['SW1 word and numeric count', group.swtor, [stageCount], 'Expert Venture has 8 stages [1].', true],
    ['SW2 progression wording', group.swtor, [stageCount], 'Expert Venture progresses through eight stages [1].', true],
    ['SW3 existential count wording', group.swtor, [stageCount], 'There are eight stages in Expert Venture [1].', true],
    ['SW4 changed count', group.swtor, [stageCount], 'There are nine stages in Expert Venture [1].', false],
    ['SW5 changed subject', group.swtor, [stageCount, siblingCount], 'There are eight stages in Classic Venture [1].', false],
    ['SW6 unverified version', group.swtor, [stageCount], 'In SWTOR 8.1, Expert Venture has eight stages [1].', false],
    ['SW7 conflicting evidence', group.swtor, [stageCount, competingCount], 'Expert Venture has eight stages [1].', false],
    ['SW8 negated count', group.swtor, [stageCount], 'There are not eight stages in Expert Venture [1].', false],
    ['SW9 wrong citation', group.swtor, [stageCount, siblingCount], 'There are eight stages in Expert Venture [2].', false],
    ['SW10 hypothetical count', group.swtor, [stageCount], 'There might be eight stages in Expert Venture [1].', false],
    ['SW11 extra prerequisite after count', group.swtor, [stageCount], 'There are eight stages in Expert Venture if you have a silver pass [1].', false],
    ['ER1 equivalent recovery action', group.eldenRing, [flaskEffect], 'Use Cerulean Flasks to replenish focus [1].', true],
    ['ER2 equivalent ability frame', group.eldenRing, [flaskEffect], 'Cerulean Flasks let you restore focus [1].', true],
    ['ER3 changed outcome', group.eldenRing, [flaskEffect, differentFlask], 'Cerulean Flasks restore health [1].', false],
    ['ER4 wrong citation', group.eldenRing, [flaskEffect, differentFlask], 'Cerulean Flasks restore focus [2].', false],
    ['ER5 negated action', group.eldenRing, [flaskEffect], 'Cerulean Flasks cannot restore focus [1].', false],
    ['ER6 extra unsupported effect', group.eldenRing, [flaskEffect], 'Cerulean Flasks restore focus [1]. They grant immunity [1].', false],
    ['SK1 equivalent conditional prerequisite', group.skyrim, [shoutRequirement], 'If the stone is active, Unrelenting Force needs 2 dragon souls [1].', true],
    ['SK2 dropped condition', group.skyrim, [shoutRequirement], 'Unrelenting Force needs two dragon souls [1].', false],
    ['SK3 changed condition', group.skyrim, [shoutRequirement], 'Unrelenting Force needs two dragon souls unless the stone is active [1].', false],
    ['SK4 negated prerequisite', group.skyrim, [shoutRequirement], 'Unrelenting Force does not require two dragon souls if the stone is active [1].', false],
    ['SK5 changed prerequisite object', group.skyrim, [shoutRequirement], 'Unrelenting Force requires two gold coins if the stone is active [1].', false],
    ['GT1 equivalent route wording', group.gta, [missionStart + ' ' + missionEnd], missionRoute + ' [1] ' + missionEnd + ' [1]', true],
    ['GT2 equivalent terminal outcome', group.gta, [missionStart + ' ' + missionEnd], missionRoute + ' [1] The mission is completed after the cutscene. [1]', true],
    ['GT3 invented outcome reward', group.gta, [missionStart + ' ' + missionEnd], missionRoute + ' [1] You earn fifty dollars. [1]', false],
    ['GT4 changed destination', group.gta, [missionStart + ' ' + missionEnd], missionRoute.replace('Hove Beach', 'Algonquin') + ' [1]', false],
    ['GT5 reversed temporal condition', group.gta, [missionStart + ' ' + missionEnd], missionRoute + ' [1] The mission is completed before the cutscene. [1]', false]
  ] as const)('%s', (_label, request, passages, answer, expected) => {
    const input = { mode: 'guide' as const, ...request };
    const evidence = knowledge([...passages], input.game);
    if ('requestedVersion' in input) for (const source of evidence.sources) source.verifiedPatchVersion = input.requestedVersion;
    const coverage = assessGamingRequestCoverage(input, evidence);
    expect(coverage.coverageSatisfied).toBe(true);
    const valid = !checkGamingAnswerIntegrity({ answer, knowledge: evidence, prompt: input.prompt, advisory: false, requireCitation: true })
      && retainGamingSubjectClaims(answer, input, evidence, [], undefined, true) === answer;
    expect(valid).toBe(expected);
  });
});

describe('answer-style directives in a gameplay request', () => {
  const quest = 'Fixture Quest';
  const question = 'How do I beat the temple boss?';
  const boss = 'In Fixture Quest, beat the temple boss by striking after it lowers its guard. Turn the canal valve to open the door.';
  const read = (prompt: string, texts = [boss]) => {
    const input = { game: quest, mode: 'guide' as const, prompt };
    const data = knowledge(texts, quest);
    return { requirements: buildGamingRequestRequirements(input), requestTerms: buildGamingRetrievalTerms(input).requestTerms,
      covered: assessGamingRequestCoverage(input, data).coverageSatisfied,
      decision: assessGamingClearEvidence(input, data, { requireRequestCoverage: true }).decision };
  };

  it.each([
    'Answer directly. Do not simulate, no role-play, no hypothetical runs. ' + question,
    'Please answer directly and do not simulate. ' + question,
    'Don’t role-play! ' + question,
    'Answer directly: how do I beat the temple boss?',
    question + ' Just answer.',
    'How do I beat the temple boss without simulation?',
    'How do I beat the temple boss, no role-play, no hypothetical runs?',
    'All right, let’s test it. Answer directly. ' + question
  ])('reads "%s" as the gameplay question alone', prompt => {
    // The directive says how to answer. It names nothing the evidence has to cover.
    expect(read(prompt)).toEqual(read(question));
    expect(read(prompt)).toEqual({ requirements: [], requestTerms: ['temple'], covered: true, decision: 'accept' });
  });

  it('still requires every gameplay topic asked beside a directive', () => {
    const gate = 'Answer directly. How do I beat the temple boss and repair the moon gate?';
    expect(read(gate).requirements.map(requirement => requirement.terms)).toEqual(read(gate.replace('Answer directly. ', ''))
      .requirements.map(requirement => requirement.terms));
    expect(read(gate)).toMatchObject({ covered: false, decision: 'reject' });
  });

  it.each([
    ['a quoted name', 'How do I beat the boss in the quest "Answer directly."?', 'directly'],
    ['a topic that uses the same words', 'Are there no role-play servers near the temple boss?', 'servers']
  ])('keeps %s as part of the request', (_name, prompt, term) => {
    expect(read(prompt).requestTerms).toContain(term);
    expect(read(prompt).requestTerms).not.toEqual(['temple']);
  });
});

describe('passage selection for an ordinary guide question', () => {
  const input = { game: 'Tidal Archive', mode: 'guide' as const, prompt: 'How do I repair the bridge and open the gate?' };
  const bridge = 'Repair the bridge by placing three planks on the broken span.';
  const gate = 'Open the gate by pulling the lever in the guard house.';
  const route = bridge.replace(/\.$/u, ', then open the gate by pulling the lever in the guard house.');
  const parts = [{ part: 'requested topic 1', words: 'repair bridge' }, { part: 'requested topic 2', words: 'open gate' }];
  const unverified = 'Some details could not be verified from the selected evidence.';
  type Row = { id: string; subjectId: string; sourceNumber: number; covers?: string[]; text: string };
  const claim = (row: Row) => ({ evidenceId: row.id, subjectId: row.subjectId, relation: 'passage', attribute: '', value: '', unit: '', condition: '' });

  function offer(texts: string[], request: Parameters<typeof createGamingEvidenceClaims>[0] = input, sourceScoped = false,
    requiredSources = sourceScoped ? ['candidate-0'] : []) {
    const data = knowledge(texts, request.game);
    const traces: GamingClaimCounts[] = [];
    const citations: string[] = [];
    const selector = createGamingEvidenceClaims(request, data, assessGamingRequestCoverage(request, data), requiredSources,
      resolution => citations.push(resolution), counts => traces.push(counts), false, sourceScoped);
    const [, rows, , listed] = selector?.sourceCatalog.split('\n') ?? [];
    return { data, selector: selector!, offered: Boolean(selector), traces, citations, rows: rows ? JSON.parse(rows) as Row[] : [],
      listed: listed ? JSON.parse(listed) as Array<{ part: string; words?: string }> : [] };
  }
  // A rejected selection delivers nothing, and the caller can tell the answer check from a provider failure.
  function expectWithheld(offered: ReturnType<typeof offer>, reply: string, counts: Partial<GamingClaimCounts> = {}) {
    expect(() => offered.selector.render(reply)).toThrow(expect.objectContaining({ code: 'GAMING_SELECTION_REJECTED' }));
    expect(offered.selector.delivery).toBe('WITHHELD');
    expect(offered.selector.notStatedNotice).toBeUndefined();
    expect(offered.traces.at(-1)).toMatchObject({ substantiveContentSurvived: false, ...counts });
  }

  it('offers each approved passage once, with the parts of the question it answers', () => {
    const { selector, rows, listed } = offer([route, gate]);
    expect(rows).toEqual([
      expect.objectContaining({ sourceNumber: 1, covers: ['requested topic 1', 'requested topic 2'], text: route }),
      expect.objectContaining({ sourceNumber: 2, covers: ['requested topic 2'], text: gate })]);
    expect(listed).toEqual(parts);
    const schema = selector.format.json_schema.schema as { required: string[]; properties: {
      claims: { items: { properties: { evidenceId: { enum: string[] } } } }; notStated: { items: { enum: string[] } } } };
    expect(schema.required).toEqual(['claims', 'notStated']);
    // The model can name only offered evidence and listed parts.
    expect(schema.properties.claims.items.properties.evidenceId.enum).toEqual(rows.map(row => row.id));
    expect(schema.properties.notStated.items.enum).toEqual(parts.map(({ part }) => part));
  });

  it('prints the selected passages as acquired, in the selected order, with the server citations', () => {
    const offered = offer([bridge, gate]);
    const [first, second] = offered.rows;
    const answer = offered.selector.render(JSON.stringify({ claims: [claim(second), claim(first)], notStated: [] }));
    expect(answer).toBe(`${gate} [2]\n\n${bridge} [1]`);
    expect(offered.selector.delivery).toBe('VERIFIED');
    expect(offered.traces.at(-1)).toMatchObject({ supported: 2, coverageGaps: 0, substantiveContentSurvived: true, rejectionReasons: [] });
    expect(offered.citations.at(-1)).toBe('RESOLVED_ASSOCIATION_WITHOUT_MARKER');
    // Only that exact rendering is the approved answer.
    expect(offered.selector.matches(answer)).toBe(true);
    expect(offered.selector.matches(answer + ' Jump the gap instead.')).toBe(false);
    // A selection without the optional report states that no part is missing.
    expect(offered.selector.render(JSON.stringify({ claims: [claim(first), claim(second)] }))).toBe(`${bridge} [1]\n\n${gate} [2]`);
    expect(offered.selector.notStated).toEqual([]);
  });

  it('accepts one passage for every part of the question it answers', () => {
    const offered = offer([route]);
    expect(offered.rows).toHaveLength(1);
    expect(offered.selector.render(JSON.stringify({ claims: [claim(offered.rows[0])], notStated: [] }))).toBe(`${route} [1]`);
    expect(offered.selector.delivery).toBe('VERIFIED');
  });

  it('offers no selection while a part of the question has no approved passage', () => {
    expect(offer([bridge]).offered).toBe(false);
  });

  it('withholds a selection that leaves a part of the question without a passage', () => {
    const offered = offer([bridge, gate]);
    expectWithheld(offered, JSON.stringify({ claims: [claim(offered.rows[0])], notStated: [] }),
      { supported: 1, coverageGaps: 1, rejectionReasons: ['COVERAGE_GAP'] });
    expect(offered.selector.notStated).toEqual([]);
  });

  it.each([
    ['faithful cited prose', () => `${bridge} [1] ${gate} [2]`],
    ['malformed JSON', () => '{"claims": ['],
    ['a bare list of claims', (rows: Row[]) => JSON.stringify(rows.map(claim))],
    ['an empty selection', () => JSON.stringify({ claims: [], notStated: [] })],
    ['an extra field beside the selection', (rows: Row[]) => JSON.stringify({ claims: rows.map(claim), notStated: [], answer: 'Jump the gap instead.' })]
  ])('withholds %s in place of a selection', (_name, reply) => {
    const offered = offer([bridge, gate]);
    expectWithheld(offered, reply(offered.rows), { supported: 0, citationBindingFailures: 1, rejectionReasons: ['EVIDENCE_BINDING'] });
    expect(offered.citations.at(-1)).toBe('MISSING_EVIDENCE_ASSOCIATION');
  });

  it.each([
    ['evidence that was never offered', (row: Row) => JSON.stringify({ ...claim(row), evidenceId: 'evidence_never_offered' }),
      { citationBindingFailures: 1 }, 'UNKNOWN_EVIDENCE_IDENTIFIER'],
    ['a passage bound to another subject', (row: Row, other: Row) => JSON.stringify({ ...claim(row), subjectId: other.subjectId }),
      { subjectBindingFailures: 1 }, undefined],
    ['an added field', (row: Row) => JSON.stringify({ ...claim(row), note: 'Jump the gap instead.' }), { notAssessed: 1 }, undefined],
    ['a repeated field', (row: Row) => JSON.stringify(claim(row)).replace('"value":""', '"value":"Jump the gap instead.","value":""'),
      { notAssessed: 1 }, undefined]
  ])('withholds a complete selection that also carries %s', (_name, forged, counts, resolution) => {
    const offered = offer([bridge, gate]);
    const [first, second] = offered.rows;
    // Both parts have a valid passage. One fabricated row still invalidates the whole output.
    const reply = `{"claims":[${JSON.stringify(claim(first))},${JSON.stringify(claim(second))},${forged(first, second)}],"notStated":[]}`;
    expect(() => JSON.parse(reply)).not.toThrow();
    expectWithheld(offered, reply, counts);
    if (resolution) expect(offered.citations.at(-1)).toBe(resolution);
  });

  it('omits a detail it cannot verify from a complete selection and says so', () => {
    const offered = offer([bridge, gate]);
    const [first, second] = offered.rows;
    // A passage claim has no text channel, so text in a typed field is an unsupported detail.
    const answer = offered.selector.render(JSON.stringify({ claims: [claim(first), claim(second),
      { ...claim(first), value: 'Jump the gap instead.' }], notStated: [] }));
    expect(answer).toBe(`${bridge} [1]\n\n${gate} [2]\n\n${unverified}`);
    expect(answer).not.toContain('Jump the gap');
    expect(offered.selector.delivery).toBe('PARTIAL');
    expect(offered.traces.at(-1)).toMatchObject({ supported: 2, unsupported: 1, coverageGaps: 0, rejectionReasons: ['UNSUPPORTED'] });
  });

  it('withholds a selection once the evidence it was offered from has changed', () => {
    const offered = offer([bridge, gate]);
    const reply = JSON.stringify({ claims: offered.rows.map(claim), notStated: [] });
    offered.data.evidence![1].text = 'Open the gate by breaking the lock.';
    expect(offered.selector.matchesEvidence()).toBe(false);
    expectWithheld(offered, reply, { citationBindingFailures: 1 });
    expect(offered.citations.at(-1)).toBe('EVIDENCE_BINDING_CONFLICT');
  });

  describe('parts of the question the selected sources do not state', () => {
    const notice = (words: string) => `This answer does not cover this part of your question: ${words}.`;

    it('prints the passages for the other parts and names the missing part in the player\'s words', () => {
      const offered = offer([bridge, gate]);
      const answer = offered.selector.render(JSON.stringify({ claims: [claim(offered.rows[0])], notStated: ['requested topic 2'] }));
      expect(answer).toBe(`${bridge} [1]\n\n${notice('open gate')}`);
      expect(offered.selector.delivery).toBe('PARTIAL');
      expect(offered.selector.notStated).toEqual(['requested topic 2']);
      expect(offered.selector.notStatedNotice).toBe(notice('open gate'));
      expect(offered.selector.matches(answer)).toBe(true);
      expect(offered.traces.at(-1)).toMatchObject({ supported: 1, coverageGaps: 0, substantiveContentSurvived: true });
      // The report is read anew for each reply.
      offered.selector.render(JSON.stringify({ claims: offered.rows.map(claim), notStated: [] }));
      expect(offered.selector.notStated).toEqual([]);
      expect(offered.selector.notStatedNotice).toBeUndefined();
    });

    it('rejects a choice that selects and disclaims the same passage', () => {
      const offered = offer([bridge, gate]);
      expectWithheld(offered, JSON.stringify({ claims: offered.rows.map(claim), notStated: ['requested topic 2'] }),
        { rejectionReasons: ['COVERAGE_GAP'] });
    });

    it('cannot hide a supplied guide behind an unstated part and take credit for its citation', () => {
      const offered = offer([bridge, gate], input, false, ['candidate-0']);
      expectWithheld(offered, JSON.stringify({ claims: offered.rows.map(claim), notStated: ['requested topic 1'] }),
        { coverageGaps: 1, rejectionReasons: ['COVERAGE_GAP'] });
      expect(offered.selector.render(JSON.stringify({ claims: offered.rows.map(claim), notStated: [] })))
        .toBe(`${bridge} [1]\n\n${gate} [2]`);
    });

    it.each([
      ['with no passage selected', () => [] as Row[]],
      ['with every passage selected', (rows: Row[]) => rows]
    ])('delivers nothing when every part is reported as not stated, %s', (_name, selected) => {
      const offered = offer([bridge, gate]);
      expectWithheld(offered, JSON.stringify({ claims: selected(offered.rows).map(claim), notStated: parts.map(({ part }) => part) }),
        { supported: 0, coverageGaps: 2, rejectionReasons: ['COVERAGE_GAP'] });
      // The caller reports the gap by part instead of an invalid answer.
      expect(offered.selector.notStated).toEqual(['requested topic 1', 'requested topic 2']);
    });

    it.each([
      ['a part that was not listed', ['requested topic 9']],
      ['words in place of a listed part', ['open gate']],
      ['the same part twice', ['requested topic 2', 'requested topic 2']],
      ['a value that is not a part', [2]],
      ['a report that is not a list', 'requested topic 2']
    ])('withholds a selection that reports %s', (_name, notStated) => {
      const offered = offer([bridge, gate]);
      expectWithheld(offered, JSON.stringify({ claims: offered.rows.map(claim), notStated }),
        { supported: 0, citationBindingFailures: 1, rejectionReasons: ['EVIDENCE_BINDING'] });
      expect(offered.selector.notStated).toEqual([]);
    });

    it('withholds a report of one missing part that selects nothing for the other', () => {
      const offered = offer([bridge, gate]);
      expectWithheld(offered, JSON.stringify({ claims: [], notStated: ['requested topic 2'] }), { citationBindingFailures: 1 });
      expect(offered.selector.notStated).toEqual([]);
    });

    it('accepts no report where the catalog lists no parts of the question', () => {
      const request = { game: 'Star Wars: The Old Republic', mode: 'guide' as const, requestedVersion: '8.0',
        prompt: 'All right, let’s test it. Tell me more about Ventures in Star Wars: The Old Republic 8.0.' };
      const gameplay = 'SWTOR Classic Ventures require a new character and begin with a sequence of class objectives on Veteran difficulty.';
      const offered = offer([gameplay], request, true);
      expect(offered.listed).toEqual([]);
      expect((offered.selector.format.json_schema.schema as { required: string[] }).required).toEqual(['claims']);
      expectWithheld(offered, JSON.stringify({ claims: offered.rows.map(claim), notStated: [] }), { citationBindingFailures: 1 });
      expect(offered.selector.render(JSON.stringify({ claims: offered.rows.map(claim) }))).toBe(`${gameplay} [1]`);
    });

    it('lists the parts of a hinted question in the player\'s words and excuses no passage of its subject', () => {
      const request = { game: 'Larkspur Workshop', mode: 'guide' as const,
        prompt: 'I have almost no room in storage. For the sail repair kit in Larkspur Workshop, can you tell me each ingredient and how many to pack?' };
      const kit = 'The sail repair kit is assembled at the workbench from canvas patches and waxed thread.';
      // Read on the player's words alone, no part of this question is supported, so nothing can be selected.
      expect(offer([kit], request).offered).toBe(false);
      const coverageIntent = resolveGamingCoverageIntent(request, 'sail repair kit crafting recipe', ['recipe ingredients and the amount of each']);
      expect(coverageIntent).toMatchObject({ hintedSubject: true });
      const offered = offer([kit], { ...request, coverageIntent });
      // The hint decides that the passage is about the question. The parts stay the server's reading of the question.
      expect(offered.rows).toEqual([expect.objectContaining({ covers: ['requested topic'], text: kit })]);
      expect(offered.listed).toEqual([{ part: 'requested topic 1', words: 'almost no room storage sail repair kit each' },
        { part: 'requested topic 2', words: 'many pack' }]);
      expect(offered.selector.sourceCatalog).not.toContain('crafting recipe');
      const answer = offered.selector.render(JSON.stringify({ claims: offered.rows.map(claim), notStated: ['requested topic 2'] }));
      expect(answer).toBe(`${kit} [1]\n\n${notice('many pack')}`);
      expect(offered.selector.delivery).toBe('PARTIAL');
      expectWithheld(offered, JSON.stringify({ claims: [], notStated: ['requested topic 2'] }), { citationBindingFailures: 1 });
      expectWithheld(offered, JSON.stringify({ claims: [], notStated: ['requested topic 1', 'requested topic 2'] }),
        { coverageGaps: 2, rejectionReasons: ['COVERAGE_GAP'] });
      expect(offered.selector.notStated).toEqual(['requested topic 1', 'requested topic 2']);
    });
  });
});

describe('delivery rule for checked prose', () => {
  const accepted = { requirement: 'requested topic', evidenceIds: ['record-0'], accepted: true, reason: 'COVERED' as const };
  const unread = { requirement: 'factual integrity', evidenceIds: [], accepted: false, reason: 'NOT_ASSESSED' as const };
  const mismatch = { requirement: 'factual integrity', evidenceIds: [], accepted: false, reason: 'CITATION_MISMATCH' as const };

  // Guide, build and meta prose share one rule. A statement that no check
  // could assess withholds the answer, because nothing verified it.
  it('delivers checked prose in any mode only when every assessment accepts it', () => {
    expect(hasGamingAnswerClaimCoverage([accepted])).toBe(true);
    expect(hasGamingAnswerClaimCoverage([accepted, unread])).toBe(false);
    expect(hasGamingAnswerClaimCoverage([accepted, mismatch])).toBe(false);
    expect(hasGamingAnswerClaimCoverage([{ ...accepted, accepted: false, reason: 'UNSUPPORTED_CLAIM' as const }])).toBe(false);
    expect(hasGamingAnswerClaimCoverage([])).toBe(false);
  });
});
