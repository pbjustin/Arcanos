import { describe, expect, test } from '@jest/globals';
import { assessGamingAnswerCoverage } from '../src/services/gamingAnswerIntegrity.js';
import { createGamingGameplaySelection } from '../src/services/gamingGameplaySelection.js';
import { assessGamingClearEvidence, assessGamingRequestCoverage } from '../src/shared/gaming/gamingClearEvidence.js';
import type { GamingStoredKnowledgeContext } from '../src/shared/gaming/gamingStoredEvidenceCore.js';

// Three independently sourced records for two requirements. The provider may
// select the last source first, but cannot renumber it or merge two routes.
function fixture(game: string, prompt: string, texts: string[]) {
  const input = { game, prompt, mode: 'guide' as const };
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
  const prompt = 'How do I finish the quest “Clocktower Run”? How do I complete the mission “Distant Ember”?';
  const routes = ['To finish Clocktower Run, bring 4 keys to Oren without crossing the courtyard.',
    'To finish Distant Ember, deliver the lantern to Quill.',
    'To finish Clocktower Run, deliver 4 keys to Oren without crossing the courtyard.'];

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
    expect(delivered).toBe(answer + "\n\nI can't browse for additional sources here.");
    expect(selected.coverageText(delivered)).toBe(answer);
    expect(decisions(selected.coverageText(delivered)).every(row => row.accepted)).toBe(true);
    for (const change of [delivered + '\n\nGo to Vale instead. [1]', delivered.replace('4 keys', '40 keys'),
      delivered.replace('without crossing', 'after crossing'), delivered.replace('[3]', '[2]'),
      delivered.replace('Oren', 'Vale'), delivered.replace("can't", 'can')]) {
      expect(selected.coverageText(change)).toBe(change);
      expect(decisions(selected.coverageText(change)).some(row => !row.accepted)).toBe(true);
    }
    expect(() => selected.present(delivered, metadata)).toThrow();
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
