import { describe, expect, it, jest } from '@jest/globals';
import { gamingAcquisitionAxios } from './testUtils/gamingAcquisitionFixtures.js';

const fetchGuide = jest.fn();
jest.unstable_mockModule('axios', () => ({ default: gamingAcquisitionAxios(fetchGuide) }));
jest.unstable_mockModule('node:dns/promises', () => ({ Resolver: class {
  async resolve4() { return ['93.184.216.34']; }
  async resolve6() { return []; }
  cancel() {}
} }));
const { assessGamingClearSourceIdentity } = await import('../src/shared/gaming/gamingClearSource.js');
const { assessGamingSourcePolicy, evaluateGamingFreshness, extractGamingFreshnessMetadata } =
  await import('../src/shared/gaming/gamingFreshnessCore.js');
const { isResolvedGamingDocumentIdentityVerified, resolveGamingDocument } = await import('../src/services/gamingDocumentResolution.js');

const suppliedUrl = 'https://swtorista.com/articles/swtor-ventures-guide/';
const canonicalName = 'Star Wars: The Old Republic';
const specialistUrl = 'https://specialist-guides.example/guide';
const authoredOpening = 'Choose an activity when creating a level-one character. Open the objectives panel after creating the character.';
const classicGameplay = 'Creating a SWTOR Classic Venture character starts a sequence of class objectives on Veteran difficulty.';

function inspect(game: string, title: string, text: string) {
  return assessGamingClearSourceIdentity({ publicUrl: specialistUrl, metadata: { title }, text },
    { game, prompt: 'Explain character progression.', mode: 'guide' }, assessGamingSourcePolicy(specialistUrl, game));
}

