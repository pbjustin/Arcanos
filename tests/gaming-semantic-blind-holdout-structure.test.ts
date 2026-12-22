import { describe, expect, it } from '@jest/globals';
import { createHash } from 'node:crypto';
import { SEMANTIC_CORPUS_CATEGORIES } from './testUtils/gamingSemanticCorpusTypes.js';
import { readBlindFile, semanticBlindHoldoutCorpus, semanticBlindSeal, type BlindGame } from './testUtils/gamingSemanticBlindCorpus.js';
import { problemsOf } from './testUtils/semanticBlindHoldout/validate.mjs';

/**
 * Checks that the sealed holdout is unchanged and well formed. It says nothing
 * about the backend: it imports nothing from `src` and never runs a case.
 */
const slugs = [...semanticBlindSeal.halves.a, ...semanticBlindSeal.halves.b];
const games = slugs.map(slug => JSON.parse(readBlindFile(slug + '.json')) as BlindGame);

describe('sealed Gaming blind holdout', () => {
  it('is the text that was sealed before the first run', () => {
    expect(Object.keys(semanticBlindSeal.files).sort()).toEqual(slugs.map(slug => slug + '.json').sort());
    for (const [name, digest] of Object.entries(semanticBlindSeal.files)) {
      expect({ name, digest: createHash('sha256').update(readBlindFile(name)).digest('hex') }).toEqual({ name, digest });
    }
  });

  it('meets the form its authors were given', () => {
    for (const game of games) expect({ slug: game.slug, problems: problemsOf(game) }).toEqual({ slug: game.slug, problems: [] });
  });

  it('holds eighteen cases for each of eight games, half of them supported', () => {
    expect(new Set(slugs).size).toBe(8);
    expect(games.map(game => game.slug)).toEqual(slugs);
    for (const half of ['a', 'b'] as const) {
      const cases = semanticBlindHoldoutCorpus(half);
      expect(cases).toHaveLength(72);
      expect(cases.filter(row => row.expect === 'deliver')).toHaveLength(36);
    }
    const cases = semanticBlindHoldoutCorpus();
    expect(new Set(cases.map(row => row.id)).size).toBe(144);
    expect(cases.every(row => SEMANTIC_CORPUS_CATEGORIES.includes(row.category))).toBe(true);
  });

  it('keeps every value of a sealed case', () => {
    for (const game of games) {
      const cases = semanticBlindHoldoutCorpus().filter(row => row.game === game.game);
      for (const [index, sealed] of game.cases.entries()) {
        const row = cases[index];
        expect(row).toMatchObject({ question: sealed.question, expect: sealed.expect, category: sealed.category });
        expect(row.reading).toEqual({ statements: sealed.statements, request: sealed.parts });
        expect(row.pages).toEqual(sealed.pages.map(key => game.pages[key]));
        expect(row.answer.map(block => block.text)).toEqual(sealed.answer.map(block => block.text));
        expect(row.never).toEqual(sealed.never);
        expect(row.delivers?.map(probe => probe.fact)).toEqual(sealed.delivers?.map(probe => probe.fact));
      }
    }
  });
});
