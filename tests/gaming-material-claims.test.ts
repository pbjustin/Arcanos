import { describe, expect, it } from '@jest/globals';
import { assessGamingClearEvidence, assessGamingRequestCoverage } from '../src/shared/gaming/gamingClearEvidence.js';
import { gamingPassageAddressesRequest, hasGamingProseConflict } from '../src/shared/gaming/gamingMaterialClaims.js';
import { selectGamingCoverageEvidence, type GamingStoredKnowledgeContext } from '../src/shared/gaming/gamingStoredEvidenceCore.js';

const request = (prompt: string) => ({ game: 'Copper Hills', mode: 'guide' as const, prompt });
function evidence(lines: string[]): GamingStoredKnowledgeContext {
  const fetchedAt = '2026-12-20T00:00:00.000Z';
  const sources = lines.map((text, index) => ({ game: 'Copper Hills', sourceId: 'source-' + index,
    url: 'https://synthetic.example/guide-' + index, sourceType: 'supplied', fetchedAt, snippet: text }));
  return { context: lines.join('\n'), sources, evidence: lines.map((text, i) => ({ text, sourceId: sources[i].sourceId,
    publicUrl: sources[i].url, revisionId: 'revision-' + i, recordId: 'record-' + i, recordType: 'guide',
    lexicalScore: 1, combinedScore: 1, provenance: { fetchedAt } })) };
}

