import { describe, expect, test } from '@jest/globals';
import { createDefaultTrinityReasoningHonesty } from '../src/core/logic/trinityHonesty.js';
import { buildFinalArcanosMessages } from '../src/core/logic/trinityStages.js';
import { assessGamingAnswerCoverage, checkGamingAnswerIntegrity } from '../src/services/gamingAnswerIntegrity.js';
import { createGamingGameplaySelection } from '../src/services/gamingGameplaySelection.js';
import { assessGamingClearEvidence, assessGamingRequestCoverage } from '../src/shared/gaming/gamingClearEvidence.js';
import type { GamingStoredKnowledgeContext } from '../src/shared/gaming/gamingStoredEvidenceCore.js';

// Independently authored before the selector was implemented. These synthetic
// cases start with selected evidence. The reasoning draft and final ID choice
// are fixtures. Neither the model's paraphrase accuracy nor retrieval is measured.
const cases = [
  {
    game: 'Stardew Valley', prompt: 'So what do Preserves Jars do? Cite your sources.',
    source: 'Preserves Jars let you turn fruit into jelly.',
    expected: 'Preserves Jars let you turn fruit into jelly.',
    proposal: 'Pop fruit into Preserves Jars and out comes jelly.',
    invalid: ['Preserves Jars turn jelly into fruit.', 'Preserves Jars turn fruit into wine.',
      'Preserves Jars do not turn fruit into jelly.']
  },
  {
    game: 'Minecraft', edition: 'Java', prompt: 'What are Hoppers used for? Cite your sources.',
    source: 'Hoppers move items between containers.',
    expected: 'Hoppers move items between containers.',
    proposal: 'A Hopper shuttles things from one container to the next.',
    invalid: ['Hoppers duplicate items between containers.', 'Hoppers move items between containers only in Bedrock Edition.',
      'Hoppers move items between containers. They also grant extra experience.']
  },
  {
    game: 'Cloud Fallow', prompt: 'Help me beat the quest "Paper Kites". Cite your sources.',
    source: 'To finish Paper Kites, bring 3 kites to Orin without crossing the bridge.',
    expected: 'bring 3 kites to Orin without crossing the bridge.',
    proposal: 'Steer clear of the bridge on your way to hand Orin 3 kites.',
    invalid: ['Bring 3 kites to Orin.', 'Bring 3 kites to Orin after crossing the bridge.',
      'Bring 4 kites to Orin without crossing the bridge.', 'Bring 3 kites to Iris without crossing the bridge.',
      'For Lost Bells, bring 3 kites to Orin without crossing the bridge.']
  },
  {
    game: 'Brass Nomads', prompt: 'How can we clear the mission "Copper Dawn"? Cite your sources.',
    source: 'Copper Dawn: Ride to Sable Point. Follow the amber markers. The mission ends.',
    expected: 'Ride to Sable Point. Follow the amber markers.',
    proposal: 'Use the amber markers as your guide while riding out to Sable Point.',
    invalid: ['Ride to Sable Bay. Follow the amber markers.', 'Ride to Sable Point. Disregard the amber markers.',
      'Ride to Sable Point. Follow the violet markers.', 'For Copper Noon, ride to Sable Point. Follow the amber markers.']
  },
  {
    game: 'Lakebound Atlas', prompt: 'Okay so how do Echo Reeds work? Cite your sources.',
    source: 'Echo Reeds restore 12 stamina only when submerged.',
    expected: 'Echo Reeds restore 12 stamina only when submerged.',
    proposal: 'You get 12 stamina back from Echo Reeds, but only underwater.',
    invalid: ['Echo Reeds restore 12 stamina.', 'Echo Reeds restore 12 stamina only when dry.',
      'Echo Reeds restore 21 stamina only when submerged.', 'Echo Reeds restore 12 stamina only when submerged. They also grant gold.']
  }
];

