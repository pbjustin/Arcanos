import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { load } from 'cheerio';
import { gamingAcquisitionAxios } from './testUtils/gamingAcquisitionFixtures.js';
import type { GamingEvidenceUnit } from '../src/shared/gaming/gamingEvidenceUnits.js';

// A long page must not cost more than its length. These tests count what is read. They measure no
// time, so a slow machine changes nothing. Every page is written for this file.
const http = jest.fn<any>();
jest.unstable_mockModule('axios', () => ({ default: gamingAcquisitionAxios(http) }));
jest.unstable_mockModule('node:dns/promises', () => ({ Resolver: class {
  async resolve4() { return ['93.184.216.34']; }
  async resolve6() { return []; }
  cancel() {}
} }));
const actualSource = await import('../src/shared/gaming/gamingClearSource.js');
const pageProse = jest.fn(actualSource.gamingClearIntactProseText);
jest.unstable_mockModule('../src/shared/gaming/gamingClearSource.js', () => ({ ...actualSource, gamingClearIntactProseText: pageProse }));
const actualPassages = await import('../src/shared/gaming/gamingReadingPassages.js');
const rowText = jest.fn(actualPassages.gamingRowText);
jest.unstable_mockModule('../src/shared/gaming/gamingReadingPassages.js', () => ({ ...actualPassages, gamingRowText: rowText }));
const { evaluateGamingHybridCandidates, selectGamingHybridAcceptedEvidence, assertGamingHybridEvidenceMembership } = await import('../src/services/gamingHybridCandidates.js');
const { extractGamingHtmlEvidence } = await import('../src/services/gamingHtmlEvidence.js');
const { gamingReadingIntent } = await import('../src/shared/gaming/gamingRetrievalPolicy.js');
const { detectGamingRegistryAlias, resolveGamingRegistryGame } = await import('../src/shared/gaming/gamingGameRegistry.js');
const { readGamingEvidenceUnits } = await import('../src/shared/gaming/gamingStructuralEvidence.js');
const { logger } = await import('../src/platform/logging/structuredLogging.js');

const game = 'Lantern Hollow';
const environment = { ARCANOS_GAMING_WEB_CONTEXT_CHARS: '18000', ARCANOS_GAMING_RAG_CHUNK_CHARS: '2000', ARCANOS_GAMING_RAG_MAX_CHUNKS: '12' };
let saved: Record<string, string | undefined>;
beforeEach(() => {
  pageProse.mockReset().mockImplementation(actualSource.gamingClearIntactProseText);
  rowText.mockReset().mockImplementation(actualPassages.gamingRowText);
  saved = Object.fromEntries(Object.keys(environment).map(name => [name, process.env[name]]));
  Object.assign(process.env, environment);
  for (const level of ['info', 'warn'] as const) jest.spyOn(logger, level).mockImplementation(() => undefined);
});
afterEach(() => { for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name]; else process.env[name] = value; });

/** How many characters of long texts the searching string functions read during a run. */
function charactersRead(run: () => void): number {
  const { indexOf, includes, split } = String.prototype;
  let read = 0;
  const count = (text: string, part: unknown, from = 0) => {
    const at = indexOf.call(text, String(part), from);
    if (text.length > 2_000) read += (at < 0 ? text.length : at + String(part).length) - from;
  };
  const spies = [
    jest.spyOn(String.prototype, 'indexOf').mockImplementation(function (this: string, part, from) { count(this, part, from); return indexOf.call(this, part, from); }),
    jest.spyOn(String.prototype, 'includes').mockImplementation(function (this: string, part, from) { count(this, part, from); return includes.call(this, part, from); }),
    jest.spyOn(String.prototype, 'split').mockImplementation(function (this: string, separator: any, limit?: number) {
      if (this.length > 2_000) read += this.length;
      return split.call(this, separator, limit);
    })
  ];
  try { run(); } finally { for (const spy of spies) spy.mockRestore(); }
  return read;
}