describe('acquired gameplay ownership in specialist guides', () => {
  it('retains canonical date attribution without attaching bare timestamps to guide passages', async () => {
    const html = `<!doctype html><html><head><title>SWTOR Ventures Guide</title>
      <link rel="canonical" href="${suppliedUrl}">
      <meta property="article:published_time" content="2026-12-15">
      <meta property="article:modified_time" content="2026-12-16"></head><body><article>
      <h1>SWTOR Ventures Guide</h1>
      <time datetime="2026-12-15" itemprop="datePublished">December 15, 2026</time>
      <time datetime="2026-12-16" itemprop="dateModified">December 16, 2026</time>
      <p>${classicGameplay} The event ends on <time datetime="2026-12-19">December 19, 2026</time>.</p>
      <time datetime="2026-12-16" itemprop="dateModified">December 16, 2026 only on the preview server</time>
      </article></body></html>`;
    fetchGuide.mockResolvedValue({ status: 200, headers: { 'content-type': 'text/html' }, data: html });
    const document = await resolveGamingDocument(suppliedUrl);
    expect(document.text).toContain(classicGameplay + ' The event ends on December 19, 2026.');
    expect(document.text).toContain('only on the preview server');
    expect(document.text).not.toContain('December 15, 2026');
    expect(document.metadata.articleDates).toEqual({
      publishedAt: '2026-12-15T00:00:00.000Z', sourceUpdatedAt: '2026-12-16T00:00:00.000Z'
    });
  });

  it.each([
    { scope: 'site navigation and a release date', articleScope: '', patch: undefined },
    { scope: 'an unbound release reference', articleScope: '<p>See the <a href="/update">8.0 release notes</a> for other changes.</p>', patch: undefined },
    { scope: 'an authored patch declaration', articleScope: '<p>Patch: 8.0.</p>', patch: '8.0' }
  ])('checks game ownership and release applicability separately with $scope', async ({ articleScope, patch }) => {
    const releaseProse = patch ? 'Both difficulties are available in this release.'
      : 'Both difficulties are scheduled for release on December 15, 2026.';
    const html = `<!doctype html><html><head><title>SWTOR Ventures Guide</title>
      <link rel="canonical" href="${suppliedUrl}">
      <meta property="article:published_time" content="2026-12-15T01:37:30-08:00">
      <meta property="article:modified_time" content="2026-12-15T01:56:05-08:00"></head><body>
      <nav><a href="/patch">8.0 patch notes</a><a href="/diablo">In the game Diablo IV, fight demons.</a></nav>
      <main><article><header><h1>SWTOR Ventures Guide</h1></header><section class="entry-content">
      <p>${authoredOpening}</p><p>${releaseProse}</p>${articleScope}
      <h2>Classic Ventures</h2><p>${classicGameplay}</p>
      </section></article></main></body></html>`;
    fetchGuide.mockResolvedValue({ status: 200, headers: { 'content-type': 'text/html' }, data: html });
    const document = await resolveGamingDocument(suppliedUrl);
    const request = { game: canonicalName, mode: 'guide', requestedVersion: '8.0',
      prompt: 'Tell me more about Ventures in Star Wars: The Old Republic 8.0.' };
    const now = new Date('2026-12-18T05:40:00Z');
    expect(document.text).toContain(classicGameplay);
    expect(document.text).not.toContain('fight demons');
    expect(document.text).not.toContain('8.0 patch notes');
    expect(assessGamingClearSourceIdentity(document, request, assessGamingSourcePolicy(suppliedUrl, canonicalName)))
      .toMatchObject({ status: 'verified', gameIdentityVerified: true });
    const evidence = extractGamingFreshnessMetadata(document, request, now);
    expect(evidence.patch).toBe(patch);
    expect(evidence.sourceDates).toEqual({
      publishedAt: '2026-12-15T09:37:30.000Z', sourceUpdatedAt: '2026-12-15T09:56:05.000Z'
    });
    expect(isResolvedGamingDocumentIdentityVerified({ ...document, metadata: {
      ...document.metadata, articleDates: { publishedAt: '2026-12-17' }
    } }, suppliedUrl)).toBe(false);
    expect(evidence.publishedAt).toBeUndefined();
    expect(evidence.sourceUpdatedAt).toBeUndefined();
    expect(evidence.sourcePreview).toBe(patch ? undefined : true);
    const applicability = evaluateGamingFreshness({ ...request, question: request.prompt, now,
      evidence: [evidence], allowVersionScope: true });
    if (patch) {
      expect(applicability).toMatchObject({ usable: true, status: 'unverified', effectivePatch: patch,
        reasons: ['DOCUMENTED_PATCH_APPLICABILITY_VERIFIED'] });
    } else {
      expect(applicability).toMatchObject({ usable: false, reasons: ['PRE_RELEASE_SOURCE'] });
    }
  });

  it.each([
    { description: 'unknown publication date', metadata: '', lead: '' },
    { description: 'wrong canonical URL', canonical: 'https://other.example/guide', metadata:
      '<meta property="article:published_time" content="2026-12-15">' },
    { description: 'impossible publication date', metadata: '<meta property="article:published_time" content="2026-02-30">' },
    { description: 'future publication date', metadata: '<meta property="article:published_time" content="2026-12-19">' },
    { description: 'duplicate publication tags', metadata: '<meta property="article:published_time" content="2026-12-15">'
      + '<meta property="article:published_time" content="2026-12-16">' },
    { description: 'conflicting authored date', metadata: '<meta property="article:published_time" content="2026-12-15">',
      lead: '<p>Published at: 2026-12-16.</p>' },
    { description: 'update preceding publication', metadata: '<meta property="article:published_time" content="2026-12-15">'
      + '<meta property="article:modified_time" content="2026-12-14">' }
  ])('does not invent or promote an article date for $description', async ({ canonical, metadata, lead }) => {
    const html = `<!doctype html><html><head><title>SWTOR Ventures Guide</title>
      <link rel="canonical" href="${canonical ?? specialistUrl}">${metadata}</head><body>
      <nav><a href="/preview">These activities are planned for release on December 15, 2026.</a>
      <time datetime="2026-12-11">December 11, 2026</time></nav>
      <main><article><header><h1>SWTOR Ventures Guide</h1></header><section class="entry-content">
      ${lead ?? ''}<p>Features are coming in Game Update 8.0.</p>
      <p>Some players discuss rewards on the public test server.</p><p>${classicGameplay}</p>
      </section></article></main></body></html>`;
    fetchGuide.mockResolvedValue({ status: 200, headers: { 'content-type': 'text/html' }, data: html });
    const document = await resolveGamingDocument(specialistUrl);
    const now = new Date('2026-12-18T05:40:00Z');
    const evidence = extractGamingFreshnessMetadata(document, { game: canonicalName }, now);
    expect(evidence.sourceDates).toBeUndefined();
    expect(evidence.sourcePreview).toBeUndefined();
    expect(evidence.fetchedAt).toBe(now.toISOString());
  });

  it.each([
    [canonicalName, 'SWTOR', 'Veteran Venture character', 'starts a sequence of class objectives'],
    [canonicalName, 'SW:TOR', 'Expert Venture character', 'sends you into higher difficulty missions'],
    [canonicalName, 'Star Wars： The Old Republic', 'Expert Venture character', 'requires a subscription'],
    ['Elden Ring', 'Elden Ring', 'Samurai character', 'provides a katana as starting equipment'],
    ['The Elder Scrolls V: Skyrim', 'Skyrim', 'character', 'starts the main quest'],
    ['Grand Theft Auto IV', 'GTA Ⅳ', 'mission', 'starts a route along the docks'],
  ])('corroborates %s from the acquired game name %s in gameplay prose', (game, alias, entity, action) => {
    expect(inspect(game, game + ' guide', `Creating a ${alias} ${entity} ${action}.`))
      .toMatchObject({ status: 'verified', gameIdentityVerified: true });
  });

  it.each([
    'SWTOR Ventures Guide',
    'Read the SWTOR guide for character progression.',
    'Creating a SWTOR Classic Venture character?',
    'Creating a SWTOR Classic Venture character starts nothing.',
    'Creating a SWTOR Classic Venture character starts a sequence of class objectives',
    'For comparison, creating a SWTOR Classic Venture character starts a sequence of class objectives.',
    '“Creating a SWTOR Classic Venture character starts a sequence of class objectives.”',
    'Creating a SWTOR-style character starts a sequence of class objectives.',
    'Creating a SWTOR character starts a quest that never occurs in the game.',
    'Creating a SWTOR character starts the introductory quest in the unofficial Sky Edge game.',
    'Creating a SWTOR character starts the introductory quest in another game.',
    'Creating a SWTOR character starts the introductory quest in our unrelated mod.',
    'Creating a SWTOR character starts the introductory quest in a different mod.',
    'Creating a SWTOR costume character starts the cosplay contest.',
    'Creating a SWTOR character starts a costume contest.',
    'Creating a game character starts a sequence of class objectives.',
  ])('withholds independent identity for incomplete or incidental prose %s', text => {
    expect(inspect(canonicalName, 'SWTOR Ventures Guide', text))
      .toMatchObject({ status: 'unknown', gameIdentityVerified: false, reasonCodes: ['GAME_IDENTITY_UNVERIFIED'] });
  });

  it.each([
    'Creating a Diablo IV character starts a new campaign.',
    classicGameplay + ' Creating a Diablo IV character starts a new campaign.',
    'Creating a SWTOR character starts a new quest. Creating a Diablo IV character starts a new campaign; creating a SWTOR character starts a new quest.',
    'Creating a SWTOR character starts a new quest; creating a Diablo IV character starts a new campaign.',
  ])('withholds unsegmented foreign gameplay ownership under a matching heading', text => {
    expect(inspect(canonicalName, 'SWTOR Ventures Guide', text))
      .toMatchObject({ status: 'conflict', gameIdentityVerified: false, reasonCodes: ['GAME_MISMATCH'] });
  });

  it('corroborates independently authored same-game ownership clauses', () => {
    const text = 'Creating a SWTOR character starts a new quest; starting a SWTOR mission unlocks a new campaign.';
    expect(inspect(canonicalName, 'SWTOR Ventures Guide', text))
      .toMatchObject({ status: 'verified', gameIdentityVerified: true });
  });

  it.each([
    'For comparison; creating a SWTOR character starts a new quest.',
    'If the example is correct; creating a SWTOR character starts a new quest.',
    'The quote reads “Creating a SWTOR character starts a new quest; starting a SWTOR mission unlocks a new campaign.”',
    'The quote reads “Creating a SWTOR character starts a new quest; starting a SWTOR mission unlocks a new campaign.',
    'Creating a SWTOR character starts a quest in the Diablo IV tutorial; this is a reference.',
    'Creating a SWTOR character starts the introductory quest; in a different mod.',
    'Creating a SWTOR character starts a new quest;',
  ])('does not promote reference, quoted or incomplete semicolon prose %s', text => {
    expect(inspect(canonicalName, 'SWTOR Ventures Guide', text))
      .toMatchObject({ status: 'unknown', gameIdentityVerified: false });
  });

  it('does not collapse a recognized related game to its parent', () => {
    expect(inspect('Elden Ring', 'Elden Ring guide', 'Creating an Elden Ring Nightreign character starts a new route.'))
      .toMatchObject({ status: 'conflict', gameIdentityVerified: false, reasonCodes: ['GAME_MISMATCH'] });
  });

  it.each(['Classic', 'II', 'Remastered', 'Expansion', 'Classic Special Edition', 'Shadow of the Erdtree'])
  ('does not let an echoed section heading erase the scope qualifier %s', qualifier => {
    const title = 'Elden Ring guide';
    const text = `${authoredOpening} ${qualifier} Creating an Elden Ring ${qualifier} character starts a fresh campaign.`;
    expect(assessGamingClearSourceIdentity({
      publicUrl: specialistUrl, metadata: { title, headings: title + ' | ' + qualifier }, text,
    }, { game: 'Elden Ring', prompt: 'Explain character progression.', mode: 'guide' },
    assessGamingSourcePolicy(specialistUrl, 'Elden Ring'))).toMatchObject({ gameIdentityVerified: false });
  });

  it('retains conflicting gameplay ownership past the positive identity proof window', () => {
    const text = classicGameplay.replace('Classic Venture', 'Veteran Venture')
      + ' Open the objectives panel. '.repeat(1_300) + 'Creating a Diablo IV character starts a new campaign.';
    expect(inspect(canonicalName, 'SWTOR Ventures Guide', text))
      .toMatchObject({ status: 'conflict', gameIdentityVerified: false, reasonCodes: ['GAME_MISMATCH'] });
  });

  it('withholds identity when a foreign ownership candidate exceeds the sentence bound', () => {
    const target = classicGameplay.replace('Classic Venture', 'Veteran Venture');
    const foreign = 'Creating a Diablo IV character starts a new campaign' + ' with additional objectives'.repeat(22) + '.';
    expect(inspect(canonicalName, 'SWTOR Ventures Guide', target + ' ' + foreign))
      .toMatchObject({ status: 'unknown', gameIdentityVerified: false,
        diagnostic: { ruleId: 'gaming.identity.source_scope_scan_incomplete' } });
  });

  it('keeps ordinary oversized prose separate from ownership scan completeness', () => {
    const target = classicGameplay.replace('Classic Venture', 'Veteran Venture');
    const descriptions = 'The inventory contains supplies' + ' and some more items'.repeat(30) + '.';
    expect(inspect(canonicalName, 'SWTOR Ventures Guide', descriptions + ' ' + target))
      .toMatchObject({ status: 'verified', gameIdentityVerified: true });
  });

  it('withholds an overlong semicolon sentence with a later ownership start', () => {
    const target = 'Creating a SWTOR character starts a new quest.';
    const descriptions = 'The inventory contains supplies' + ' and some more items'.repeat(30)
      + '; creating a Diablo IV character starts a new campaign.';
    expect(inspect(canonicalName, 'SWTOR Ventures Guide', target + ' ' + descriptions))
      .toMatchObject({ status: 'unknown', gameIdentityVerified: false,
        diagnostic: { ruleId: 'gaming.identity.source_scope_scan_incomplete' } });
  });

  it.each([
    ['“', '”'], ['"', '"'], ['‘', '’'], ["'", "'"], ['`', '`'],
  ])('withholds ownership inside balanced and unclosed quotations %s %s', (open, close) => {
    const quoted = 'The example reads ' + open + 'Read the guide. Creating a SWTOR character starts a new quest.';
    expect(inspect(canonicalName, 'SWTOR Ventures Guide', quoted + close))
      .toMatchObject({ status: 'unknown', gameIdentityVerified: false });
    expect(inspect(canonicalName, 'SWTOR Ventures Guide', quoted))
      .toMatchObject({ status: 'unknown', gameIdentityVerified: false,
        diagnostic: { ruleId: 'gaming.identity.source_scope_scan_incomplete' } });
  });

  it('keeps an authored ownership assertion after a balanced quote and permits possessives', () => {
    const text = 'The quote “Creating a Diablo IV character starts a new quest” comes from a different guide. '
      + "Creating a SWTOR character starts the player's opening quest.";
    expect(inspect(canonicalName, 'SWTOR Ventures Guide', text))
      .toMatchObject({ status: 'verified', gameIdentityVerified: true });
  });
});
