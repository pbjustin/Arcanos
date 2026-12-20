import { createGamingEvidenceClaims, requiresGamingEvidenceClaims } from '../src/services/gamingAnswerIntegrity.js';
import { assessGamingRequestCoverage } from '../src/shared/gaming/gamingClearEvidence.js';
import { buildGamingRequestRequirements, scopeGamingEvidenceParagraphs } from '../src/shared/gaming/gamingRetrievalPolicy.js';
import type { GamingStoredKnowledgeContext } from '../src/shared/gaming/gamingStoredEvidenceCore.js';

const game = 'Skyrim';
const conversion = 'Transmute Mineral Ore turns iron ore into silver ore.';
const alternative = 'If silver ore is already present, Transmute Mineral Ore converts silver ore into gold ore first.';

function acquired(game: string, ...texts: string[]): GamingStoredKnowledgeContext {
  const fetchedAt = '2026-10-11T00:00:00.000Z';
  const sources = texts.map((text, index) => ({ sourceId: `source-${index}`, url: `https://guides.example.org/source-${index}`,
    game, fetchedAt, sourceType: 'supplied', origin: 'live' as const, snippet: text }));
  return { context: texts.join('\n\n'), sources, evidence: texts.map((text, index) => ({ recordId: `record-${index}`,
    sourceId: sources[index].sourceId, revisionId: 'revision', publicUrl: sources[index].url, recordType: 'guide', text,
    lexicalScore: 1, combinedScore: 1, provenance: { fetchedAt } })) };
}

function passageAnswer(input: { game: string; prompt: string; mode: 'guide' }, knowledge: GamingStoredKnowledgeContext) {
  const coverage = assessGamingRequestCoverage(input, knowledge);
  expect(requiresGamingEvidenceClaims(input, knowledge, coverage)).toBe(true);
  const selector = createGamingEvidenceClaims(input, knowledge, coverage, [], () => undefined, () => undefined, false)!;
  const [entry] = JSON.parse(selector.sourceCatalog.split('\n')[1]);
  const passage = { evidenceId: entry.id, subjectId: entry.subjectId, relation: 'passage', attribute: '', value: '', unit: '', condition: '' };
  return { selector, answer: () => selector.render(JSON.stringify({ claims: [passage] })) };
}

describe('evidence coverage for a named conversion', () => {
  it.each([
    'What does Transmute Mineral Ore do to iron ore in Skyrim?',
    'Okay, quick one. Got a pile of iron ore in Skyrim. What can I turn it into with Transmute Mineral Ore?'
  ])('uses the named input and keeps the source priority clause attached: %s', prompt => {
    const input = { game, prompt, mode: 'guide' as const };
    const text = conversion + '\n\n' + alternative;
    expect(buildGamingRequestRequirements(input)).toEqual([
      { requirement: 'requested conversion', relation: 'subject', terms: ['transmute', 'mineral', 'ore'], conversionInput: 'iron ore' }
    ]);
    const scoped = scopeGamingEvidenceParagraphs(text, input);
    expect(scoped).toBe(conversion + ' ' + alternative);
    expect(assessGamingRequestCoverage(input, acquired(game, scoped)).coverageSatisfied).toBe(true);
    const bound = passageAnswer(input, acquired(game, scoped));
    expect(bound.answer()).toBe(scoped + ' [1]');
    expect(bound.selector.matches(scoped + ' [2]')).toBe(false);
    expect(assessGamingRequestCoverage(input, acquired(game, 'Transmute Mineral Ore turns silver ore into gold ore.')).coverageSatisfied).toBe(false);
  });

  it('withholds competing primary outcomes for the same mechanic and input', () => {
    const input = { game, mode: 'guide' as const, prompt: 'What does Transmute Mineral Ore do to iron ore?' };
    const bound = passageAnswer(input, acquired(game, conversion, 'Transmute Mineral Ore turns iron ore into gold ore.'));
    expect(bound.answer).toThrow('Gaming evidence claims rejected');
  });

  it('leaves an independent question in the request', () => {
    expect(buildGamingRequestRequirements({ game, mode: 'guide',
      prompt: 'What does Transmute Mineral Ore do to iron ore? Where can I find iron ore?' }))
      .toHaveLength(2);
  });

  it('binds a player’s explicit conversion action even if the name does not contain its verb', () => {
    const input = { game: 'Ivory Clockwork', mode: 'guide' as const,
      prompt: 'Got a pile of plain dust. What can I turn it into with Runic Infuser?' };
    const text = 'Runic Infuser turns plain dust into bright powder.';
    expect(scopeGamingEvidenceParagraphs(text, input)).toBe(text);
    expect(passageAnswer(input, acquired(input.game, text)).answer()).toBe(text + ' [1]');
  });
});

it.each([
  ['Elden Ring', 'I’m just starting Elden Ring. What changes when I pick a different starting class in character creation?'],
  ['Grand Theft Auto IV', 'New to GTA IV. What’s one practical thing the linked beginner guide suggests before I get too far?']
])('does not invent a second obligation from the player’s experience in %s', (game, prompt) => {
  expect(buildGamingRequestRequirements({ game, prompt, mode: 'guide' })).toEqual([]);
});

it('keeps the early availability statement with the weapon-upgrade method it qualifies', () => {
  const input = { game: 'Elden Ring', mode: 'guide' as const, prompt: 'How do I upgrade my weapons near the start?' };
  const method = 'Use the smithing table at the Church of Elleh and spend Smithing Stones to reinforce armaments.';
  const access = 'New players can use this table before visiting a smith.';
  const scoped = scopeGamingEvidenceParagraphs(method + ' ' + access, input);
  expect(scoped).toBe(method + ' ' + access);
  const knowledge = acquired(input.game, scoped);
  expect(assessGamingRequestCoverage(input, knowledge).coverageSatisfied).toBe(true);
  expect(passageAnswer(input, knowledge).answer()).toBe(scoped + ' [1]');
  expect(assessGamingRequestCoverage(input, acquired(input.game, method)).coverageSatisfied).toBe(false);
  expect(assessGamingRequestCoverage(input, acquired(input.game, method + ' New players can use this forge before visiting a smith.')).coverageSatisfied).toBe(false);
});
