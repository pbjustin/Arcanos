import { readFileSync } from 'node:fs';
import { describe, expect, it } from '@jest/globals';
import { readWordingPairs, semanticWordingPairs, type WordingPairCase } from './testUtils/gamingSemanticWordingPairs.js';

// The pairs are replayed with ARCANOS_SEMANTIC_CORPUS_SET=wording in
// tests/gaming-semantic-invariance.integration.test.ts. This suite holds
// what the replay cannot see: that a pair is one, and where it comes from.
const LEDGER = 'docs/audits/gaming/2026-12-21/semantic-evidence-validation/migration-ledger.csv';
const rows = readWordingPairs();
const causes = new Map<string, WordingPairCase[]>();
for (const row of rows) causes.set(row.cause, [...causes.get(row.cause) ?? [], row]);
const plain = (value: string) => value.replace(/<[^>]*>/gu, ' ').replace(/&amp;/gu, '&').replace(/\s+/gu, ' ').toLowerCase();

describe('wording pairs', () => {
  it('gives each cause one request that was refused and at most one that was delivered', () => {
    expect(causes.size).toBeGreaterThan(50);
    for (const members of causes.values()) {
      expect(members.map(row => row.previousHead)).toEqual(['refused', 'delivered'].slice(0, members.length));
      expect(new Set(members.map(row => row.game)).size).toBe(1);
    }
    expect(new Set(rows.map(row => row.id)).size).toBe(rows.length);
  });

  it('names rules of the migration ledger', () => {
    const known = new Set(readFileSync(LEDGER, 'utf8').split('\n').slice(1).map(line => line.split(',', 1)[0]));
    expect(rows.flatMap(row => row.rules).filter(rule => !known.has(rule))).toEqual([]);
    expect(rows.every(row => row.rules.length > 0)).toBe(true);
  });

  it('rests every statement and every limit on words of a page it cites', () => {
    for (const { id, pages, answer } of rows) for (const { evidence, limits = [], cites = [0] } of answer) {
      const text = cites.map(page => plain(pages[page].title + ' ' + pages[page].body)).join(' ');
      expect([id, [...evidence, ...limits].filter(words => !text.includes(plain(words)))]).toEqual([id, []]);
    }
  });

  it('expects every answer, and says of each that is still refused why', () => {
    const cases = semanticWordingPairs();
    expect(cases.every(row => row.expect === 'deliver' && row.delivers?.length === row.answer.length)).toBe(true);
    expect(rows.filter(row => row.residual !== undefined && row.residual.length < 20)).toEqual([]);
  });
});
