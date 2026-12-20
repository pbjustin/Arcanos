import { describe, expect, it } from '@jest/globals';
import { assessGamingClearSource, assessGamingClearSourceIdentity, gamingClearIntactSourceText } from '../src/shared/gaming/gamingClearSource.js';
import { assessGamingSourcePolicy, extractGamingFreshnessMetadata } from '../src/shared/gaming/gamingFreshnessCore.js';
import { gamingClearHash } from '../src/shared/gaming/gamingClearPolicy.js';
import type { ResolvedGamingDocument } from '../src/services/gamingDocumentResolution.js';
import type { GamingStoredKnowledgeInput } from '../src/shared/gaming/gamingStoredEvidenceCore.js';
import { extractGamingHtmlEvidence } from '../src/services/gamingHtmlEvidence.js';

const now = new Date('2026-09-09T12:00:00.000Z');
function document(game: string, title: string, text: string, partial = false): ResolvedGamingDocument {
  const publicUrl = 'https://guides.example.org/synthetic';
  return { requestedUrl: publicUrl, canonicalUrl: publicUrl, publicUrl, host: 'guides.example.org', text,
    metadata: { title, headings: game }, extraction: { strategy: 'article', rawTextLength: text.length, cleanedTextLength: text.length, navigationDensity: 0 },
    resolution: { resolverId: 'generic-web', resolverVersion: 'gaming-document-v1', strategy: 'article', documentType: 'html', supportsStructuredExtraction: false },
    metrics: { rawTextLength: text.length, cleanedTextLength: text.length, instructionFiltered: false, truncated: partial } };
}
const prompt = 'How do Intelligence, staves, and spell choices work?';
const prose = 'In Elden Ring, Intelligence supports the listed sorcery requirements. Compare staves and spell choices against the equipped staff requirements before choosing spells. Preserve enough equipment capacity to use the selected staff.';
function assess(doc: ResolvedGamingDocument, overrides: Partial<GamingStoredKnowledgeInput> = {}) {
  const input: GamingStoredKnowledgeInput = { game: 'Elden Ring', prompt, mode: 'guide', ...overrides };
  const sourcePolicy = assessGamingSourcePolicy(doc.publicUrl, input.game);
  const freshness = extractGamingFreshnessMetadata(doc, input, now);
  return assessGamingClearSource(input, doc, { subjectId: 'synthetic-source', subjectHash: gamingClearHash(doc.text),
    actorScopeHash: gamingClearHash('synthetic-caller'), sourcePolicy, freshness, now });
}

describe('a page introduction that names the game its title names', () => {
  const rest = ' Bait is consumed each time a fish bites. Attach bait to a Fiberglass Rod by picking it up and right-clicking the rod.';
  const page = (title: string, introduction: string) => document('Bait', title, `Bait ${introduction}${rest}`);
  const identity = (doc: ResolvedGamingDocument) => assessGamingClearSourceIdentity(doc,
    { game: 'Stardew Valley', mode: 'guide', prompt: 'Where do I buy bait?' },
    assessGamingSourcePolicy(doc.publicUrl, 'Stardew Valley')).status;
  const forms: Array<[string, (game: string) => string]> = [
    ['a place after the game', game => `Willy sells bait in ${game} at the Fish Shop.`],
    ['a definition with a clause', game => `Bait is an item in ${game} that makes fish bite faster.`],
    ['a price after the game', game => `Bait can be bought from Willy's Fish Shop in ${game} for 5g each.`]
  ];

  it.each(forms)('accepts the title and an agreeing body scope: %s', (_label, form) => {
    expect(identity(page('Bait - Stardew Valley Wiki', form('Stardew Valley')))).toBe('verified');
  });

  it.each(forms)('still refuses a page about another game: %s', (_label, form) => {
    for (const other of ['Portal 2', 'Coral Island', 'Stardew Valley Expanded', 'Stardew Valley 2'])
      expect(identity(page('Bait - Stardew Valley Wiki', form(other)))).not.toBe('verified');
    expect(identity(page('Bait - Coral Island Wiki', form('Stardew Valley')))).not.toBe('verified');
  });

  it.each(forms)('needs the title as well as the sentence: %s', (_label, form) => {
    expect(identity(page('Bait', form('Stardew Valley')))).not.toBe('verified');
  });

  it.each(['Unlike Stardew Valley, Coral Island sells bait at the Fish Shop.',
    'This page is not about Stardew Valley bait.',
    'Fans of games like Stardew Valley will know the Fish Shop.',
    'Stardew Valley players can buy bait from Willy at the Fish Shop.',
    'Willy sells bait in Stardew Valley is surprisingly similar to earlier farms.'
  ])('does not read a comparison, a passing mention or a longer title as the body signal: %s', introduction => {
    expect(identity(page('Bait - Stardew Valley Wiki', introduction))).not.toBe('verified');
  });

  it('does not count the title repeated in the body as a second signal', () => {
    const title = 'Stardew Valley fishing guide';
    expect(identity(document(title, title, `${title}${rest}`))).not.toBe('verified');
  });
});

