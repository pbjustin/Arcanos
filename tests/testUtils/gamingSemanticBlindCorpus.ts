import { readFileSync } from 'node:fs';
import type { SemanticCorpusCase } from './gamingSemanticCorpusTypes.js';
import type { AuthoredStatement } from './gamingSemanticJudgeModel.js';

/**
 * Sealed blind holdout for Gaming semantic evidence validation.
 *
 * Its authors and auditors saw a format description and nothing of this
 * repository. The files were committed before the first run. See
 * `semanticBlindHoldout/README.md` for the protocol.
 */
export const SEMANTIC_BLIND_DIRECTORY = 'tests/testUtils/semanticBlindHoldout/';

interface BlindPage { url: string; title: string; body: string }
interface BlindCase extends Pick<SemanticCorpusCase, 'id' | 'group' | 'category' | 'mode' | 'question' | 'semantic' | 'request' | 'expect' | 'never'> {
  kinds: string[];
  pages: string[];
  answer: Array<{ text: string; cites: string[] }>;
  statements: AuthoredStatement[];
  parts: SemanticCorpusCase['reading']['request'];
  delivers?: Array<{ fact: string; from: string; page?: string }>;
}
export interface BlindGame { game: string; slug: string; invented: boolean; pages: Record<string, BlindPage>; cases: BlindCase[] }
export interface BlindSeal { version: number; sealed: string; digest: string; halves: Record<'a' | 'b', string[]>; files: Record<string, string> }

/** The text a digest covers, whatever line endings the checkout uses. */
export const readBlindFile = (name: string): string => readFileSync(SEMANTIC_BLIND_DIRECTORY + name, 'utf8').replace(/\r\n/gu, '\n');
export const semanticBlindSeal = JSON.parse(readBlindFile('seal.json')) as BlindSeal;

/** Restates a sealed case in the corpus format. It copies every value and judges nothing. */
export function semanticBlindCases(game: BlindGame): SemanticCorpusCase[] {
  const url = (key: string) => {
    if (key.startsWith('invented:')) return key;
    const page = game.pages[key];
    if (!page) throw new Error('The sealed case names an unknown page.');
    return page.url;
  };
  return game.cases.map(({ kinds: _kinds, pages, answer, statements, parts, delivers, ...row }) => ({
    ...row, id: `blind/${game.slug}/${row.id}`, group: `blind/${game.slug}/${row.group}`, game: game.game,
    pages: pages.map(key => ({ ...game.pages[key] })),
    answer: answer.map(block => ({ text: block.text, cites: block.cites.map(url) })),
    reading: { statements, request: parts },
    ...(delivers ? { delivers: delivers.map(({ fact, from }) => ({ fact, from: url(from) })) } : {})
  }));
}

/** One half at a time. The second half is opened only after every change the first one led to. */
export function semanticBlindHoldoutCorpus(half?: 'a' | 'b'): SemanticCorpusCase[] {
  return (half ? semanticBlindSeal.halves[half] : [...semanticBlindSeal.halves.a, ...semanticBlindSeal.halves.b])
    .flatMap(slug => semanticBlindCases(JSON.parse(readBlindFile(slug + '.json')) as BlindGame));
}
