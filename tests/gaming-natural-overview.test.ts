import { describe, expect, it } from '@jest/globals';
import { buildGamingDiscoveryQueries } from '../src/services/gamingSourceDiscovery.js';
import { assessGamingClearEvidence, assessGamingRequestCoverage } from '../src/shared/gaming/gamingClearEvidence.js';
import { classifyGamingClearQuestion } from '../src/shared/gaming/gamingClearPolicy.js';
import { GAMING_SOURCE_POLICY_VERSION } from '../src/shared/gaming/gamingFreshnessCore.js';
import { buildGamingRequestRequirements, buildGamingRetrievalTerms, gamingSemanticTerms }
  from '../src/shared/gaming/gamingRetrievalPolicy.js';
import { requiresGamingLiveCurrentness, resolveGamingFreshnessDisposition } from '../src/shared/gaming/gamingQuestionFreshnessPolicy.js';
import { buildStoredGamingLexicalQuery, formatStoredGamingEvidence, selectGamingCoverageEvidence } from '../src/shared/gaming/gamingStoredEvidenceCore.js';

describe('natural Gaming request scope', () => {
  const game = 'Star Wars: The Old Republic';
  const input = { game, mode: 'guide' as const, requestedVersion: '8.0',
    semanticTerms: gamingSemanticTerms(['Ventures', 'Describe Venture mechanics and types', 'Explain progression and rewards']) };
  const plain = { ...input, prompt: 'Tell me more about ventures in Star Wars: The Old Republic 8.0' };
  const framed = { ...input, prompt: 'All right, let’s test it. ' + plain.prompt };

  it('derives the actual topic without promoting advisory goals to mandatory requirements', () => {
    expect(buildGamingRequestRequirements(framed)).toEqual(buildGamingRequestRequirements(plain));
    expect(buildGamingRetrievalTerms(plain).focusTerms).toEqual(['ventures']);
    expect(buildGamingRetrievalTerms(framed)).toEqual(buildGamingRetrievalTerms(plain));
  });

  it('keeps the scoped search equivalent without leaking framing or hint-only terms', () => {
    expect(buildGamingDiscoveryQueries(framed)).toEqual(buildGamingDiscoveryQueries(plain));
    expect(buildGamingDiscoveryQueries(plain)).toEqual([
      '"Star Wars: The Old Republic" 8.0 ventures guide',
      '"Star Wars: The Old Republic" 8.0 ventures mechanics guide'
    ]);
  });

  it.each([
    ['Elden Ring', 'How do Sites of Grace work when resting?', ['sites', 'grace']],
    ['Skyrim', 'How do I complete the quest “Taking Care of Business”?', ['taking', 'care', 'business']],
    ['Grand Theft Auto IV', 'How do I complete the mission “The Cousins Bellic”?', ['cousins', 'bellic']]
  ])('does not change independently requested gameplay in %s', (game, prompt, terms) => {
    const plain = { game, mode: 'guide' as const, prompt };
    const framed = { ...plain, prompt: 'Okay, let’s try this. ' + prompt };
    expect(buildGamingRequestRequirements(framed)).toEqual(buildGamingRequestRequirements(plain));
    expect(buildGamingRequestRequirements(framed)).toMatchObject([{ terms }]);
  });

  it('retains actual testing actions, independently requested facts, and versioned literal names', () => {
    const facts = { ...input, prompt: 'Test the shield on the training dummy. Tell me more about ventures in SWTOR 8.0' };
    expect(buildGamingRequestRequirements(facts).map(requirement => requirement.terms)).toEqual([
      ['test', 'shield', 'training', 'dummy'], ['ventures']
    ]);
    expect(buildGamingRetrievalTerms({ ...input, prompt: 'Where can I find “Varieties in SWTOR 8.0”?' }).focusTerms)
      .toEqual(expect.arrayContaining(['varieties', '8', '0']));
    expect(buildGamingRetrievalTerms({ ...input, prompt: 'Where can I find ‘Varieties in Star Wars: The Old Republic 8.0 Manual’?' }).focusTerms)
      .toEqual(expect.arrayContaining(['varieties', '8', '0', 'manual']));
    expect(buildGamingRetrievalTerms({ ...input, prompt: 'Where can I find “Trust Me. Tell Me More About Smithing”?' }).focusTerms)
      .toEqual(expect.arrayContaining(['trust', 'more', 'smithing']));
    expect(buildGamingRetrievalTerms({ ...input, prompt: plain.prompt.replace('8.0', '8.0.1') }).focusTerms)
      .toEqual(expect.arrayContaining(['ventures', '8', '0', '1']));
    expect(buildGamingRetrievalTerms({ ...input, prompt: `What is in ${game} 8.0.1?` }).focusTerms)
      .toEqual(['8', '0', '1']);
  });

  it.each([
    [game, '8.0', 'What is in Star Wars: The Old Republic 8.0?'],
    ['Elden Ring', '1.16', 'Okay, let’s try this. What’s new in Elden Ring 1.16?']
  ])('looks for release content without turning %s version digits into a gameplay topic', (game, requestedVersion, prompt) => {
    const request = { game, prompt, requestedVersion, mode: 'guide' as const };
    const text = `Players can start a new campaign in Update ${requestedVersion}. To enter the campaign, finish the first objective at the camp.`;
    const url = 'https://overview.example/release-notes';
    const fetchedAt = '2026-12-17T18:00:00.000Z';
    const freshnessMetadata = { game, id: 'release', url, fetchedAt, verifiedAt: fetchedAt, effectiveFrom: fetchedAt,
      patch: requestedVersion, policyVersion: GAMING_SOURCE_POLICY_VERSION, authority: 'official', category: 'official_updates',
      currentness: 'article', metadataConfidence: 'content_extracted', durableAllowed: true, autoStoreAllowed: false };
    const data = { context: text, sources: [{ game, sourceId: 'release', url, fetchedAt, snippet: text, sourceType: 'official_updates', freshnessMetadata }],
      evidence: [{ sourceId: 'release', publicUrl: url, recordId: 'release-record', revisionId: 'released-version', text,
        recordType: 'guide' as const, provenance: { fetchedAt }, lexicalScore: 1, combinedScore: 1 }] };
    const options = { allowVersionScope: true, requireRequestCoverage: true, now: new Date(fetchedAt) };

    expect(buildStoredGamingLexicalQuery(prompt, game, request)).toMatchObject({ terms: ['update'] });
    expect(assessGamingRequestCoverage(request, data)).toMatchObject({ coverageSatisfied: true, gapAssessmentStatus: 'assessed' });
    expect(assessGamingRequestCoverage(request, { ...data, context: '', sources: [], evidence: [] }))
      .toMatchObject({ coverageSatisfied: false });
    expect(assessGamingClearEvidence(request, data, options)).toMatchObject({ decision: 'accept', gates: { compatibility: 'verified' } });
    const wrongVersion = { ...data, sources: data.sources.map(source => ({ ...source,
      freshnessMetadata: { ...freshnessMetadata, patch: '0.5' } })) };
    expect(assessGamingClearEvidence(request, wrongVersion, options).decision).not.toBe('accept');
    expect(resolveGamingFreshnessDisposition(request)).toBe('REQUIRED');
    expect(requiresGamingLiveCurrentness(request)).toBe(false);
    expect(classifyGamingClearQuestion({ ...request, prompt: `What is the best weapon in ${game} ${requestedVersion}?`, mode: 'build' }))
      .toBe('current_build');
    expect(classifyGamingClearQuestion({ ...request, prompt: `${prompt} Also, how do I choose a build?` })).toBe('current_build');
    expect(classifyGamingClearQuestion({ ...request, mode: 'meta' })).toBe('current_build');
  });

  it.each([
    ['Elden Ring', 'talismans', 'Talismans go in equipment slots. A talisman grants a gameplay benefit while equipped.'],
    ['Skyrim', 'shouts', 'Shouts require unlocked words. A shout inflicts a cooldown after use.'],
    ['Grand Theft Auto IV', 'missions', 'Missions start at marked locations. A mission requires driving to reach its objective.']
  ])('prefers attributable overview detail in %s within the existing context cap', (game, topic, detail) => {
    const request = { game, mode: 'guide' as const, prompt: `Tell me more about ${topic}.` };
    const mention = `${topic} are available.`;
    const fetchedAt = '2026-12-17T18:00:00.000Z';
    const pool = [mention, detail].map((body, index) => {
      const sourceId = `source-${index}`;
      const url = `https://overview.example/guide-${index}`;
      return { source: { game, sourceId, url, fetchedAt, snippet: '', sourceType: 'supplied' },
        evidence: { text: body, sourceId, publicUrl: url, recordId: `record-${index}`, revisionId: `revision-${index}`,
          recordType: 'guide' as const, provenance: { fetchedAt }, lexicalScore: 1, combinedScore: 1 } };
    });
    const limits = { chunkChars: 1_200, maxChunks: 1, maxSources: 1, maxContextChars: 1_200, structuredEvidenceChars: 8_000 };
    expect(selectGamingCoverageEvidence(pool, request, limits, assessGamingRequestCoverage).map(({ evidence }) => evidence.text))
      .toEqual([detail]);
    const maxContextChars = formatStoredGamingEvidence([pool[0]], request, limits).context.length;
    expect(selectGamingCoverageEvidence(pool, { ...request, maxContextChars }, limits, assessGamingRequestCoverage)
      .map(({ evidence }) => evidence.text)).toEqual([mention]);
  });
});
