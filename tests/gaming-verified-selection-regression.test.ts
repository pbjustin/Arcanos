import { describe, expect, test } from '@jest/globals';
import { assessGamingAnswerCoverage } from '../src/services/gamingAnswerIntegrity.js';
import { createGamingGameplaySelection } from '../src/services/gamingGameplaySelection.js';
import { buildGamingRequestRequirements, gamingCompletionProcedures } from '../src/shared/gaming/gamingRetrievalPolicy.js';
import { assessGamingClearEvidence, assessGamingRequestCoverage } from '../src/shared/gaming/gamingClearEvidence.js';
import type { GamingStoredKnowledgeContext } from '../src/shared/gaming/gamingStoredEvidenceCore.js';

// Three independently sourced records for two requirements. The provider may
// select the last source first, but cannot renumber it or merge two routes.
function fixture(game: string, prompt: string, texts: string[], procedureFocus?: string) {
  const input = { game, prompt, mode: 'guide' as const, procedureFocus };
  const fetchedAt = '2026-12-15T00:00:00Z';
  const sources = texts.map((snippet, i) => ({ game, snippet, fetchedAt, sourceType: 'supplied',
    sourceId: 'guide-' + i, url: 'https://guides.example/' + i }));
  const knowledge: GamingStoredKnowledgeContext = { context: texts.join('\n'), sources,
    evidence: sources.map(({ sourceId, snippet, url }, i) => ({
      sourceId, recordId: 'record-' + i, revisionId: 'revision-' + i, publicUrl: url,
      text: snippet, recordType: 'guide', lexicalScore: 1, combinedScore: 1, provenance: { fetchedAt }
    })) };
  const coverage = assessGamingRequestCoverage(input, knowledge);
  knowledge.clearEvidenceAssessment = assessGamingClearEvidence(input, knowledge,
    { now: new Date(fetchedAt), requireRequestCoverage: true });
  expect(coverage.coverageSatisfied).toBe(true);
  expect(knowledge.clearEvidenceAssessment.decision).toBe('accept');
  const selection = createGamingGameplaySelection(input, knowledge, coverage);
  const render = (...numbers: number[]) => {
    const { facts } = JSON.parse(selection!.sourceCatalog) as { facts: Array<{ id: string; source: number }> };
    const claims = numbers.map(source => facts.find(fact => fact.source === source)!.id);
    return selection!.render(JSON.stringify({ claims }));
  };
  const decisions = (answer: string) => assessGamingAnswerCoverage(answer, input, knowledge, coverage);
  return { selection, render, decisions };
}

