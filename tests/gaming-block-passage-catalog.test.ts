import { describe, expect, it } from '@jest/globals';
import { createGamingEvidenceClaims } from '../src/services/gamingAnswerIntegrity.js';
import { assessGamingRequestCoverage } from '../src/shared/gaming/gamingClearEvidence.js';
import { gamingArticleRouteContinuation } from '../src/shared/gaming/gamingDocumentTextNormalization.js';
import { buildGamingRequestRequirements, gamingMechanicClaims, resolveGamingCoverageIntent } from '../src/shared/gaming/gamingRetrievalPolicy.js';
import type { GamingStoredKnowledgeContext } from '../src/shared/gaming/gamingStoredEvidenceCore.js';

const game = 'Tidal Archive';
type Row = { id: string; subjectId: string; sourceNumber: number; covers?: string[]; text: string };
const claim = (row: Row) => ({ evidenceId: row.id, subjectId: row.subjectId, relation: 'passage', attribute: '', value: '', unit: '', condition: '' });

// Synthetic selected records in block text: each heading, paragraph and list
// item of the acquired page is on its own line. They are not captured pages.
function knowledge(texts: string[]): GamingStoredKnowledgeContext {
  const fetchedAt = '2026-12-20T00:00:00.000Z';
  const sources = texts.map((text, index) => ({ sourceId: `source-${index}`, game, url: `https://guides.example.org/blocks-${index}`,
    sourceType: 'supplied', origin: 'live' as const, fetchedAt, snippet: text }));
  return { context: texts.join('\n\n'), sources, evidence: texts.map((text, index) => ({ sourceId: sources[index].sourceId,
    publicUrl: sources[index].url, revisionId: `revision-${index}`, recordId: `record-${index}`, recordType: 'guide' as const,
    text, lexicalScore: 1, combinedScore: 1, provenance: { fetchedAt } })) };
}

function offer(prompt: string, texts: string[], request: Partial<Parameters<typeof createGamingEvidenceClaims>[0]> = {}) {
  const input = { game, mode: 'guide' as const, prompt, ...request };
  const data = knowledge(texts);
  const selector = createGamingEvidenceClaims(input, data, assessGamingRequestCoverage(input, data), [],
    () => undefined, () => undefined, false);
  return { selector, rows: selector ? JSON.parse(selector.sourceCatalog.split('\n')[1]) as Row[] : [] };
}

/** The answer the backend prints for a selection of every offered passage. */
function printAll({ selector, rows }: ReturnType<typeof offer>): string {
  return selector!.render(JSON.stringify({ claims: rows.map(claim), notStated: [] }));
}