// Review finding R11: an ordinary long guide page whose only body signal is its
// own welcome line was refused, and a page saying what it covers ("the basics of
// fishing") was refused as naming another game.
describe('a guide page that welcomes the reader or says what it covers', () => {
  const steps = ' The ferry leaves the east pier every morning. Buy a ticket from the harbor master before boarding.';
  const title = 'Clockwork Harbor starter guide';
  // The extractor repeats the first heading at the start of the body.
  const page = (pageTitle: string, introduction: string, heading = pageTitle.split(' | ')[0]) =>
    document(heading, pageTitle, `${heading} ${introduction}${steps}`);
  const identity = (doc: ResolvedGamingDocument, game = 'Clockwork Harbor') => assessGamingClearSourceIdentity(doc,
    { game, mode: 'guide', prompt: 'How do I take the ferry?' }, assessGamingSourcePolicy(doc.publicUrl, game));

  it.each([
    [title, 'Welcome to our Clockwork Harbor starter guide.'],
    ['Clockwork Harbor Starter Guide | Example Guides', 'Welcome to the Clockwork Harbor starter guide.'],
    ['Starter guide - Clockwork Harbor Wiki', 'Welcome to this Clockwork Harbor guide!']
  ])('accepts the title with the guide\'s own welcome line: %s', (pageTitle, introduction) => {
    expect(identity(page(pageTitle, introduction))).toMatchObject({ status: 'verified', gameIdentityVerified: true });
  });

  it('accepts a registered game\'s welcome line beside its title', () => {
    expect(identity(document('Bait', 'Bait - Stardew Valley Wiki', `Bait Welcome to our Stardew Valley fishing guide.${steps}`),
      'Stardew Valley').status).toBe('verified');
  });

  it.each([
    ['another game', title, 'Welcome to our Brass Lagoon starter guide.'],
    ['a capitalised longer title', title, 'Welcome to our Clockwork Harbor Deluxe starter guide.'],
    ['a numbered title', title, 'Welcome to our Clockwork Harbor 2 starter guide.'],
    ['an edition word', title, 'Welcome to our Clockwork Harbor remastered starter guide.'],
    ['a mod word', title, 'Welcome to our Clockwork Harbor expanded starter guide.'],
    ['a sentence that continues past the guide', title, 'Welcome to our Clockwork Harbor starter guide for players coming from Brass Lagoon.'],
    ['a title without the game', 'Starter guide', 'Welcome to our Clockwork Harbor starter guide.'],
    ['a title naming another game', 'Brass Lagoon starter guide', 'Welcome to our Clockwork Harbor starter guide.']
  ])('does not read the welcome line as the second signal with %s', (_label, pageTitle, introduction) => {
    expect(identity(page(pageTitle, introduction)).status).not.toBe('verified');
  });

  it.each(['This guide covers the basics of fishing.', 'This guide is about the first week.',
    'This page covers the ferry, harbor upgrades and the first storm season.', 'This guide covers everything you need to know about the ferry.'
  ])('reads what the page covers as a topic, not another game: %s', sentence => {
    expect(identity(page(title, `Welcome to our Clockwork Harbor starter guide. ${sentence}`)).status).toBe('verified');
    // The topic sentence is never itself the second signal.
    expect(identity(page(title, sentence)).status).not.toBe('verified');
  });

  it.each(['This page covers Brass Lagoon ferries.', 'This page covers minecraft redstone.', 'This guide covers the 2 ferry routes.',
    'This guide covers it takes two.', 'This article is about we were here.'
  ])('keeps a capitalised, registered, numbered or title-shaped subject as another game: %s', sentence => {
    expect(identity(page(title, `Welcome to our Clockwork Harbor starter guide. ${sentence}`)).status).not.toBe('verified');
  });
});

