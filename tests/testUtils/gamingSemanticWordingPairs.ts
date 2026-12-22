import { readFileSync } from 'node:fs';
import type { SemanticCorpusCase } from './gamingSemanticCorpusTypes.js';

/**
 * One request for each cause that let a wording rule stop a supported answer,
 * and the same request in a wording that the rule let through. Both are
 * supported by their page. A cause is cured when the two end the same way.
 *
 * The rules are rows of the migration ledger. `previousHead` says how the case
 * ended at fc64b248b, before the causes were worked on.
 */
export const SEMANTIC_WORDING_PAIRS_FILE = 'tests/testUtils/semanticWordingPairs.json';

export interface WordingPairCase extends Pick<SemanticCorpusCase, 'id' | 'game' | 'mode' | 'question' | 'request' | 'semantic' | 'residual'> {
  cause: string;
  rules: string[];
  previousHead: 'refused' | 'delivered';
  parts?: SemanticCorpusCase['reading']['request'];
  pages: Array<{ title: string; body: string; url?: string }>;
  /** What the writer says, with the words of the page that state it and those that restrict it. `cites` counts the pages from 0. */
  answer: Array<{ text: string; evidence: string[]; limits?: string[]; cites?: number[] }>;
}

export const readWordingPairs = (): WordingPairCase[] => JSON.parse(readFileSync(SEMANTIC_WORDING_PAIRS_FILE, 'utf8')) as WordingPairCase[];

/** Restates the pairs in the corpus format. It copies every value and judges nothing. */
export function semanticWordingPairs(rows = readWordingPairs()): SemanticCorpusCase[] {
  return rows.map(({ cause: _cause, rules: _rules, previousHead: _previousHead, parts, pages, answer, ...row }, index) => {
    const submitted = pages.map(({ url, ...page }, place) => ({ url: url ?? `https://wording-${index + 1}-${place + 1}.example.org/page`, ...page }));
    const says = (text: string) => text.replace(/[*_`]/gu, '').replace(/[.!]\s*$/u, '');
    const written = answer.map(({ text, cites = [0] }) => ({ text, cites: cites.map(page => submitted[page].url) }));
    return { ...row, id: 'wording/' + row.id, group: 'wording/' + row.id, category: 'lexical_distance', pages: submitted, answer: written,
      reading: { statements: answer.map(({ text, evidence, limits }) => ({ says: says(text), evidence, ...(limits ? { conditions: limits } : {}) })),
        request: parts ?? [{ text: row.question, status: 'ANSWERED' }] },
      expect: 'deliver', delivers: written.map(({ text, cites }) => ({ fact: says(text), from: cites[0] })) };
  });
}