describe('passages read from acquired block text', () => {
  const bridge = 'Repair the bridge by placing three planks on the broken span.';
  const gate = 'Open the gate by pulling the lever in the guard house.';
  const repairs = 'How do I repair the bridge and open the gate?';

  it('does not treat a greeting as an evidence obligation or an item as interchangeable with its accessory', () => {
    const question = 'Hey, where can I buy the Brass Lantern?';
    const sentence = 'You can buy the Brass Lantern from Mira at the east pier.';
    expect(printAll(offer(question, [sentence]))).toBe(sentence + ' [1]');
    expect(offer(question, ['Buy a spare wick for the Brass Lantern at the carpentry stall.']).selector).toBeUndefined();
  });

  it('keeps the triggering action and duration of coordinated effects when a question has a filler adverb', () => {
    const prompt = 'What does the warning banner actually do?';
    const [request] = buildGamingRequestRequirements({ game, mode: 'guide', prompt });
    expect(request.terms).toEqual(['warning', 'banner']);
    const effect = 'Raising the warning banner closes the city gates and doubles entry fees until sunset.';
    const claims = gamingMechanicClaims(effect, request, true);
    expect(claims).toHaveLength(2);
    expect(claims.every(value => value.includes('until sunset'))).toBe(true);
    expect(gamingMechanicClaims(effect.replace('Raising', 'Removing'), request, true))
      .not.toEqual(expect.arrayContaining(claims));
    expect(gamingMechanicClaims('The warning banner is on the watchtower.', request)).toEqual([]);
  });

  it('binds a quantified delivery instruction and a separate calibration step to both requested tasks', () => {
    const prompt = 'How do I repair the tram and how do I calibrate the dial?';
    const first = 'To repair the tram, bring two coils to the engine and hold the switch.';
    const second = 'To calibrate the dial, set the pointer to the white mark.';
    const offered = offer(prompt, [first, second]);
    expect(printAll(offered)).toBe(first + ' [1]\n\n' + second + ' [2]');
    expect(() => offered.selector!.render(JSON.stringify({ claims: [claim(offered.rows[1])], notStated: [] }))).toThrow();
  });

  it('offers each answering paragraph on its own and never offers or prints a heading line', () => {
    const offered = offer(repairs, [['Tidal Archive bridge and gate guide', 'Repairs', bridge, 'The gate', gate].join('\n')]);
    expect(offered.rows.map(row => [row.text, row.covers])).toEqual([[bridge, ['requested topic 1']], [gate, ['requested topic 2']]]);
    expect(printAll(offered)).toBe(`${bridge} [1]\n\n${gate} [1]`);
  });

  describe('a limitation that follows the passage', () => {
    const salvage = 'Explain harbour salvage in Tidal Archive and how to get started, including prerequisites and the first concrete steps.';
    const steps = 'Before beginning harbour salvage, you must obtain a salvage permit from the harbour master. '
      + 'Harbour salvage begins by selecting a wreck and buying the permit. Sail to the selected wreck with the permit and raise the cargo.';
    const check = 'Check the tide table before committing the permit because the wreck depth depends on the tide.';

    it('stays with the passage when it limits the same action and answers nothing alone', () => {
      const offered = offer(salvage, [['Harbour salvage', 'Getting started', steps, check].join('\n')]);
      expect(offered.rows).toHaveLength(1);
      expect(offered.rows[0].text).toBe(`${steps} ${check}`);
      expect(printAll(offered)).toBe(`${steps} ${check} [1]`);
    });

    it('is left out when it is another instruction about a subject that the passage never names', () => {
      const festival = 'Paint the festival boats before sunset.';
      const offered = offer(salvage, [[steps, festival].join('\n')]);
      expect(offered.rows.map(row => row.text)).toEqual([steps]);
    });
  });

  describe('a block that completes the answer to another part of the question', () => {
    const materials = 'For harbour salvage, the required materials are rope and tar.';
    const question = 'What materials do I need for harbour salvage and where can I find them?';

    it('is printed with the paragraph it depends on, and that passage answers both parts', () => {
      const shops = 'Buy rope at the dock market and collect tar at the shipyard.';
      const offered = offer(question, [[materials, shops].join('\n')]);
      expect(offered.rows).toEqual([expect.objectContaining({ text: `${materials} ${shops}`,
        covers: ['requested topic 1', 'requested topic 2'] })]);
      expect(printAll(offered)).toBe(`${materials} ${shops} [1]`);
    });

    it('is not joined when it names other materials, so the location part has no passage', () => {
      const otherShops = 'Buy cloth at the dock market and collect resin at the shipyard.';
      expect(offer(question, [[materials, otherShops].join('\n')]).selector).toBeUndefined();
    });
  });

  describe('the route section that continues a lead', () => {
    const lead = 'After the ferry docks, Mara has arrived to meet you. Once you are in her boat, you will need to travel with her to the lighthouse.';
    const route = 'Follow the blue beacon on the map. This is your marker for the lighthouse.';
    const question = 'What should I do after the ferry docks in Tidal Archive?';

    it('is printed with the lead it continues, without the section heading', () => {
      const offered = offer(question, [[lead, 'To The Lighthouse', route].join('\n')]);
      expect(offered.rows.map(row => row.text)).toEqual([`${lead} ${route}`]);
      expect(printAll(offered)).toBe(`${lead} ${route} [1]`);
    });

    it.each([
      ['a heading that names another destination', ['To The Market', route]],
      ['a route that a later sentence invalidates', ['To The Lighthouse', 'Follow the blue beacon on the map. The beacon is obsolete.']],
      ['more prose than the route that the article scope keeps', ['To The Lighthouse', route + ' Ride past the old mill.']]
    ])('is not joined after %s', (_label, section) => {
      const offered = offer(question, [[lead, ...section].join('\n')]);
      expect(offered.rows.map(row => row.text)).toEqual([lead]);
    });
  });

  describe('a paragraph group whose answering passage cannot be printed', () => {
    const unprintable = 'Open the gate by pulling the lever in the guard house. This method works on the current patch.';

    it('offers none of its passages, so no catalog stands in for the source answer', () => {
      expect(offer(repairs, [[bridge, gate, unprintable].join('\n')]).selector).toBeUndefined();
    });

    it('leaves the passages of another paragraph group in the same record', () => {
      const offered = offer(repairs, [[bridge, gate].join('\n') + '\n\n' + unprintable]);
      expect(offered.rows.map(row => row.text)).toEqual([bridge, gate]);
    });
  });

  it('reads a heading line beside a conditioned action as no condition', () => {
    const request = { prompt: 'If I am being pursued in Tidal Archive, when can I reduce the danger score at the lantern shop?' };
    const coverageIntent = resolveGamingCoverageIntent({ game, mode: 'guide', ...request }, 'Amber Lantern',
      ['necessary condition for reducing the danger score'], { interpretation: 'Explain the Amber Lantern requirement for reducing the danger score.' });
    expect(coverageIntent?.conditionalOutcome).toBeDefined();
    const condition = 'Amber Lantern reduces your danger score only if the sentry cannot see you enter the hall.';
    const offered = offer(request.prompt, [['Before you enter', condition].join('\n')], { coverageIntent });
    expect(offered.rows.map(row => row.text)).toEqual([condition]);
    expect(printAll(offered)).toBe(`${condition} [1]`);
    // A sentence before the action is still read as its limit.
    expect(offer(request.prompt, [['Only after sunset.', condition].join('\n')], { coverageIntent }).selector).toBeUndefined();
  });
});

describe('the route continuation that the article scope keeps', () => {
  const lead = "Once you're in his car, you'll need to drive him back to his apartment.";
  const route = 'Follow the yellow marker on the radar. This is your GPS indicator for the apartment.';

  it('keeps the route action and its detail under a heading that names the destination', () => {
    expect(gamingArticleRouteContinuation(lead, 'To The Apartment', route)).toBe(route);
    expect(gamingArticleRouteContinuation(lead, 'To The Apartment', route + ' If you go off course it will automatically update.'))
      .toBe(route);
  });

  it.each([
    ['a lead that does not approach a destination', 'Roman has arrived to collect you.', 'To The Apartment', route],
    ['a lead whose approach is not affirmed', "You might need to drive him back to his apartment.", 'To The Apartment', route],
    ['a heading that names another destination', lead, 'To The Docks', route],
    ['prose that does not begin with a route action', lead, 'To The Apartment', 'The apartment is in Hove Beach.'],
    ['a later sentence that invalidates the route', lead, 'To The Apartment', 'Follow the yellow marker on the radar. Do not follow this marker.']
  ])('keeps nothing for %s', (_label, before, heading, prose) => {
    expect(gamingArticleRouteContinuation(before, heading, prose)).toBeUndefined();
  });
});
