import { describe, expect, it } from '@jest/globals';
import { createGamingEvidenceClaims } from '../src/services/gamingAnswerIntegrity.js';
import { assessGamingRequestCoverage } from '../src/shared/gaming/gamingClearEvidence.js';
import { resolveGamingCoverageIntent, scopeGamingEvidenceParagraphs, scopeGamingGuideBlocks } from '../src/shared/gaming/gamingRetrievalPolicy.js';
import { formatStoredGamingEvidence, GAMING_STORED_APPLICABILITY_VERSION, projectStoredGamingEvidenceCandidates,
  type GamingStoredKnowledgeInput } from '../src/shared/gaming/gamingStoredEvidenceCore.js';

const game = 'Tidal Archive';
const limits = { chunkChars: 1_000, maxChunks: 2, maxSources: 1, maxContextChars: 3_000, structuredEvidenceChars: 800 };
const prompt = 'How do I open the sluice?';
const action = 'Pull the chain to open the sluice.';

/** Follow the stored and transient record selector through to the actual offered text. */
function passages(text: string, overrides: Partial<GamingStoredKnowledgeInput> = {}) {
  const request: GamingStoredKnowledgeInput = { game, prompt, mode: 'guide', requireRequestCoverage: true, ...overrides };
  const contentHash = 'b'.repeat(64);
  const selected = projectStoredGamingEvidenceCandidates([{
    sourceId: 'guide', revisionId: 'revision', recordId: 'record', recordType: 'guide',
    sourceType: 'supplied', gameName: game, title: null, searchText: text, normalized: { text },
    publicUrl: 'https://guides.example.org/tidal-archive/locks', fetchedAt: new Date('2026-11-12T12:00:00Z'),
    publishedAt: null, contentHash, provenance: { acquiredApplicability: {
      extractorVersion: GAMING_STORED_APPLICABILITY_VERSION, contentHash, game
    } }, relevance: 1
  }], request, limits);
  const knowledge = formatStoredGamingEvidence(selected, request, limits);
  const coverage = assessGamingRequestCoverage(request, knowledge);
  const selector = createGamingEvidenceClaims(request, knowledge, coverage, [], () => undefined, () => undefined, false);
  if (!selector) return [];
  const rows: Array<{ text: string }> = JSON.parse(selector.sourceCatalog.split('\n')[1]);
  return rows.map(row => row.text);
}

describe('qualification ownership before and after block selection', () => {
  it('keeps an unpunctuated list restriction with its independently conditioned command', () => {
    const guarded = 'Enter the harbor tunnel to escape the storm only if you have a pass.';
    const restriction = 'Only if the watch cannot see you enter';
    expect(passages(guarded + '\n' + restriction, { prompt: 'How do I escape the storm with the harbor tunnel?' }))
      .toEqual([guarded + ' ' + restriction]);
  });

  it('retains the acquired prerequisite list in order, without treating its items as independent claims', () => {
    const list = ['Requirements', 'Two copper keys', 'A chain hook'];
    const rows = passages([...list, action].join('\n'));
    expect(rows).toHaveLength(1);
    expect(rows[0].replace(/\s+/gu, ' ')).toEqual([...list, action].join(' '));
  });

  it.each(['Before patch 1.2', 'Hard mode', 'Common mistakes', 'Obsolete instructions', 'Myths'])(
    'does not offer instructions under %s for an unqualified request', label => {
      expect(passages(label + '\n' + action)).toEqual([]);
    });

  it('keeps an applicable instruction when a neighboring section is explicitly incompatible', () => {
    const step = 'Use the control panel to open the sluice.';
    const text = ['Hard mode', action, 'Normal mode', step].join('\n');
    expect(passages(text, { difficulty: 'Normal' })).toEqual([step]);
    expect(passages(text, { difficulty: 'Hard' })).toEqual([action]);
  });

  it('cannot promote a punctuated title or an instruction explicitly disavowed in the next paragraph', () => {
    expect(passages('## Pull the chain to open the sluice!\nMeet the ferryman by the dock.')).toEqual([]);
    expect(passages(action + '\nThe above instruction is wrong.')).toEqual([]);
    expect(scopeGamingGuideBlocks(action, { game, prompt, mode: 'guide' }, ['Common mistakes'])).toBe('');
  });

  it('retains independently factual prose in a heading while rejecting a title mixed with a command', () => {
    const facts = 'The sluice has a control wheel. The wheel opens the sluice.';
    const request = { game, prompt, mode: 'guide' as const };
    expect(scopeGamingGuideBlocks('# ' + facts, request)).toBe(facts);
    expect(scopeGamingGuideBlocks('# ' + facts + '\nThe above claim is false.', request)).toBe('');
    expect(scopeGamingGuideBlocks('## Sluice operations. ' + action, request)).toBe('');
    expect(scopeGamingGuideBlocks('# Pull the chain. The chain opens the sluice.', request)).toBe('');
  });

  it('keeps a location change after a checkpoint with the first location', () => {
    const input = { game, mode: 'guide' as const, prompt: 'Where is the Harbor Key in Tidal Archive?' };
    const coverageIntent = resolveGamingCoverageIntent(input, 'Harbor Key', ['Location of the Harbor Key'],
      { interpretation: 'Location of the Harbor Key' });
    const passage = 'The Harbor Key is in the workshop. After the storm chapter it moves to the lighthouse.';
    expect(passages(passage, { ...input, coverageIntent })).toEqual([passage]);
  });

  const conversion = 'Mineral Conversion turns tin ore into bronze ore.';
  const request = { game, mode: 'guide' as const, prompt: 'What does Mineral Conversion do to tin ore?' };
  it.each(['Bronze ore is always converted to gold before any tin is used.',
    'The spell converts your bronze ore to gold first.', 'It prioritizes bronze ore before tin ore.'])(
    'retains the priority of the competing input through the catalog for %s', priority => {
      const pair = conversion + ' ' + priority;
      expect(scopeGamingEvidenceParagraphs(pair, request)).toBe(pair);
      expect(passages(conversion + '\n' + priority, request)).toEqual([pair]);
    });

  it('rejects priority borrowed from an unrelated conversion', () => {
    expect(scopeGamingEvidenceParagraphs(conversion + ' Wood is converted to ash first.', request)).toBe(conversion);
    expect(scopeGamingEvidenceParagraphs(conversion + ' Royal Forge converts bronze ore first.', request)).toBe(conversion);
  });
});
