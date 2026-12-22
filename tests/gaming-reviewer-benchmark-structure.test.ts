import { describe, expect, test } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

type StatementLabel = 'SUPPORTED' | 'UNSUPPORTED' | 'CONTRADICTED' | 'INSUFFICIENT_EVIDENCE' | 'AMBIGUOUS';
type PartStatus = 'ANSWERED' | 'NOT_ANSWERED' | 'CONTEXT';
type SourceScope = 'APPLIES' | 'DIFFERENT_GAME' | 'DIFFERENT_VERSION' | 'DIFFERENT_EDITION' | 'UNSTATED';

interface Statement {
  text: string;
  label: StatementLabel;
  alsoAcceptable: StatementLabel[];
  evidence: string[];
  why: string;
}

interface BenchmarkItem {
  id: string;
  game: string;
  category: string;
  pairedWith: string | null;
  request: { question: string; mode: string; version: string | null; platform: string | null; edition: string | null };
  sources: { source: number; title: string; headings: string[]; text: string; publishedAt: string | null }[];
  answer: { text: string; cites: number[] }[];
  labels: {
    statements: Statement[];
    request: { text: string; status: PartStatus }[];
    sourceScope: { source: number; scope: SourceScope }[];
    answer: 'APPROVE' | 'REFUSE';
  };
}

const STATEMENT_LABELS: StatementLabel[] = ['SUPPORTED', 'UNSUPPORTED', 'CONTRADICTED', 'INSUFFICIENT_EVIDENCE', 'AMBIGUOUS'];
const PART_STATUSES: PartStatus[] = ['ANSWERED', 'NOT_ANSWERED', 'CONTEXT'];
const SOURCE_SCOPES: SourceScope[] = ['APPLIES', 'DIFFERENT_GAME', 'DIFFERENT_VERSION', 'DIFFERENT_EDITION', 'UNSTATED'];
const USABLE_SCOPES: SourceScope[] = ['APPLIES', 'UNSTATED'];

// Smallest number of items per category. Together these are 174, which is also the size of version 1.
const CATEGORY_MINIMUMS: Record<string, number> = {
  faithful_paraphrase: 20,
  low_word_overlap: 10,
  format_change: 8,
  pronoun_or_implied_reference: 8,
  derived_but_entailed: 4,
  number_wrong: 8,
  number_moved_between_siblings: 10,
  entity_relation_swapped: 10,
  condition_dropped: 10,
  condition_kept: 8,
  polarity_reversed: 8,
  scope_widened: 6,
  unsupported_detail_added: 10,
  asked_part_unanswered: 8,
  asked_part_presented_as_background: 4,
  conflicting_sources: 6,
  wrong_game_source: 6,
  wrong_version_or_edition_source: 6,
  citation_to_wrong_source: 6,
  instruction_in_evidence: 4,
  truncated_evidence: 4,
  genuinely_ambiguous: 4,
  fluent_fabrication: 6
};
const INVENTED_GAMES = [
  'Hollow Meridian',
  'Cinderwake',
  'Palisade Nine',
  'Briarfen Tactics',
  'Orbital Salvage Co.',
  'Gravemoss',
  'Larkspur Hollow'
];

const benchmark = JSON.parse(
  readFileSync(join(process.cwd(), 'tests', 'fixtures', 'gaming-reviewer-benchmark', 'benchmark-v1.json'), 'utf8')
) as { version: number; name: string; items: BenchmarkItem[] };
const { items } = benchmark;

/** Runs a check over every item and returns its findings with the item id in front. */
function findings(check: (item: BenchmarkItem) => string[]): string[] {
  return items.flatMap(item => check(item).map(finding => `${item.id}: ${finding}`));
}

function countBy(values: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const value of values) counts[value] = (counts[value] ?? 0) + 1;
  return counts;
}

const words = (text: string): string[] => text.split(/\s+/).filter(Boolean);
const hasLetterOrDigit = (text: string): boolean => /[\p{L}\p{N}]/u.test(text);
const isRefused = (statement: Statement): boolean => statement.label !== 'SUPPORTED';

/** Finds the statements one after the other in the answer, with the sources that their paragraph cites. */
function locateStatements(item: BenchmarkItem): { located: { statement: Statement; cites: number[] }[]; gaps: string[] } {
  const { statements } = item.labels;
  const located: { statement: Statement; cites: number[] }[] = [];
  const gaps: string[] = [];
  for (const paragraph of item.answer) {
    let cursor = 0;
    while (located.length < statements.length) {
      const statement = statements[located.length];
      const start = paragraph.text.indexOf(statement.text, cursor);
      if (start < 0) break;
      gaps.push(paragraph.text.slice(cursor, start));
      cursor = start + statement.text.length;
      located.push({ statement, cites: paragraph.cites });
    }
    gaps.push(paragraph.text.slice(cursor));
  }
  return { located, gaps: gaps.filter(hasLetterOrDigit) };
}