describe('choosing among verified sources for independent objectives', () => {
  test.each([
    ['I’m stuck on the quest “Cinder Echo” — help!', 'To finish Cinder Echo, you must attune the three mirrors without touching the dial.'],
    ['“Cinder Echo” — how can I finish it?', 'To finish Cinder Echo, you need to harmonize the chimes before sunset.'],
    ['A walkthrough for Cinder Echo, please?', 'To finish Cinder Echo, you must inscribe the rune after dusk.']
  ])('binds a proposed objective to the literal player span and the full source instruction for %s', (question, text) => {
    const { render, selection } = fixture('Ivory Ridge', question, [text], 'Cinder Echo');
    const answer = render(1);
    expect(answer).toContain('### Cinder Echo');
    expect(answer.toLowerCase()).toContain(text.split(', ')[1] + ' [1]');
    expect(selection!.matches(answer.replace(/ (?:without|before|after).+?\./u, '.'))).toBe(false);
  });

  test.each(['Where is Cinder Echo?', 'How do I avoid Cinder Echo?', 'How can I finish Cinder Echo without using the map?',
    'Cinder Echo II — how can I finish it?', 'Do not finish Cinder Echo.', 'Can I finish my build before Cinder Echo?',
    'Tell me about Cinder Echo.', 'What is the strategy to beat Cinder Echo?', 'How to beat the Cinder Echo boss?',
    'Is Cinder Echo complete?', 'Walkthrough for “The Cinder Echo”', 'How do I finish “Other Echo”?'])('cannot manufacture a completion from a proposed name for %s', prompt => {
    const request = { game: 'Ivory Ridge', prompt, mode: 'guide' as const, procedureFocus: 'Cinder Echo' };
    expect(buildGamingRequestRequirements(request).map(item => item.completionTitle)).not.toContain('Cinder Echo');
  });

  test.each([
    'To finish Other Echo, harmonize the chimes.', 'To finish Cinder Echo, do not harmonize the chimes.',
    'To finish Cinder Echo, you must avoid harmonizing the chimes.', 'To finish Cinder Echo, harmonize the chimes unless muted.',
    'To finish Cinder Echo, you must consult the guide.', 'To finish Cinder Echo, you must use it.',
    'To finish Cinder Echo, you can no longer reach the gong.', 'To finish Cinder Echo, maybe the player succeeds.',
    'To finish Cinder Echo, you can neither turn left nor turn right.',
    'To finish Cinder Echo, only the first player wins.', 'To finish Cinder Echo, once the clock strikes midnight.',
    'To finish Cinder Echo, taking the eastern path grants a bonus.',
    'To finish Cinder Echo, you must harmonize the chimes. Only after sunrise.',
    'You must have the tuning fork. To finish Cinder Echo, you must harmonize the chimes.',
    'To finish Cinder Echo, you must harmonize the chimes. Never harmonize the chimes.'
  ])('an unfamiliar verb cannot bypass attribution, polarity or a separate qualification in %s', source => {
    expect(gamingCompletionProcedures(source, 'Cinder Echo')).toEqual([]);
  });

  test('a passive effect can be selected without paraphrasing its conditions or amount', () => {
    const text = 'Cloud Spindles can be used to refract 3 beams only at dusk.';
    const { render, selection } = fixture('Amber Chasm', 'What do Cloud Spindles do?', [text]);
    const answer = render(1);
    expect(answer).toBe(text + ' [1]');
    expect(selection!.matches(answer.replace('3', '4'))).toBe(false);
    expect(selection!.matches(answer.replace(' only at dusk', ''))).toBe(false);
  });

  const prompt = 'How do I finish the quest “Clocktower Run”? How do I complete the mission “Distant Ember”?';
  const routes = ['To finish Clocktower Run, bring 4 keys to Oren without crossing the courtyard.',
    'To finish Distant Ember, deliver the lantern to Quill.',
    'To finish Clocktower Run, deliver 4 keys to Oren without crossing the courtyard.'];

  test('a shared completion predicate still needs an independently attributed procedure for each named objective', () => {
    const both = 'How do I finish the quest “Clocktower Run” and the mission “Distant Ember”?';
    const { render } = fixture('Aurora Drift', both, routes);
    expect(() => render(1)).toThrow();
    expect(render(2, 1)).toContain('### Distant Ember\n1. Deliver the lantern to Quill. [2]');
    expect(buildGamingRequestRequirements({ game: 'Aurora Drift', prompt: both.replace('the mission', 'where is') })[1].completionTitle)
      .toBeUndefined();
  });

  test('a non-first route keeps its wording and original citation in player question order', () => {
    const { selection, render, decisions } = fixture('Aurora Drift', prompt, routes);
    const answer = render(2, 3);
    expect(answer).toBe('### Clocktower Run\n1. Deliver 4 keys to Oren without crossing the courtyard. [3]\n\n'
      + '### Distant Ember\n1. Deliver the lantern to Quill. [2]');
    expect(decisions(answer).map(row => row.reason)).toEqual(['COVERED', 'COVERED']);
    for (const change of [answer.replace('[3]', '[1]'), answer.replace(' without crossing the courtyard', ''),
      answer.replace('Oren', 'Quill')]) {
      expect(selection!.matches(change)).toBe(false);
      expect(decisions(change).some(row => !row.accepted)).toBe(true);
    }
    const alternate = render(1, 2);
    expect(alternate).toContain('Bring 4 keys to Oren without crossing the courtyard. [1]');
    expect(selection!.matches(alternate)).toBe(true);
    expect(selection!.matches(answer)).toBe(false);
  });

  test('two valid IDs for one objective cannot replace a missing objective or combine competing routes', () => {
    const { selection, render } = fixture('Aurora Drift', prompt, routes);
    const answer = render(3, 2);
    expect(selection!.matches(answer)).toBe(true);
    expect(() => render(1, 3)).toThrow();
    expect(selection!.matches(answer)).toBe(false);
    expect(() => render(1, 2, 3)).toThrow();
  });

  test('only a bound notice may be separated from the body of a multi-objective delivery', () => {
    const { selection, render, decisions } = fixture('Aurora Drift', prompt, routes);
    const selected = selection!;
    const answer = render(2, 3);
    const metadata = { responseMode: 'partial_refusal' as const, achievableSubtasks: [], evidenceTags: [],
      blockedSubtasks: ['Browse for additional sources.'], userVisibleCaveats: ['Go to Vale instead. [1]'] };
    const delivered = selected.present(answer, metadata);
    expect(selected.matchesDelivery(delivered)).toBe(true);
    expect(selected.matchesDelivery(answer)).toBe(false);
    expect(delivered).toBe(answer + "\n\nI can't browse for additional sources here.");
    expect(selected.coverageText(delivered)).toBe(answer);
    expect(decisions(selected.coverageText(delivered)).every(row => row.accepted)).toBe(true);
    for (const change of [delivered + '\n\nGo to Vale instead. [1]', delivered.replace('4 keys', '40 keys'),
      delivered.replace('without crossing', 'after crossing'), delivered.replace('[3]', '[2]'),
      delivered.replace('Oren', 'Vale'), delivered.replace("can't", 'can')]) {
      expect(selected.coverageText(change)).toBe(change);
      expect(selected.matchesDelivery(change)).toBe(false);
      expect(decisions(selected.coverageText(change)).some(row => !row.accepted)).toBe(true);
    }
    expect(() => selected.present(delivered, metadata)).toThrow();
    expect(selected.matchesDelivery(delivered)).toBe(false);
    expect(selected.coverageText(delivered)).toBe(delivered);
    expect(() => selected.present(answer, { ...metadata, responseMode: 'refusal' })).toThrow();
    const limited = selected.present(answer, { ...metadata, blockedSubtasks: [] });
    expect(limited).toBe(answer + '\n\nThe available evidence does not establish every requested detail.');
    expect(() => render(1)).toThrow();
    expect(selected.coverageText(limited)).toBe(limited);
  });

  test('equivalent mechanic descriptions retain the selected condition, amount and source', () => {
    const { render, decisions } = fixture('Snowbank Arcade', 'What do Moon Wells and Ash Blooms do?',
      ['Moon Wells restore 8 stamina at dawn.', 'Ash Blooms increase inventory capacity.', 'At dawn, Moon Wells restore 8 stamina.']);
    const answer = render(2, 3);
    expect(answer).toBe('At dawn, Moon Wells restore 8 stamina. [3]\n\nAsh Blooms increase inventory capacity. [2]');
    expect(decisions(answer).map(row => row.accepted)).toEqual([true, true]);
    for (const change of [answer.replace('At dawn, ', ''), answer.replace('8', '18'), answer.replace('[3]', '[2]')]) {
      expect(decisions(change).some(row => !row.accepted)).toBe(true);
    }
  });

  test('a numeric conflict between distinct records withholds the entire selection before any choice', () => {
    const { selection } = fixture('Snowbank Arcade', 'What do Moon Wells and Ash Blooms do?',
      ['Moon Wells restore 8 stamina at dawn.', 'Ash Blooms increase inventory capacity.', 'Moon Wells restore 18 stamina at dawn.']);
    expect(selection).toBeUndefined();
  });
});
