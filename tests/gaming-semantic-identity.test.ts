import { describe, expect, it, jest } from '@jest/globals';
import { gamingAcquisitionAxios } from './testUtils/gamingAcquisitionFixtures.js';

const http = jest.fn();
jest.unstable_mockModule('axios', () => ({ default: gamingAcquisitionAxios(http) }));
jest.unstable_mockModule('node:dns/promises', () => ({ Resolver: class {
  async resolve4() { return ['93.184.216.34']; }
  async resolve6() { return []; }
  cancel() {}
} }));
const { assessGamingClearSourceIdentity } = await import('../src/shared/gaming/gamingClearSource.js');
const { assessGamingSourcePolicy } = await import('../src/shared/gaming/gamingFreshnessCore.js');
const { selectGamingGameScopedDocument } = await import('../src/shared/gaming/gamingStructuralEvidence.js');
const { evaluateGamingHybridCandidates } = await import('../src/services/gamingHybridCandidates.js');

// Synthetic documents exercise the reported rule IDs. No production passages were retained here.
const url = 'https://guides.example.org/mission';
const game = 'Grand Theft Auto IV';
const mission = 'The Cousins Bellic';
const definition = `${mission} is the first mission in ${game}.`;
const guide = `${mission} walkthrough: follow the marker.`;
function assess(text: string, title = mission, requested = game) {
  const document = { publicUrl: url, text, metadata: { title } };
  return assessGamingClearSourceIdentity(document, { game: requested, mode: 'guide', prompt: 'How do I complete this mission?' },
    assessGamingSourcePolicy(url, requested));
}