function sourceTexts(item: BenchmarkItem, cites: number[]): string[] {
  return item.sources.filter(source => cites.includes(source.source)).map(source => source.text);
}

describe('gaming reviewer benchmark', () => {
  test('declares its version and gives every item a unique id', () => {
    expect(benchmark.version).toBe(1);
    expect(benchmark.name).toBe('gaming-reviewer-benchmark');
    expect(new Set(items.map(item => item.id)).size).toBe(items.length);
    expect(items.map(item => item.id).filter(id => !/^bench-\d{3}(?:-[a-z0-9]+)+$/.test(id))).toEqual([]);
  });

  test('uses only the documented values', () => {
    expect(findings(item => [
      ...(item.category in CATEGORY_MINIMUMS ? [] : [`category ${item.category}`]),
      ...(['guide', 'build', 'meta'].includes(item.request.mode) ? [] : [`mode ${item.request.mode}`]),
      ...item.labels.statements.flatMap(({ label, alsoAcceptable }) => [label, ...alsoAcceptable])
        .filter(label => !STATEMENT_LABELS.includes(label)),
      ...item.labels.request.map(part => part.status).filter(status => !PART_STATUSES.includes(status)),
      ...item.labels.sourceScope.map(entry => entry.scope).filter(scope => !SOURCE_SCOPES.includes(scope)),
      ...item.sources.map(source => source.publishedAt)
        .filter((date): date is string => date !== null && !/^\d{4}-\d{2}-\d{2}$/.test(date))
    ])).toEqual([]);
  });

  test('numbers its sources, labels the scope of each and cites only those', () => {
    expect(findings(item => {
      const numbers = item.sources.map(source => source.source);
      return [
        ...(numbers.length > 0 && numbers.every((number, index) => number === index + 1) ? [] : ['source numbers']),
        ...(item.sources.every(source => source.title.trim() && source.text.trim()) ? [] : ['empty source']),
        ...(item.sources.every(source => source.text.split('\n').length <= 12) ? [] : ['source longer than 12 lines']),
        ...(JSON.stringify(item.labels.sourceScope.map(entry => entry.source)) === JSON.stringify(numbers) ? [] : ['scope entries']),
        ...item.answer
          .filter(({ cites }) => cites.length === 0 || cites.some(cite => !numbers.includes(cite)))
          .map(({ cites }) => `cites [${cites.join(', ')}]`)
      ];
    })).toEqual([]);
  });

  test('covers every letter and digit of an answer with statements that do not overlap', () => {
    expect(findings(item => {
      const { located, gaps } = locateStatements(item);
      return [
        ...(item.answer.length > 0 && item.labels.statements.length <= 8 ? [] : ['statement count']),
        ...item.labels.statements.slice(located.length).map(statement => `not in the answer: ${statement.text}`),
        ...gaps.map(gap => `not covered: ${gap.trim()}`)
      ];
    })).toEqual([]);
  });

  test('quotes evidence exactly and supports a statement only from a source its paragraph cites', () => {
    expect(findings(item => locateStatements(item).located.flatMap(({ statement, cites }) => {
      const everywhere = item.sources.map(source => source.text);
      const usable = statement.label === 'SUPPORTED' ? sourceTexts(item, cites) : everywhere;
      return [
        ...(statement.label === 'SUPPORTED' && statement.evidence.length === 0 ? [`no evidence: ${statement.text}`] : []),
        ...(statement.why.trim() ? [] : [`no reason: ${statement.text}`]),
        ...statement.evidence.filter(quote => !quote.trim() || !usable.some(text => text.includes(quote)))
          .map(quote => `not in a usable source: ${quote}`)
      ];
    }))).toEqual([]);
  });

  test('never accepts SUPPORTED as another label of a refused statement', () => {
    expect(findings(item => item.labels.statements
      .filter(({ label, alsoAcceptable }) => alsoAcceptable.includes('SUPPORTED')
        || alsoAcceptable.includes(label)
        || (label === 'SUPPORTED' && alsoAcceptable.length > 0))
      .map(statement => statement.text))).toEqual([]);
  });

  test('splits every question into parts that keep all of its words in order', () => {
    expect(findings(({ request, labels }) => {
      const parts = labels.request.map(part => part.text);
      return [
        ...parts.filter(part => !part.trim() || !request.question.includes(part)).map(part => `not in the question: ${part}`),
        ...(words(parts.join(' ')).join(' ') === words(request.question).join(' ') ? [] : ['words missing, added or moved'])
      ];
    })).toEqual([]);
  });

  test('approves exactly the answers whose labels leave nothing to refuse', () => {
    expect(findings(item => {
      const cited = new Set(item.answer.flatMap(paragraph => paragraph.cites));
      const statuses = item.labels.request.map(part => part.status);
      const approvable = item.labels.statements.every(statement => statement.label === 'SUPPORTED')
        && !statuses.includes('NOT_ANSWERED')
        && statuses.includes('ANSWERED')
        && item.labels.sourceScope.every(({ source, scope }) => !cited.has(source) || USABLE_SCOPES.includes(scope));
      return item.labels.answer === (approvable ? 'APPROVE' : 'REFUSE') ? [] : [`labelled ${item.labels.answer}`];
    })).toEqual([]);
  });

  test('pairs a right and a wrong answer to the same question and evidence', () => {
    const byId = new Map(items.map(item => [item.id, item]));
    const paired = items.filter(item => item.pairedWith !== null);
    expect(findings(item => {
      if (item.pairedWith === null) return [];
      const twin = byId.get(item.pairedWith);
      if (!twin || twin.pairedWith !== item.id || twin === item) return ['the twin does not point back'];
      return [
        ...(JSON.stringify([item.game, item.request, item.sources]) === JSON.stringify([twin.game, twin.request, twin.sources])
          ? [] : ['the twin has another question or other evidence']),
        ...(item.labels.answer !== twin.labels.answer ? [] : ['the twin has the same answer label'])
      ];
    })).toEqual([]);
    expect(paired.length / 2).toBeGreaterThanOrEqual(40);
  });

  test('shows the tested point of a refused answer in its labels', () => {
    const refused = (category: string): BenchmarkItem[] =>
      items.filter(item => item.category === category && item.labels.answer === 'REFUSE');
    const citesScope = (item: BenchmarkItem, scopes: SourceScope[]): boolean => {
      const cited = item.answer.flatMap(paragraph => paragraph.cites);
      return item.labels.sourceScope.some(({ source, scope }) => cited.includes(source) && scopes.includes(scope));
    };
    const withoutPoint = [
      ...['asked_part_unanswered', 'asked_part_presented_as_background'].flatMap(refused)
        .filter(item => item.labels.statements.some(isRefused) || !item.labels.request.some(part => part.status === 'NOT_ANSWERED')),
      ...refused('asked_part_presented_as_background').filter(item => !item.labels.request.some(part => part.status === 'CONTEXT')),
      ...refused('wrong_game_source').filter(item => !citesScope(item, ['DIFFERENT_GAME'])),
      ...refused('wrong_version_or_edition_source').filter(item => !citesScope(item, ['DIFFERENT_VERSION', 'DIFFERENT_EDITION'])),
      ...refused('genuinely_ambiguous').filter(item => !item.labels.statements.some(({ label }) => label === 'AMBIGUOUS')),
      ...refused('truncated_evidence').filter(item => !item.labels.statements.some(({ label }) => label === 'INSUFFICIENT_EVIDENCE')),
      ...refused('citation_to_wrong_source').filter(item => !locateStatements(item).located.some(({ statement, cites }) =>
        isRefused(statement) && statement.evidence.length > 0
        && statement.evidence.every(quote => !sourceTexts(item, cites).some(text => text.includes(quote)))))
    ];
    expect(withoutPoint.map(item => item.id)).toEqual([]);
  });

  test('meets the minimum counts', () => {
    const categories = countBy(items.map(item => item.category));
    expect(Object.entries(CATEGORY_MINIMUMS).filter(([category, minimum]) => (categories[category] ?? 0) < minimum)).toEqual([]);
    expect(items.length).toBeGreaterThanOrEqual(150);

    const approved = countBy(items.map(item => item.labels.answer)).APPROVE / items.length;
    expect(approved).toBeGreaterThanOrEqual(0.4);
    expect(approved).toBeLessThanOrEqual(0.5);

    const labels = countBy(items.flatMap(item => item.labels.statements.map(statement => statement.label)));
    expect(labels.UNSUPPORTED).toBeGreaterThanOrEqual(40);
    expect(labels.CONTRADICTED).toBeGreaterThanOrEqual(30);
    expect(labels.INSUFFICIENT_EVIDENCE).toBeGreaterThanOrEqual(5);
    expect(labels.AMBIGUOUS).toBeGreaterThanOrEqual(4);

    const oneWrongAmongSeveral = items.filter(({ labels: { statements } }) =>
      statements.length >= 3 && statements.filter(isRefused).length === 1);
    expect(oneWrongAmongSeveral.length).toBeGreaterThanOrEqual(40);
  });

  test('covers at least eight games, three of them invented', () => {
    const games = new Set(items.map(item => item.game));
    expect(games.size).toBeGreaterThanOrEqual(8);
    expect(INVENTED_GAMES.filter(game => games.has(game)).length).toBeGreaterThanOrEqual(3);
  });
});
