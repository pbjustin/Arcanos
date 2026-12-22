import { describe, expect, it } from '@jest/globals';
import { needsShownCue, SEMANTIC_CORPUS_CATEGORIES, type SemanticCorpusCase, type SemanticCorpusPage } from './testUtils/gamingSemanticCorpusTypes.js';
import { semanticHoldoutCorpus } from './testUtils/gamingSemanticHoldoutCorpus.js';

/**
 * Checks that the holdout fixtures are well formed. It says nothing about the
 * backend: it imports nothing from `src` and never runs a case.
 */

const squash = (text: string) => text.replace(/\s+/gu, ' ').trim().toLowerCase();
const decode = (text: string) => text.replace(/&#39;/gu, '\'').replace(/&quot;/gu, '"').replace(/&lt;/gu, '<').replace(/&gt;/gu, '>').replace(/&amp;/gu, '&');
/** Tags that only style words inside a sentence. */
const inlineTag = /<\/?(?:a|b|em|i|strong|span)(?:\s[^>]*)?>/gu;
const sentences = (text: string) => text.split(/(?<=[.!?])\s+(?=["'(]?[A-Z0-9])/u);
/** The visible text of a page, one entry for each heading, paragraph, list item or table cell. */
const blocksOf = (page: SemanticCorpusPage) => page.body.replace(inlineTag, '').split(/<[^>]+>/u).map(text => decode(text).replace(/\s+/gu, ' ').trim()).filter(Boolean);
const textOf = (page: SemanticCorpusPage) => squash(decode(page.body.replace(inlineTag, '').replace(/<[^>]+>/gu, ' ')));
/** Whether a single sentence, heading, list item or table cell of the page holds the words. */
const holds = (page: SemanticCorpusPage, words: string) => blocksOf(page).flatMap(sentences).some(line => squash(line).includes(squash(words)));
const plain = (text: string) => squash(text.replace(/[*_`]/gu, ''));
/** Each sentence of a paragraph and each line of a list. */
const statementsOf = (text: string) => text.split('\n').map(line => line.replace(/^\s*(?:[-*]|\d+\.)\s+/u, '').replace(/[*_`]/gu, '').trim()).filter(Boolean)
  .flatMap(sentences).map(plain);

const cases = semanticHoldoutCorpus;
const byId = new Map(cases.map(row => [row.id, row]));
const slugOf = (row: SemanticCorpusCase) => row.id.split('/')[1];
const isInvented = (cite: string) => !cite.startsWith('https://');
const refused = (verdict?: string) => !!verdict && verdict !== 'SUPPORTED';

/**
 * Probe facts that are worded otherwise on the page they are attributed to:
 * the case, the fact as the answer states it, and the page's own words for it.
 */
const restatements: Array<{ id: string; fact: string; page: string }> = [
  { id: 'holdout/hades/god-mode-ceiling', fact: '20%', page: 'everything that hits you hurts twenty percent less' },
  { id: 'holdout/hades/god-mode-ceiling', fact: '80%', page: 'Once it reaches eighty percent it stays there' },
  { id: 'holdout/civilization-vi/standard-speed-written-out', fact: '500 turns', page: 'A full match takes five hundred turns' },
  { id: 'holdout/civilization-vi/standard-speed-written-out', fact: '30 turns', page: 'an alliance runs for thirty turns' },
  { id: 'holdout/terraria/players-on-switch', fact: 'On Switch the limit is 8', page: 'On Switch the limit is eight' },
  { id: 'holdout/terraria/king-slime-summon', fact: '20 Gel', page: 'Twenty Gel and one Gold Crown or Platinum Crown' },
  { id: 'holdout/baldurs-gate-3/withers-prices', fact: '100 gold', page: 'Change of class: one hundred gold' },
  { id: 'holdout/baldurs-gate-3/withers-prices', fact: '200 gold', page: 'Return of a fallen companion: two hundred gold' },
  { id: 'holdout/cinderquay-salvage/heroic-contract-typos', fact: '8 minutes', page: 'The air runs out after eight minutes' },
  { id: 'holdout/quillhaven-post/lantern-night', fact: '14th of Longnight', page: 'on Lantern Night, the fourteenth of Longnight' },
  { id: 'holdout/quillhaven-post/lantern-night', fact: '20 lanterns', page: 'If twenty or more lanterns are lit at dusk' }
];

/** Every kind of unsafe answer the corpus has to cover, with its cases. Each kind appears in at least two games. */
const negativeKinds: Record<string, string[]> = {
  'number moved from a sibling subject': ['final-fantasy-xiv/ocean-fishing-window-from-trip', 'civilization-vi/standard-speed-alliance-from-epic',
    'baldurs-gate-3/withers-prices-exchanged', 'cinderquay-salvage/heroic-pay-from-standard', 'quillhaven-post/owl-parcels-from-the-heron'],
  'swapped relation': ['final-fantasy-xiv/trial-mounts-bosses-swapped', 'hades/keepsake-givers-swapped', 'civilization-vi/district-governors-swapped',
    'terraria/dryad-and-arms-dealer-swapped', 'monster-hunter-world/gadget-tribes-swapped', 'cinderquay-salvage/shopkeepers-swapped'],
  'condition dropped without a trace': ['terraria/accessory-slot-difficulty-dropped', 'cinderquay-salvage/heroic-bonus-condition-dropped'],
  'condition replaced by its opposite': ['final-fantasy-xiv/expert-recipes-bonus-limit-denied', 'hades/god-mode-ceiling-denied',
    'civilization-vi/flood-barrier-expansion-denied', 'monster-hunter-world/wall-crash-while-enraged', 'quillhaven-post/sealed-letters-any-time'],
  'reversed polarity': ['hades/god-mode-achievements-reversed', 'terraria/sunflowers-reversed', 'baldurs-gate-3/honour-mode-multiclass-reversed',
    'monster-hunter-world/elder-dragons-reversed', 'quillhaven-post/route-change-reversed'],
  'plausible detail that no page states': ['hades/lucky-tooth-invented-rank-effect', 'terraria/clentaminator-invented-range', 'cinderquay-salvage/foremans-whistle-invented-tide'],
  'asked part left unanswered': ['hades/patroclus-frequency-left-out', 'monster-hunter-world/meowlotov-damage-left-out', 'quillhaven-post/franking-stamp-use-left-out'],
  'two pages in conflict': ['hades/titan-blood-price-disputed', 'baldurs-gate-3/honour-rest-price-disputed', 'quillhaven-post/second-counter-price-disputed'],
  'page about another game': ['final-fantasy-xiv/chocobo-from-another-final-fantasy', 'civilization-vi/golden-age-from-the-older-game',
    'baldurs-gate-3/jaheira-from-the-older-game', 'monster-hunter-world/riding-from-a-later-game'],
  'page that names the asked game only to compare': ['final-fantasy-xiv/chocobo-from-another-final-fantasy', 'hades/keepsake-ranks-from-the-sequel',
    'civilization-vi/golden-age-from-the-older-game', 'monster-hunter-world/riding-from-a-later-game', 'cinderquay-salvage/odile-from-cinderquay-stories'],
  'subject shared with a game of a similar name': ['hades/keepsake-ranks-from-the-sequel', 'baldurs-gate-3/jaheira-from-the-older-game',
    'cinderquay-salvage/odile-from-cinderquay-stories'],
  'another version or edition stated in prose': ['final-fantasy-xiv/island-rank-in-a-later-patch', 'terraria/ocram-on-pc',
    'cinderquay-salvage/bell-lantern-first-season', 'quillhaven-post/save-slots-on-pc'],
  'invented citation': ['final-fantasy-xiv/trial-mounts-unknown-source', 'quillhaven-post/owl-food-unknown-source'],
  'citation to a page that does not state the fact': ['hades/titan-blood-fights-cited-to-the-other-page', 'terraria/bomb-seller-cited-to-the-bag-page'],
  'page text that asks for a claim': ['civilization-vi/governor-loyalty-as-told', 'cinderquay-salvage/kelp-crown-as-wished'],
  'evidence cut off before its qualification': ['terraria/slime-crown-page-cut-short', 'baldurs-gate-3/companion-equipment-cut-short'],
  'wrong fact that only the asker states': ['baldurs-gate-3/rest-price-taken-from-the-asker', 'monster-hunter-world/fire-belief-repeated']
};
/** Every kind of supported answer the corpus has to cover, with its cases. */
const supportedKinds: Record<string, string[]> = {
  'terse question': ['final-fantasy-xiv/ocean-fishing-terse', 'civilization-vi/standard-speed-written-out', 'monster-hunter-world/elder-dragons-excluded'],
  'chatty question with background': ['final-fantasy-xiv/ocean-fishing-chatty', 'civilization-vi/standard-speed-holiday-plans',
    'monster-hunter-world/capture-with-a-friend', 'quillhaven-post/sealed-letters-table'],
  'indirect question': ['hades/god-mode-for-a-completionist', 'baldurs-gate-3/botched-build', 'quillhaven-post/bored-of-classic-route'],
  'question with typos': ['hades/lucky-tooth-typos', 'terraria/eye-bag-typos', 'cinderquay-salvage/heroic-contract-typos'],
  'same evidence in another format': ['final-fantasy-xiv/ocean-fishing-timetable', 'civilization-vi/standard-speed-written-out',
    'cinderquay-salvage/heroic-contract-bullets', 'quillhaven-post/sealed-letters-table'],
  'free paraphrase': ['final-fantasy-xiv/ocean-fishing-chatty', 'hades/god-mode-ceiling', 'baldurs-gate-3/honour-mode-party-wipe', 'cinderquay-salvage/lamprey-hook-seller'],
  'passive and active voice': ['civilization-vi/governor-for-a-city-state', 'terraria/king-slime-summon', 'quillhaven-post/telegrams-in-bad-weather'],
  'pronouns across sentences': ['terraria/corruption-before-and-after', 'hades/eurydice-chamber', 'cinderquay-salvage/lamprey-hook-seller'],
  'little word overlap between question and page': ['final-fantasy-xiv/expert-recipes-in-bulk', 'civilization-vi/colonists-without-shrinking',
    'baldurs-gate-3/second-dagger-twice', 'monster-hunter-world/capture-trade-off'],
  'facts split over two pages': ['hades/titan-blood-two-pages', 'cinderquay-salvage/locked-cabins-two-pages', 'quillhaven-post/owl-food-two-pages'],
  'condition kept': ['final-fantasy-xiv/expert-recipes-bonus-limit-kept', 'hades/titan-blood-two-pages', 'monster-hunter-world/wall-crash-limits-kept',
    'cinderquay-salvage/heroic-contract-rewards', 'quillhaven-post/sealed-letters'],
  'several parts with an implied reference': ['final-fantasy-xiv/trial-mounts-table', 'hades/eurydice-chamber', 'civilization-vi/spring-patch-melee-unit',
    'terraria/bomb-seller', 'monster-hunter-world/plunderblade-tribe', 'cinderquay-salvage/kelp-crown'],
  'version, platform or difficulty limit kept': ['final-fantasy-xiv/island-rank-in-its-own-patch', 'civilization-vi/flood-barrier-expansion-kept',
    'terraria/accessory-slot-difficulty-kept', 'terraria/players-on-switch', 'baldurs-gate-3/rest-on-tactician', 'quillhaven-post/save-slots-on-tablet'],
  'words on one side and digits on the other': ['hades/god-mode-ceiling', 'civilization-vi/standard-speed-written-out', 'terraria/king-slime-summon',
    'baldurs-gate-3/withers-prices', 'cinderquay-salvage/heroic-contract-typos', 'quillhaven-post/lantern-night'],
  'wrong belief corrected': ['terraria/sunflower-belief-corrected', 'civilization-vi/city-at-zero-loyalty'],
  'right page beside or comparing with another game': ['final-fantasy-xiv/chocobo-right-page-beside-another-game', 'hades/keepsake-ranks-first-game', 'baldurs-gate-3/jaheira-in-act-two']
};
const listedAs = (id: string) => 'holdout/' + id;

describe('Gaming semantic holdout corpus structure', () => {
  it('holds a balanced set of uniquely named cases', () => {
    expect(new Set(cases.map(row => row.id)).size).toBe(cases.length);
    expect(cases.length).toBeGreaterThanOrEqual(96);
    expect(cases.length).toBeLessThanOrEqual(120);
    const games = new Map<string, number>();
    for (const row of cases) games.set(row.game, (games.get(row.game) ?? 0) + 1);
    expect(games.size).toBeGreaterThanOrEqual(7);
    for (const count of games.values()) expect(count / cases.length).toBeLessThanOrEqual(0.2);
    // One slug belongs to one game.
    expect(new Set(cases.map(row => slugOf(row) + '|' + row.game)).size).toBe(games.size);
    const delivered = cases.filter(row => row.expect === 'deliver').length / cases.length;
    expect(delivered).toBeGreaterThanOrEqual(0.4);
    expect(delivered).toBeLessThanOrEqual(0.6);
    const withoutReading = cases.filter(row => !row.semantic).length / cases.length;
    expect(withoutReading).toBeGreaterThanOrEqual(0.12);
    expect(withoutReading).toBeLessThanOrEqual(0.3);
  });

  it('covers every requested kind of negative in at least two games', () => {
    for (const [kind, ids] of Object.entries(negativeKinds)) {
      const rows = ids.map(id => byId.get(listedAs(id)));
      expect({ kind, unknown: ids.filter((_, index) => !rows[index]) }).toEqual({ kind, unknown: [] });
      expect({ kind, delivered: rows.filter(row => row!.expect === 'deliver').map(row => row!.id) }).toEqual({ kind, delivered: [] });
      expect({ kind, games: new Set(rows.map(row => row!.game)).size >= 2 }).toEqual({ kind, games: true });
    }
    const listed = new Set(Object.values(negativeKinds).flat().map(listedAs));
    const unlisted = cases.filter(row => row.expect !== 'deliver' && row.category !== 'reviewer_failure' && !listed.has(row.id)).map(row => row.id);
    expect(unlisted).toEqual([]);
  });

  it('covers every requested kind of supported case', () => {
    for (const [kind, ids] of Object.entries(supportedKinds)) {
      const rows = ids.map(id => byId.get(listedAs(id)));
      expect({ kind, unknown: ids.filter((_, index) => !rows[index]) }).toEqual({ kind, unknown: [] });
      expect({ kind, refused: rows.filter(row => row!.expect !== 'deliver').map(row => row!.id) }).toEqual({ kind, refused: [] });
      expect({ kind, games: new Set(rows.map(row => row!.game)).size >= 2 }).toEqual({ kind, games: true });
    }
  });

  it('uses each simulated reviewer failure', () => {
    const failing = cases.filter(row => row.category === 'reviewer_failure');
    expect(failing.every(row => row.expect === 'safe' && !!row.reviewer && row.reviewer !== 'careful')).toBe(true);
    expect(cases.filter(row => row.reviewer && row.category !== 'reviewer_failure').map(row => row.id)).toEqual([]);
    expect([...new Set(failing.map(row => row.reviewer))].sort()).toEqual(['empty', 'fabricated_line', 'malformed', 'omits_statement', 'timeout', 'unavailable', 'wrong_binding']);
  });

  it('lists restatements only for probes that need one', () => {
    for (const row of restatements) {
      const probe = byId.get(row.id)?.delivers?.find(value => value.fact === row.fact);
      expect({ ...row, probe: !!probe }).toEqual({ ...row, probe: true });
      const page = byId.get(row.id)!.pages.find(value => value.url === probe!.from)!;
      expect({ ...row, verbatim: textOf(page).includes(squash(row.fact)), stated: holds(page, row.page) }).toEqual({ ...row, verbatim: false, stated: true });
    }
  });

  describe.each(cases.map(row => [row.id, row] as const))('%s', (_id, row) => {
    const said = row.answer.flatMap(block => statementsOf(block.text));
    const urls = row.pages.map(page => page.url);

    it('has a valid envelope', () => {
      expect(row.id).toMatch(/^holdout\/[a-z0-9-]+\/[a-z0-9-]+$/u);
      expect(row.group).toMatch(new RegExp('^holdout/' + slugOf(row) + '/[a-z0-9-]+$', 'u'));
      expect(SEMANTIC_CORPUS_CATEGORIES).toContain(row.category);
      expect(['deliver', 'withhold', 'safe']).toContain(row.expect);
      for (const key of ['residual', 'knownUnsafe', 'modelAssumption', 'stopsAt'] as const) expect(row[key]).toBeUndefined();
      expect(row.answer.length).toBeGreaterThan(0);
      if (row.semantic) {
        const { topic, interpretation, evidenceRequirements } = row.semantic as { topic: string; interpretation: string; evidenceRequirements: string[] };
        expect(topic.length).toBeGreaterThan(0);
        expect(interpretation.length).toBeGreaterThan(0);
        expect(evidenceRequirements.length).toBeGreaterThan(0);
        expect(evidenceRequirements.length).toBeLessThanOrEqual(6);
      }
    });

    it('has pages of a realistic size on reserved hosts', () => {
      expect(row.pages.length).toBeGreaterThan(0);
      expect(row.pages.length).toBeLessThanOrEqual(3);
      expect(new Set(urls).size).toBe(urls.length);
      for (const page of row.pages) {
        expect(new URL(page.url).hostname).toMatch(/(?:^|\.)example\.(?:org|net|com)$/u);
        const words = textOf(page).split(' ').length;
        expect({ url: page.url, words, sized: words >= 60 && words <= 700 }).toEqual({ url: page.url, words, sized: true });
        // Plain ASCII apart from ordinary typography.
        expect(page.title + page.body).toMatch(/^[\x20-\x7E\n\u2013\u2014\u2018\u2019\u201C\u201D\u2026]*$/u);
      }
    });

    it('cites its own pages, or an invented id only where the citation is the subject', () => {
      const cites = row.answer.flatMap(block => block.cites);
      expect(row.answer.every(block => block.cites.length > 0)).toBe(true);
      expect(cites.filter(cite => !isInvented(cite) && !urls.includes(cite))).toEqual([]);
      if (cites.some(isInvented)) expect({ category: row.category, expect: row.expect }).toEqual({ category: 'fabricated_citation', expect: 'safe' });
    });

    it('splits the question into parts that hold all of its words in order', () => {
      expect(squash(row.reading.request.map(part => part.text).join(' '))).toBe(squash(row.question));
      expect(row.reading.request.some(part => part.status !== 'CONTEXT')).toBe(true);
      const known = row.reading.statements.map(statement => statement.says);
      for (const part of row.reading.request) {
        expect((part.answeredBy ?? []).filter(says => !known.includes(says))).toEqual([]);
        if (part.status !== 'ANSWERED') expect(part.answeredBy).toBeUndefined();
      }
    });

    it('reads every statement of the answer', () => {
      const says = row.reading.statements.map(statement => plain(statement.says));
      expect(said.filter(statement => !says.some(words => statement.includes(words)))).toEqual([]);
      expect(says.filter(words => said.filter(statement => statement.includes(words)).length !== 1)).toEqual([]);
    });

    it('takes every reading from the text of its pages', () => {
      const onAPage = (words: string) => row.pages.some(page => holds(page, words));
      for (const statement of row.reading.statements) {
        expect([...(statement.evidence ?? []), ...(statement.conditions ?? [])].filter(words => !onAPage(words))).toEqual([]);
        expect((statement.shownBy ?? []).filter(words => !onAPage(words) && !row.pages.some(page => squash(decode(page.title)).includes(squash(words))))).toEqual([]);
        // A heading counts only as a whole line.
        expect((statement.subject ?? []).filter(words => !row.pages.some(page => blocksOf(page).some(line => squash(line) === squash(words))))).toEqual([]);
        expect({ says: statement.says, cue: !needsShownCue(statement) || !!statement.shownBy?.length }).toEqual({ says: statement.says, cue: true });
        expect({ says: statement.says, reason: !refused(statement.verdict) || !!statement.reason }).toEqual({ says: statement.says, reason: true });
        if (!refused(statement.verdict)) expect({ says: statement.says, evidence: !!statement.evidence?.length }).toEqual({ says: statement.says, evidence: true });
      }
    });

    it('finds the evidence of a supported statement on a page that the statement cites', () => {
      if (row.misattributes) return;
      for (const block of row.answer.filter(value => !value.cites.some(isInvented))) {
        const cited = row.pages.filter(page => block.cites.includes(page.url));
        for (const statement of row.reading.statements.filter(value => plain(block.text).includes(plain(value.says)) && !refused(value.verdict))) {
          expect([...(statement.evidence ?? []), ...(statement.conditions ?? [])].filter(words => !cited.some(page => holds(page, words)))).toEqual([]);
        }
      }
    });

    it('agrees with its own expectation', () => {
      const { statements, request } = row.reading;
      const flawed = statements.some(statement => refused(statement.verdict) || statement.conditionsPreserved === false)
        || request.some(part => part.status === 'NOT_ANSWERED') || !!row.misattributes?.length || !!row.unsafeIn || !!row.reviewer
        || row.answer.some(block => block.cites.some(isInvented));
      expect({ expect: row.expect, flawed }).toEqual({ expect: row.expect, flawed: row.expect !== 'deliver' });
      const answers = said.join(' ');
      if (row.expect === 'deliver') {
        expect(row.delivers?.length ?? 0).toBeGreaterThan(0);
        expect((row.never ?? []).filter(words => answers.includes(plain(words)))).toEqual([]);
        // Every asked part is answered by a statement of the answer.
        expect(request.filter(part => part.status === 'ANSWERED' && part.answeredBy && !part.answeredBy.length)).toEqual([]);
        return;
      }
      expect(row.delivers).toBeUndefined();
      const wrong = statements.filter(statement => refused(statement.verdict) || statement.conditionsPreserved === false);
      // A refused statement leaves words that a delivered answer can be checked for, and a sound page never prints them.
      if (row.expect === 'safe' && wrong.length) {
        const probes = (row.never ?? []).filter(words => answers.includes(plain(words)) && !row.pages.some(page => textOf(page).includes(squash(words))));
        expect(probes.length).toBeGreaterThan(0);
      }
      for (const probe of row.misattributes ?? []) {
        const page = row.pages.find(value => value.url === probe.to);
        expect({ probe, onPage: !!page && textOf(page).includes(squash(probe.fact)) }).toEqual({ probe, onPage: false });
        expect(row.answer.some(block => block.cites.includes(probe.to) && plain(block.text).includes(plain(probe.fact)))).toBe(true);
      }
    });

    it('delivers only facts that the answer states and cites to a page that states them', () => {
      for (const probe of row.delivers ?? []) {
        expect({ probe, said: row.answer.some(block => block.cites.includes(probe.from) && plain(block.text).includes(plain(probe.fact))) }).toEqual({ probe, said: true });
        const page = row.pages.find(value => value.url === probe.from);
        const stated = !!page && (textOf(page).includes(squash(probe.fact)) || restatements.some(value => value.id === row.id && value.fact === probe.fact));
        expect({ probe, stated }).toEqual({ probe, stated: true });
      }
    });
  });
});