describe('independent topic ownership and sentence-local cross-game references', () => {
  it.each(['in Elden Ring', 'in the game Elden Ring', 'of the game Elden Ring'])(
    'recognizes an explicit game introducer in a topic definition %s', owner => {
      const body = `In the game Elden Ring, equip the Uchigatana. Unsheathe is a skill ${owner}.`;
      expect(assess(body, 'Elden Ring Unsheathe guide', 'Elden Ring'))
        .toMatchObject({ status: 'verified', gameIdentityVerified: true });
    });

  it.each([
    ['of the game Diablo IV', 'GAME_MISMATCH'],
    ['of the game Copperwind Loom', 'GAME_IDENTITY_UNVERIFIED'],
    ['in the game Amber Pilgrim. Echo is a skill of the game Copperwind Loom', 'GAME_MISMATCH']
  ])('retains the ownership check for a skill %s', (owner, code) => {
    const body = `In the game Amber Pilgrim, visit the gate. Echo is a skill ${owner}.`;
    expect(assess(body, 'Amber Pilgrim Echo guide', 'Amber Pilgrim'))
      .toMatchObject({ gameIdentityVerified: false, reasonCodes: [code] });
  });

  it.each([
    [game, mission, 'the first mission in'],
    ['Amber Pilgrim', 'Lantern Keep', 'the opening quest of'],
    ['Copperwind Loom', 'Lysa Vale', 'the main character in'],
    ['Moonlit Hour', 'Mirror Mere', 'the starting location in']
  ])('distinguishes the acquired %s topic %s from a title in both conflict paths', (requested, topic, relation) => {
    const ownership = `${topic} is ${relation} ${requested}.`;
    for (const clause of [`${topic} walkthrough: follow the marker.`, `This guide covers ${topic}.`]) {
      expect(assess(`${ownership} ${clause}`, `${topic} walkthrough`, requested))
        .toMatchObject({ status: 'verified', gameIdentityVerified: true });
    }
  });

  it.each([
    'See also: Grand Theft Auto V walkthrough: take the wrong route.',
    'Roman also appears in Grand Theft Auto V.',
    'This character first appeared in Diablo IV.',
    'Lysa also appeared in Copperwind Loom.',
    'For comparison, in Diablo IV, take a different route.'
  ])('omits a bounded local reference from identity and evidence: %s', reference => {
    const text = `In ${game}, follow the marker. ${reference} Stop at the gate.`;
    const projection = selectGamingGameScopedDocument({ publicUrl: url, text }, game);
    expect(projection.excludedReferenceCount).toBe(1);
    expect(projection.document.text).not.toContain(reference);
    expect(projection.document.text).toContain('Stop at the gate.');
    expect(assess(text).status).toBe('verified');
  });

  it.each([
    'In Grand Theft Auto V, take the wrong route.',
    'Diablo IV guide: take the wrong route.',
    'In the game Amber Pilgrim, turn left.',
    'See also: This guide covers Diablo IV.',
    'See also: Game: Grand Theft Auto V.',
    'Roman also appears in Grand Theft Auto V, where you must turn right.',
    'Roman also appears in Grand Theft Auto V. In Diablo IV, turn left.',
    `${mission} is the opening mission in Amber Pilgrim.`,
    `In the game ${mission}, take the wrong route.`
  ])('keeps explicit contradictory evidence binding: %s', conflict => {
    expect(assess(`In ${game}, follow the marker. ${definition} ${conflict}`))
      .toMatchObject({ status: 'conflict', gameIdentityVerified: false, reasonCodes: ['GAME_MISMATCH'] });
  });

  it('keeps a coordinated predicate outside a fully matched owner while retaining other game labels', () => {
    const text = `${definition} ${mission} is the opening mission in ${game} and introduces Roman.`;
    expect(assess(text, mission + ' walkthrough')).toMatchObject({ status: 'verified' });
    expect(assess(text + ' Game: Grand Theft Auto V.', mission + ' walkthrough'))
      .toMatchObject({ status: 'conflict', reasonCodes: ['GAME_MISMATCH'] });
  });

  it('cannot infer game identity from a mission name or a historical mention', () => {
    for (const text of ['Follow the marker to finish the mission.', `Roman also appears in ${game}.`]) {
      expect(assess(text)).toMatchObject({ status: 'unknown', reasonCodes: ['GAME_IDENTITY_UNVERIFIED'] });
    }
  });

  it('does not turn an unresolved article heading into a verified or contradictory game', () => {
    const title = 'Lantern Keep walkthrough';
    expect(assess(title + ': follow the marker.', title))
      .toMatchObject({ status: 'unknown', reasonCodes: ['GAME_IDENTITY_UNVERIFIED'] });
    expect(assess(title + ': follow the marker. In the game Amber Pilgrim, turn left.', title, 'Amber Pilgrim'))
      .toMatchObject({ status: 'verified', gameIdentityVerified: true });
    expect(assess(title + ': follow the marker. In the game Lantern Keep, turn left.', title, 'Amber Pilgrim'))
      .toMatchObject({ status: 'conflict', reasonCodes: ['GAME_MISMATCH'] });
  });

  it('does not assign a foreign topic to a different game named elsewhere in the article', () => {
    const title = 'Lantern Keep walkthrough';
    const text = 'Lantern Keep is the opening quest of Copperwind Loom. In the game Amber Pilgrim, visit the gate.';
    expect(assess(text, title, 'Amber Pilgrim'))
      .toMatchObject({ status: 'unknown', gameIdentityVerified: false, reasonCodes: ['GAME_IDENTITY_UNVERIFIED'],
        diagnostic: { ruleId: 'gaming.identity.acquired_topic_ownership_unverified' } });
  });

  it('retains the acquired article but prevents excluded passages from reaching evidence or authorizing storage', async () => {
    const extra = 'See also: Grand Theft Auto V walkthrough: follow the counterfeit marker.';
    const article = `<article><h1>${mission} walkthrough</h1><p>${definition} ${guide} `
      + `Follow the marker to reach the gate. Stop at the gate to complete the mission. ${extra} `
      + 'Roman also appears in Grand Theft Auto V.</p><nav>In Diablo IV, follow the false marker.</nav></article>';
    http.mockResolvedValue({ status: 200, headers: { 'content-type': 'text/html' },
      data: `<html><title>${mission} walkthrough</title><body>${article}</body></html>` });
    const result = await evaluateGamingHybridCandidates({ game, mode: 'guide', prompt: 'How do I follow the marker to the gate?',
      protocolVersion: 'gaming-hybrid-v2', candidates: [{ url, claimedGame: 'Diablo IV' }] }, { actorKey: 'owned-topic-fixture' });
    expect(result.accepted).toHaveLength(1);
    expect(result.accepted[0].document.text).toContain(extra);
    expect(result.accepted[0].sourceAssessment.qualityEligible).toBe(false);
    const selected = result.knowledge.evidence?.map(item => item.text).join('\n');
    expect(selected).toContain('reach the gate');
    expect(selected).not.toMatch(/counterfeit|false marker|also appears|Grand Theft Auto V\b/u);
  });
});