describe('material statements in independently acquired prose', () => {
  const fee = request('How much does the north bridge toll cost?');
  const crossing = 'The north bridge toll costs six brass coins per crossing.';
  const conflict = 'The north bridge toll costs 9 brass coins per crossing.';
  const item = request('How do I craft a beacon mirror?');
  const recipe = 'To craft a beacon mirror, you need two glass plates and one metal frame.';
  const negative = 'You cannot craft a beacon mirror with one metal frame and two glass plates.';
  const relay = request('Tell me about the relay.');

  it.each([' ', '\n', '\n\n'])('blocks disagreements across a %j separator', separator => {
    for (const [input, lines] of [
      [fee, [crossing, conflict]],
      [relay, ['North Relay has five stages.', 'North Relay spans seven stages.']],
      [item, [recipe, negative]],
      [item, [recipe, 'In Amber Valley, a beacon mirror requires one ruby.']]
    ] as const) {
      const data = evidence([lines.join(separator)]);
      expect(assessGamingClearEvidence(input, data).blockingFindings.map(f => f.code)).toContain('CONTRADICTORY_EVIDENCE');
    }
  });

  it('rejects an instruction paired with its denial even when the same source gives an alternative', () => {
    const input = request('How do I restart the tide pump?');
    const step = 'Restart the tide pump by pulling the chain twice.';
    const denial = 'You cannot restart the tide pump by pulling the chain twice.';
    expect(hasGamingProseConflict(input, [step, denial])).toBe(true);
    expect(hasGamingProseConflict(input, [denial, step])).toBe(true);
    expect(assessGamingClearEvidence(input, evidence([step + '\n' + denial + ' Use the dial instead.']))
      .blockingFindings.map(f => f.code)).toContain('CONTRADICTORY_EVIDENCE');
    expect(hasGamingProseConflict(input, [step, denial.replace('twice', 'once')])).toBe(false);
    expect(hasGamingProseConflict(input, [step, denial.replace('twice.', 'twice during high tide.')])).toBe(false);
  });

  it('checks both prices before the cheapest complete subset can displace the other', () => {
    const select = (texts: string[]) => {
      const data = evidence(texts);
      return selectGamingCoverageEvidence(data.evidence!.map((entry, i) => ({ evidence: entry, source: data.sources[i] })), fee,
        { chunkChars: 1200, maxChunks: 1, maxSources: 1, maxContextChars: 1200, structuredEvidenceChars: 8000 },
        assessGamingRequestCoverage);
    };
    expect(select([crossing, conflict])).toEqual([]);
    expect(select([conflict, crossing])).toEqual([]);
    expect(select([crossing, crossing.replace('six', '6')])).toHaveLength(1);
  });

  it('keeps conditions, units, owners and the precise rejected recipe independent', () => {
    expect(hasGamingProseConflict(fee, [crossing, conflict.replace('north', 'south')])).toBe(false);
    expect(hasGamingProseConflict(relay, ['North Relay has five stages.', 'South Relay has seven stages.',
      'North Relay has seven objectives.', 'North Relay has seven stages if the pass is active.'])).toBe(false);
    expect(hasGamingProseConflict(relay, ['North Relay has five stages.', 'North Relay does not have five stages.'])).toBe(true);
    expect(hasGamingProseConflict(relay, ['North Relay does not have five stages.', 'North Relay has seven stages.'])).toBe(false);
    expect(hasGamingProseConflict(item, [negative, recipe])).toBe(true);
    expect(hasGamingProseConflict(item, [recipe, negative.replace('two', 'three')])).toBe(false);
    expect(hasGamingProseConflict(item, [recipe, 'In Copper Hills, a beacon mirror requires 2 glass plates and 1 metal frame.'])).toBe(false);
  });

  describe('where a reading of the evidence also looks for conflicts', () => {
    const [five, seven] = ['The relay has five stages.', 'The relay has seven stages.'];
    const conflict = (texts: string[], places: Array<[source: string, heading?: string]>, input = relay) =>
      hasGamingProseConflict(input, texts, true, places.map(([source, heading = '']) => ({ source, heading })));

    it('compares two pages and one section, and leaves two sections of one page to the reading', () => {
      expect(conflict([five, seven], [['a', 'North'], ['a', 'North']])).toBe(true);
      expect(conflict([five, seven], [['a', 'North'], ['b', 'South']])).toBe(true);
      // Two sections word their facts alike about different relays.
      expect(conflict([five, seven], [['a', 'North'], ['a', 'South']])).toBe(false);
      expect(conflict(['North relay\n' + five + '\nSouth relay\n' + seven], [['a']])).toBe(false);
      expect(conflict(['North relay\n' + five + '\n' + seven], [['a']])).toBe(true);
      // Without sections every pair is compared, as the wording-based checks do.
      expect(hasGamingProseConflict(relay, [five, seven], true)).toBe(true);
      // A third passage does not hide a conflict between the other two.
      expect(conflict([five, 'The relay hums.', seven], [['a', 'North'], ['a', 'South'], ['b', 'North']])).toBe(true);
    });

    it('still blocks an instruction beside its denial, a denied value and two prices', () => {
      const pump = request('How do I restart the tide pump?');
      const step = 'Restart the tide pump by pulling the chain twice.';
      const denial = 'You cannot restart the tide pump by pulling the chain twice.';
      expect(conflict([step, denial], [['a'], ['b']], pump)).toBe(true);
      expect(conflict([denial, step], [['a', 'North'], ['a', 'North']], pump)).toBe(true);
      expect(conflict([step, denial], [['a', 'North'], ['a', 'South']], pump)).toBe(false);
      expect(conflict([five, 'The relay does not have five stages.'], [['a'], ['b']])).toBe(true);
      expect(conflict([crossing, 'The north bridge toll costs 9 brass coins per crossing.'], [['a'], ['b']], fee)).toBe(true);
    });

    it('leaves the comparison of whole recipes, which may differ by mode or option, to the reading', () => {
      const other = 'To craft a beacon mirror, you need one ruby.';
      expect(hasGamingProseConflict(item, [recipe, other], true)).toBe(true);
      expect(conflict([recipe, other], [['a'], ['b']], item)).toBe(false);
    });
  });

  it.each(['How much does a beacon mirror cost?', 'How many coins does a beacon mirror sell for?',
    'How long does it take to craft a beacon mirror?', 'How do I craft a beacon shield?',
    'How do I craft a beacon mirror, and where do I get glass plates?'])('does not credit ingredients for %s', prompt => {
    expect(assessGamingRequestCoverage(request(prompt), evidence([recipe])).coverageSatisfied).toBe(false);
  });

  it('checks the direction of a drop or guardian relation and distinguishes item effects from prerequisites', () => {
    const drop = request('What does the glass serpent drop?');
    const guards = request('Which boss guards the jade compass in Copper Hills?');
    expect(gamingPassageAddressesRequest(drop, 'Dodge the glass serpent when it attacks.')).toBe(false);
    expect(gamingPassageAddressesRequest(drop, 'The glass serpent drops two jade scales.')).toBe(true);
    expect(gamingPassageAddressesRequest(drop, 'A jade scale is dropped by the glass serpent.')).toBe(true);
    expect(gamingPassageAddressesRequest(guards, 'The jade compass is in the mines.')).toBe(false);
    expect(gamingPassageAddressesRequest(guards, 'The jade compass guards the glass serpent.')).toBe(false);
    expect(gamingPassageAddressesRequest(guards, 'The glass serpent guards the jade compass.')).toBe(true);
    expect(gamingPassageAddressesRequest(guards, 'The jade compass is guarded by the glass serpent.')).toBe(true);
    const effect = request('What does the beacon mirror do?');
    expect(assessGamingRequestCoverage(effect, evidence(['Crafting a beacon mirror requires two glass plates.'])).coverageSatisfied).toBe(false);
    expect(assessGamingRequestCoverage(effect, evidence(['Raising the beacon mirror reveals the hidden path.'])).coverageSatisfied).toBe(true);
  });

  it('binds a purchase to its direct object and keeps independent, complementary passages eligible', () => {
    const prompt = request('Where can I buy the Beacon Mirror?');
    const seller = 'You can buy the Beacon Mirror from Pip at the east pier.';
    const maintenance = 'Buy a new frame for the Beacon Mirror at the kiln.';
    expect(gamingPassageAddressesRequest(prompt, maintenance)).toBe(false);
    expect(gamingPassageAddressesRequest(prompt, 'Buy the Beacon Mirror frame from the carpenter.')).toBe(false);
    expect(gamingPassageAddressesRequest(prompt, seller)).toBe(true);
    expect(assessGamingRequestCoverage(prompt, evidence([maintenance])).coverageSatisfied).toBe(false);
    expect(assessGamingRequestCoverage(prompt, evidence([seller])).coverageSatisfied).toBe(true);
    const compound = request('How do I craft a beacon mirror, and where do I get glass plates?');
    expect(gamingPassageAddressesRequest(compound, recipe, false)).toBe(true);
    expect(gamingPassageAddressesRequest(compound, recipe)).toBe(false);
    expect(gamingPassageAddressesRequest(compound, recipe + '\nBuy glass plates at the kiln.')).toBe(true);
  });
});