/** A document as the resolver composes it: its prose, then a line for each of its rows. */
function longDocument(rows: number) {
  const units = Array.from({ length: rows }, (_, index) => ({ id: 'row-' + index, kind: 'table_row', text: `Item: Lantern ${index}; Pearls: ${index * 3}`,
    fields: [{ label: 'Item', value: 'Lantern ' + index }, { label: 'Pearls', value: String(index * 3) }],
    context: { scope: 'table:0/row:' + index }, integrity: { status: 'complete', reasons: [] },
    provenance: { sourceUrl: 'https://guides.example.org/wares', strategy: 'html_table', representation: 'html_dom', policyVersion: 'gaming-evidence-units/v1', locator: 'html_table:element:' + index }
  })) as GamingEvidenceUnit[];
  const prose = Array.from({ length: rows }, (_, index) => `The keeper of house ${index} lights a lamp at dusk.`).join('\n');
  return { prose, units, text: [prose, ...units.map(unit => unit.text)].join('\n\n') };
}

const request = { game, mode: 'guide' as const, prompt: 'What does the Tide Flask do?', spoilerMode: 'full' as const, protocolVersion: 'gaming-hybrid-v2' as const };
const actor = { actorKey: 'page-work-actor', workflowId: 'page-work-workflow' };
/** Accept a page of the game with this text below its introduction. */
async function accept(body: string) {
  http.mockResolvedValue({ status: 200, headers: { 'content-type': 'text/html' }, data: `<html><head><title>Tide Flask - ${game} guide</title></head><body><article><h1>Tide Flask</h1>`
    + `<p>This ${game} guide covers the Tide Flask. In ${game}, every traveller can find it on the pier.</p>${body}</article></body></html>` });
  return (await evaluateGamingHybridCandidates({ ...request, candidates: [{ url: 'https://guides.example.org/tide-flask' }] }, actor)).accepted;
}