function fixture({ game, prompt, edition, source }: typeof cases[number]) {
  const input = { game, prompt, edition, mode: 'guide' as const };
  const fetchedAt = '2026-11-12T10:10:10Z';
  const url = 'https://answers.example/guide';
  const knowledge: GamingStoredKnowledgeContext = { context: source,
    sources: [{ game, edition, sourceId: 'src', url, snippet: source, sourceType: 'supplied', fetchedAt }],
    evidence: [{ sourceId: 'src', revisionId: 'r1', recordId: 'rec', recordType: 'guide', publicUrl: url, text: source,
      lexicalScore: 1, combinedScore: 1, provenance: { fetchedAt } }] };
  const coverage = assessGamingRequestCoverage(input, knowledge);
  knowledge.clearEvidenceAssessment = assessGamingClearEvidence(input, knowledge, { now: new Date(fetchedAt) });
  expect(coverage.coverageSatisfied).toBe(true);
  expect(knowledge.clearEvidenceAssessment.decision).toBe('accept');
  const selection = createGamingGameplaySelection(input, knowledge, coverage)!;
  expect(selection).toBeDefined();
  const { facts } = JSON.parse(selection.sourceCatalog) as { facts: { id: string }[] };
  expect(facts).toHaveLength(1);
  return { input, knowledge, coverage, selection, id: facts[0].id };
}

describe('held-out gameplay drafts and canonical final answers', () => {
  test.each(cases)('$game keeps the original question, selects the full instruction and cites the source', entry => {
    const { input, knowledge, coverage, selection, id } = fixture(entry);
    const messages = buildFinalArcanosMessages('', input.prompt, entry.proposal, {
      canBrowse: false, canVerifyProvidedData: true, canVerifyLiveData: false,
      canConfirmExternalState: false, canPersistData: false, canCallBackend: false
    }, createDefaultTrinityReasoningHonesty(), {
      requestedVerbosity: 'normal', maxWords: null, answerMode: 'direct', debugPipeline: false, strictUserVisibleOutput: true
    }, undefined, undefined, undefined, false, undefined, selection);
    expect(messages).toEqual(expect.arrayContaining([
      expect.objectContaining({ role: 'user', content: expect.stringContaining(input.prompt) }),
      expect.objectContaining({ role: 'user', content: selection.sourceCatalog }),
      expect.objectContaining({ role: 'assistant', content: expect.stringContaining(entry.proposal) })
    ]));
    expect(selection.format.json_schema).toMatchObject({ name: 'gaming_gameplay_selection_v1', strict: true });
    const answer = selection.render(JSON.stringify({ claims: [id] }));
    expect(selection.matches(answer)).toBe(true);
    const steps = entry.expected.split(/(?<=[.!])\s+/u);
    const lines = answer.split('\n').filter(line => !line.startsWith('### '));
    expect(lines.map(line => line.replace(/^\d+\. /u, '').toLowerCase()))
      .toEqual(steps.map(step => step.toLowerCase() + ' [1]'));
    expect(answer).not.toContain(entry.proposal);
    expect(checkGamingAnswerIntegrity({ answer, knowledge, prompt: input.prompt, advisory: false })).toBeUndefined();
    expect(assessGamingAnswerCoverage(answer, input, knowledge, coverage))
      .toEqual([expect.objectContaining({ accepted: true, evidenceIds: ['rec'] })]);
  });

  test.each(cases.flatMap(entry => entry.invalid.map(claim => ({ entry, claim }))))(
    'rejects a valid citation and ID paired with "$claim"', ({ entry, claim }) => {
      const { input, knowledge, coverage, selection, id } = fixture(entry);
      const answer = claim + ' [1]';
      expect(checkGamingAnswerIntegrity({ answer, knowledge, prompt: input.prompt, advisory: false })).toBeUndefined();
      expect(assessGamingAnswerCoverage(answer, input, knowledge, coverage))
        .toEqual([expect.objectContaining({ accepted: false })]);
      const approved = selection.render(JSON.stringify({ claims: [id] }));
      expect(selection.matches(answer)).toBe(false);
      expect(selection.matches(approved + ' ' + answer)).toBe(false);
      expect(() => selection.render(JSON.stringify({ claims: [id], answer }))).toThrow();
      expect(selection.matches(approved)).toBe(false);
    });

  test('a valid ID from a different game cannot be replayed even with identical record and revision IDs', () => {
    const { id } = fixture(cases[0]);
    const { selection } = fixture(cases[1]);
    expect(() => selection.render(JSON.stringify({ claims: [id] }))).toThrow();
  });
});
