import { describe, expect, it, jest } from '@jest/globals';
import { load } from 'cheerio';
import { extractGamingHtmlEvidence } from '../src/services/gamingHtmlEvidence.js';
import { detectGamingRegistryAlias, resolveGamingRegistryGame } from '../src/shared/gaming/gamingGameRegistry.js';

// A long page must not cost more than its length. These tests count what is read. They measure no
// time, so a slow machine changes nothing. Every page is written for this file.

const game = 'Lantern Hollow';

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