describe('Gaming CLEAR acquired source assessment', () => {
  it.each(['Elden Ring Mage Build: Intelligence, Staves, and Spell Choices', 'Understanding Intelligence and spell choices in Elden Ring',
    'Elden Ring: choosing staves for your spells'])('accepts relevant acquired identity without a narrow title suffix: %s', title => {
    expect(assess(document('Elden Ring', title, prose)).blockingFindings).toEqual([]);
    expect(assess(document('Elden Ring', title, prose))).toMatchObject({ assessmentStatus: 'completed', decision: 'accept',
      qualityEligible: true, gates: { identity: 'verified' } });
  });
  it('does not authorize identity from a Game label with unrelated title and body', () => {
    const doc = document('', 'Unidentified notebook', `Game: Elden Ring. ${'Compare staff requirements and Intelligence before choosing spells. '.repeat(4)}`);
    expect(assess(doc)).toMatchObject({ decision: 'clarify', overall: null, gates: { identity: 'unknown' } });
  });
  it.each([false, true])('does not infer independent game identity from an edition conflict: proof %s', hasIdentityProof => {
    const body = `${hasIdentityProof ? 'In Portal 2, ' : ''}inspect the practice equipment before starting and retain room for movement. `
      + 'Follow the practice route carefully and check the practice item. This guide covers only expansion content.';
    const doc = document('', hasIdentityProof ? 'Portal 2 equipment guide' : 'Equipment reference', body);
    const input = { game: 'Portal 2', edition: 'base-game', mode: 'guide' as const, prompt: 'Explain the practice equipment route.' };
    expect(assessGamingClearSourceIdentity(doc, input, assessGamingSourcePolicy(doc.publicUrl, input.game)))
      .toMatchObject({ status: 'conflict', gameIdentityVerified: hasIdentityProof, reasonCodes: ['EDITION_CONFLICT'] });
    expect(assess(doc, input)).toMatchObject({ decision: 'reject', qualityEligible: false,
      gates: { identity: hasIdentityProof ? 'verified' : 'unknown', compatibility: 'conflict' },
      blockingFindings: expect.arrayContaining([expect.objectContaining({ code: 'EDITION_CONFLICT' })]) });
  });
  it('vetoes an explicit wrong body subject even with a misleading title and Game label', () => {
    const doc = document('Elden Ring', 'Elden Ring Mage Build', `Game: Elden Ring. In Diablo 4, Intelligence supports this spell setup. ${prose}`);
    expect(assess(doc).decision).toBe('reject');
  });
  it.each(['https://clear-preview.example/guides/intelligence', 'https://guides.example.org/elden%20ring/build'])(
    'does not let URL identity shadow a conflicting acquired body subject: %s', publicUrl => {
      for (const subject of ['In Diablo 4, Intelligence supports this spell setup.',
        'Diablo IV sorcerer build: Intelligence and staves determine spell choices.']) {
        const doc = { ...document('Elden Ring', 'Elden Ring Mage Build', `Game: Elden Ring. ${subject} ${prose}`), publicUrl };
        expect(assess(doc)).toMatchObject({ decision: 'reject', gates: { identity: 'conflict' } });
      }
    });
  it.each(['Diablo IV sorcerer build: Intelligence and staves determine spell choices. Read the listed prerequisites before choosing a spell.',
    'The anonymous game uses Intelligence, staves and spell choices. Check the equipment prerequisites before choosing one of the available spells.'])(
    'does not accept title-only identity with unrelated substantive body: %s', body => {
      expect(assess(document('Elden Ring', 'Elden Ring guide', `Game: Elden Ring. ${body}`)).decision).not.toBe('accept');
    });
  it.each(['Elden Ring Nightreign', 'Elden Ring 2', 'Elden Ring Remastered'])(
    'does not confuse the base game with explicitly distinct scope %s', game => {
      const doc = document(game, `${game} guide`, `${game} offers Intelligence, staves and spell choices. ${prose}`);
      expect(assess(doc).gates.identity).toBe('conflict');
    });
  it.each([
    ['Star Wars: The Old Republic', 'SWTOR', '8.0', 'Classic Ventures preview guide'],
    ['Elden Ring', 'Elden Ring', '1.16', 'Intelligence build guide']
  ])('distinguishes a documented dotted release in the title from a sequel for %s', (game, name, version, subject) => {
    const title = name + ' ' + version + ' ' + subject;
    const text = title + '. In the game ' + game + ', this guide documents game update ' + version + ' and the named mechanic.';
    const input = { game, mode: 'guide' as const, prompt: 'Explain ' + subject + '.' };
    const doc = document(title, title, text);
    const policy = assessGamingSourcePolicy(doc.publicUrl, game);
    expect(assessGamingClearSourceIdentity(doc, input, policy, true).status).toBe('verified');
    const wrongVersion = { ...doc, text: text.replace('game update ' + version, 'game update 9.0') };
    expect(assessGamingClearSourceIdentity(wrongVersion, input, policy, true).reasonCodes).toEqual(['GAME_MISMATCH']);
    const sequel = name + ' 2 ' + subject;
    expect(assessGamingClearSourceIdentity(document(sequel, sequel, text), input, policy, true).reasonCodes).toEqual(['GAME_MISMATCH']);
  });
  it('binds a preview article to the named game in its opening declaration', () => {
    const game = 'Star Wars: The Old Republic';
    const title = 'SWTOR 8.0 Classic Ventures preview guide | Swtorista';
    const text = title + ' This ' + game + ' (SWTOR) guide is a preview for game update 8.0. Classic Venture progression is tracked in the Legacy panel.';
    const input = { game, mode: 'guide' as const, prompt: 'Where is Classic Venture progression tracked?' };
    const doc = document(title, title, text);
    const policy = assessGamingSourcePolicy(doc.publicUrl, game);
    expect(assessGamingClearSourceIdentity(doc, input, policy, true).status).toBe('verified');
    const otherOwner = { ...doc, text: text.replace('This ' + game, 'This Elden Ring') };
    expect(assessGamingClearSourceIdentity(otherOwner, input, policy, true).reasonCodes).toEqual(['GAME_MISMATCH']);
    const page = '<article><h1>' + title + '</h1><p>This ' + game + ' (SWTOR) guide is a preview for game update 8.0.</p>'
      + '<p>Classic Venture progression is tracked in the Legacy panel.</p></article>';
    expect(extractGamingHtmlEvidence({ sourceUrl: doc.publicUrl, contentType: 'text/html', body: page }).articlePreviewNotice)
      .toContain('preview for game update 8.0');
  });
  it('separates same-game expansion scope from a different game', () => {
    const doc = document('Elden Ring Shadow of the Erdtree', 'Elden Ring Shadow of the Erdtree guide', prose);
    expect(assess(doc)).toMatchObject({ decision: 'reject', gates: { identity: 'verified', compatibility: 'conflict' },
      findings: expect.arrayContaining([expect.objectContaining({ code: 'EDITION_CONFLICT' })]) });
  });
  it('keeps exact requested edition identity supported without broad alias collapse', () => {
    const doc = document('Minecraft Java', 'Minecraft Java guide', 'In Minecraft Java, the copper gate opens after aligning the redstone switches. Activate the eastern switch before crossing the bridge.');
    const input = { game: 'Minecraft Java', prompt: 'How do I open the copper gate?', mode: 'guide' as const };
    expect(assessGamingClearSourceIdentity(doc, input, assessGamingSourcePolicy(doc.publicUrl, input.game)).status).toBe('verified');
  });
  it('keeps a supporting official patch source distinct from a complete build', () => {
    const doc = { ...document('Star Wars: The Old Republic', 'Star Wars: The Old Republic patch notes',
      'Game: Star Wars: The Old Republic. Patch: 2.1. Published at: 2026-09-08. Mechanic: beam damage = 20. This update changes the documented beam damage value and does not recommend a complete talent build.'),
    publicUrl: 'https://swtor.com/patchnotes/synthetic-test' };
    expect(assess(doc, { game: 'Star Wars: The Old Republic', prompt: 'Which beam damage build is best currently?', mode: 'build' })).toMatchObject({
      sourceRole: 'patch_authority', decision: 'accept', gates: { freshness: 'not_applicable' } });
  });
  it('does not make an old build current because it was fetched today', () => {
    const doc = document('Elden Ring', 'Elden Ring guide', `Game: Elden Ring. Patch: 1.0. Published at: 2024-01-01. ${prose}`);
    expect(assess(doc, { prompt: 'Which Intelligence build is best currently?', mode: 'build' })).toMatchObject({ decision: 'partial', qualityEligible: false,
      gates: { freshness: 'unknown' }, dimensionScores: { resilience: { unresolvedFacts: expect.arrayContaining(['COMBINED_APPLICABILITY_REQUIRED']) } } });
  });
  it('evaluates official structured patch metadata in its supporting role without requiring build equipment and spells', () => {
    const publicUrl = 'https://swtor.com/patchnotes/synthetic-currentness-test';
    const evidenceUnits = extractGamingHtmlEvidence({ sourceUrl: publicUrl, contentType: 'text/html',
      body: '<table><caption>Star Wars: The Old Republic update</caption><tr><th>Build</th><th>Patch</th></tr><tr><td>Hotfix Copper</td><td>2.1</td></tr></table>' }).units;
    const doc = { ...document('Star Wars: The Old Republic', 'Star Wars: The Old Republic patch notes',
      `Star Wars: The Old Republic releases this official update for the supported platforms. The following release record identifies the applicable patch and hotfix. ${evidenceUnits.map(unit => unit.text).join(' ')}`),
    publicUrl, canonicalUrl: publicUrl, evidenceUnits };
    expect(evidenceUnits.length).toBeGreaterThan(0);
    expect(assess(doc, { game: 'Star Wars: The Old Republic', prompt: 'What is a good mage build now?', mode: 'build' })).toMatchObject({
      sourceRole: 'patch_authority', decision: 'accept', dimensionScores: { leverage: { score: 4, reasonCodes: ['SUPPORTING_SOURCE_ROLE'] } } });
  });
  it('rejects explicit wrong patch and future announced changes regardless of other features', () => {
    expect(assess(document('Elden Ring', 'Elden Ring guide', `Patch: 1.0. ${prose}`), { requestedVersion: '2.0' }).decision).toBe('reject');
    expect(assess(document('Elden Ring', 'Elden Ring guide', `Effective from: 2099-01-01. ${prose}`)).decision).toBe('reject');
  });
  it('retains an explicitly applicable old baseline while requiring independent currentness verification', () => {
    const input = { prompt: 'Which Intelligence build is best currently?', mode: 'build' as const, requestedVersion: '2.0' };
    const baseline = document('Elden Ring', 'Elden Ring guide', `Patch: 1.0. Baseline valid for patches: 2.0. ${prose}`);
    expect(assess(baseline, input)).toMatchObject({ decision: 'partial', qualityEligible: false,
      gates: { compatibility: 'verified', freshness: 'unknown' } });
    const otherBaseline = document('Elden Ring', 'Elden Ring guide', `Patch: 1.0. Baseline valid for patches: 1.5. ${prose}`);
    expect(assess(otherBaseline, input)).toMatchObject({ decision: 'reject', gates: { compatibility: 'conflict' } });
  });
  it('evaluates matching historical patch evidence without treating its age as a currentness failure', () => {
    const doc = document('Elden Ring', 'Elden Ring guide', `Game: Elden Ring. Patch: 1.0. Effective from: 2024-01-01. Published at: 2024-01-01. ${prose}`);
    expect(assess(doc, { prompt: 'Explain historical patch 1.0 Intelligence spell choices.', requestedVersion: '1.0' })).toMatchObject({
      decision: 'accept', gates: { freshness: 'verified' } });
  });
  it.each(['2026-09-09T11:59:59.000Z', '2026-09-09T12:00:00.000Z'])(
    'rejects explicit applicability expiry at or before the source assessment: %s', until => {
      expect(assess(document('Elden Ring', 'Elden Ring guide', `Effective until: ${until}. ${prose}`))).toMatchObject({
        decision: 'reject', qualityEligible: false, gates: { compatibility: 'conflict' },
        blockingFindings: expect.arrayContaining([expect.objectContaining({ code: 'NO_LONGER_EFFECTIVE' })]) });
    });
  it('keeps explicit historical expiry exemptions tied to acquired matching patch evidence', () => {
    const doc = document('Elden Ring', 'Elden Ring guide', `Patch: 1.0. Effective from: 2024-01-01. Effective until: 2024-02-01. ${prose}`);
    expect(assess(doc, { prompt: 'Explain historical patch 1.0 Intelligence spell choices.', requestedVersion: '1.0' })).toMatchObject({
      decision: 'accept', qualityEligible: true });
    for (const context of [{ requestedVersion: '1.0' }, { prompt: 'Explain historical Intelligence spell choices.' },
      { prompt: 'Explain historical patch 2.0 Intelligence spell choices.', requestedVersion: '2.0' },
      { prompt: 'Explain Intelligence spell choices as of 2024-01-15.', requestedVersion: '1.0' }]) {
      expect(assess(doc, context).qualityEligible).toBe(false);
    }
  });
  it('does not treat malformed applicability dates as an unrestricted stable source', () => {
    expect(assess(document('Elden Ring', 'Elden Ring guide', `Effective until: invalid. ${prose}`))).toMatchObject({
      decision: 'clarify', qualityEligible: false, gates: { compatibility: 'unknown' } });
  });
  it('permits partial intact evidence only transiently and never invents extraction or corroboration', () => {
    expect(assess(document('Elden Ring', 'Elden Ring guide', prose, true))).toMatchObject({ decision: 'accept', qualityEligible: false,
      dimensionScores: { resilience: { score: 3, reasonCodes: ['EXTRACTION_PARTIAL'], unresolvedFacts: ['INDEPENDENT_CORROBORATION_NOT_ESTABLISHED'] } } });
    expect(assess(document('Elden Ring', 'Elden Ring guide', '')).decision).not.toBe('accept');
    const clipped = document('Elden Ring', 'Elden Ring guide', `${prose} The next spell requires`, true);
    expect(gamingClearIntactSourceText(clipped)).toBe(prose);
    expect(gamingClearIntactSourceText(document('Elden Ring', 'Elden Ring guide', 'The spell requires', true))).toBe('');
  });
  it('does not grant independent corroboration to copied source prose', () => {
    const one = assess(document('Elden Ring', 'Elden Ring guide', prose));
    const two = assess({ ...document('Elden Ring', 'Elden Ring guide', prose), publicUrl: 'https://copy.example.org/guide' });
    expect(one.dimensionScores.resilience.score).toBe(two.dimensionScores.resilience.score);
    expect(one.dimensionScores.resilience.unresolvedFacts).toContain('INDEPENDENT_CORROBORATION_NOT_ESTABLISHED');
  });
  it('binds authorization scope, question, patch, and player policy without storing their text', () => {
    const doc = document('Elden Ring', 'Elden Ring guide', prose);
    const baseline = assess(doc);
    for (const changes of [{ answerDepth: 'detailed' as const }, { spoilerMode: 'none' as const }, { requestedVersion: '1.0' },
      { prompt: 'Explain the spell choices.' }, { currentArea: 'Copper Quay' }]) expect(assess(doc, changes).contextFingerprint).not.toBe(baseline.contextFingerprint);
    expect(JSON.stringify(baseline)).not.toContain(prose);
  });
});