describe('the work for one long Gaming page', () => {
  it('reads what a block says about the records near it once, however many lists and tables there are', () => {
    const page = (sections: number) => '<article><h1>Wares</h1>' + Array.from({ length: sections }, (_, index) => `<h2>House ${index}</h2><p>The keeper of house ${index} is polite.</p>`
      + `<p>He opens at dawn.</p><ul><li>Item: lantern ${index}; Price: ${index}</li></ul>`).join('') + '<p>Every price was lower before patch 2.</p><blockquote><p>That is not confirmed.</p></blockquote></article>';
    const closest = jest.spyOn(Object.getPrototypeOf(load('').prototype), 'closest');
    const extract = (sections: number) => {
      closest.mockClear();
      const { units } = extractGamingHtmlEvidence({ body: page(sections), contentType: 'text/html', sourceUrl: 'https://guides.example.org/wares' });
      return { units, work: closest.mock.calls.length };
    };
    const [half, whole] = [extract(40), extract(80)];
    expect(whole.work).toBeLessThan(half.work * 2.2);
    // The note of the article still stands with every record, and the quoted one with none.
    expect(whole.units).toHaveLength(80);
    for (const unit of whole.units) expect(unit.context.qualifiers).toEqual(['Every price was lower before patch 2.']);
  });

  it('looks for the rows of a document one after the other', () => {
    const { text, units } = longDocument(300);
    let found: GamingEvidenceUnit[] = [];
    expect(charactersRead(() => { found = readGamingEvidenceUnits(units, undefined, text); })).toBeLessThan(text.length * 3);
    expect(found).toEqual(units);
    // The order of the rows decides nothing, and a row that the text does not hold is no evidence.
    const [first, second, ...others] = units;
    expect(readGamingEvidenceUnits([...others, second, first], undefined, text)).toHaveLength(300);
    expect(readGamingEvidenceUnits([first, { ...second, text: second.text + '; Zone: north' }, ...others], undefined, text)).toEqual([first, ...others]);
  });

  it('does not copy a long text again for each of its rows, and takes a repeated row out of the prose', () => {
    const { prose, text, units } = longDocument(300);
    let left = '';
    const document = { text, evidenceUnits: units, metrics: { truncated: false } };
    // Each row is still looked for in the prose, but the text is not taken apart for it.
    const splits = jest.spyOn(String.prototype, 'split');
    left = actualSource.gamingClearIntactProseText(document);
    const long = splits.mock.contexts.filter(value => String(value).length > 2_000).length;
    splits.mockRestore();
    expect(long).toBeLessThan(5);
    expect(left).toBe(prose);
    expect(actualSource.gamingClearIntactProseText({ ...document, text: 'Look here: ' + units[7].text + '. Nice.\n' + text })).toBe('Look here: . Nice.\n' + prose);
  });

  it('rebuilds the text boundary of a page once for all passages that are checked against it', async () => {
    const house = (index: number) => `<h2>House ${index}</h2><p>${`The keeper of house ${index} sells the Tide Flask and trades rope for oil. `.repeat(24)}</p>`;
    const accepted = await accept(Array.from({ length: 12 }, (_, index) => house(index)).join(''));
    const reading = gamingReadingIntent(request)!;
    const knowledge = selectGamingHybridAcceptedEvidence({ ...request, coverageIntent: reading }, accepted, actor);
    const check = (evidence: typeof knowledge.evidence) => {
      pageProse.mockClear();
      assertGamingHybridEvidenceMembership({ ...knowledge, evidence }, accepted, { ...actor, reading });
      return pageProse.mock.calls.length;
    };
    expect(knowledge.evidence!.length).toBeGreaterThan(3);
    const one = check(knowledge.evidence!.slice(0, 1));
    expect(one).toBeGreaterThan(0);
    expect(check(knowledge.evidence)).toBe(one);
    // Every passage is still checked on its own.
    const last = knowledge.evidence!.at(-1)!;
    expect(() => check([...knowledge.evidence!.slice(0, -1), { ...last, text: last.text.replace('rope', 'gold') }])).toThrow('valid workflow');
  });

  it('makes the line of a table row once, not for every part of the page', async () => {
    const table = (name: string) => `<h2>${name}</h2><table><tr><th>Item</th><th>Pearls</th></tr>${Array.from({ length: 60 }, (_, index) => `<tr><td>Tide Flask ${name} ${index}</td><td>${index}</td></tr>`).join('')}`
      + '<tfoot><tr><td>These are the prices before patch 2.</td></tr></tfoot></table>' + '<p>The keeper of the shop trades rope for oil.</p>'.repeat(120);
    const [page] = await accept(table('north') + table('south'));
    const parts = page.evidenceRecords!.filter(record => record.normalized.use === 'reading');
    expect(parts.length).toBeGreaterThan(8);
    // Once for the records, and once where the page is read again as a whole.
    expect(rowText.mock.calls.length).toBeLessThanOrEqual(120 * 2);
    const rowsOf = (record: typeof parts[number]) => (record.normalized.rows as GamingEvidenceUnit[]).map(row => row.fields[0].value);
    expect(new Set(parts.flatMap(rowsOf)).size).toBe(120);
    for (const part of parts) for (const name of rowsOf(part)) expect(part.searchText).toContain(`Item: ${name}; Pearls: `);
  });

  it('asks once for each heading whether its section applies, not for each line below it', () => {
    const sections = [[['Tide Flask', 1]], [['Tide Flask', 1], ['On PC', 2]], [['Tide Flask', 1], ['On consoles', 2]]] as const;
    const lines = Array.from({ length: 90 }, (_, index) => `Line ${index} of the page.`);
    const structure = { sections, marks: lines.map((_line, index) => ({ role: 'text' as const, section: Math.floor(index / 30) })) };
    const applies = jest.fn((heading: string) => heading !== 'On consoles');
    const text = lines.join('\n');
    expect(actualPassages.scopeGamingReadingSections(text, { text, structure }, applies)).toBe(lines.slice(0, 60).join('\n'));
    expect(applies.mock.calls.length).toBeLessThanOrEqual(5);
  });

  it('works the names of the registry out once, not for every name that is looked up', () => {
    resolveGamingRegistryGame('Skyrim'); detectGamingRegistryAlias('a guide for Skyrim');
    const normalize = jest.spyOn(String.prototype, 'normalize');
    const work = (run: () => unknown) => { normalize.mockClear(); const result = run(); return [result, normalize.mock.calls.length]; };
    expect(work(() => resolveGamingRegistryGame(game))).toEqual([undefined, 1]);
    expect(work(() => detectGamingRegistryAlias('a guide for ' + game))).toEqual([undefined, 1]);
    expect(work(() => resolveGamingRegistryGame('skyrim')?.id)).toEqual([resolveGamingRegistryGame('Skyrim')!.id, 1]);
    expect(work(() => detectGamingRegistryAlias('a guide for Skyrim')?.id)).toEqual([resolveGamingRegistryGame('Skyrim')!.id, 1]);
  });
});
