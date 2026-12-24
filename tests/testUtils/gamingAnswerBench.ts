/**
 * One question, its pages and one answer through the real evidence contract:
 * the reading and its checks, both reviews and theirs, the decision about each
 * statement and what is delivered. Only the three model replies are simulated,
 * from the fixture's authored reading or from a reply that a test supplies.
 *
 * Admission is not part of it. Every page counts as admitted, so a page about
 * another game reaches the readers like any other.
 */
import { GAMING_QUESTION_READ } from '../../src/shared/gaming/gamingPlayerContext.js';
import { checkGamingAnswer, checkGamingReading, prepareGamingJudgment, prepareGamingReading, type GamingEvidenceReading,
  type GamingJudgmentDiagnostic } from '../../src/services/gamingEvidenceJudge.js';
import { answerClaims, counterAuthoredReading, judgeAuthoredReading, offeredLines, readAuthoredEvidence, type AuthoredReading, type AuthoredStatement, type OfferedCounterReview,
  type OfferedSemanticReading, type OfferedSemanticReview, type SemanticCounterReply, type SemanticReadingReply, type SemanticVerdictDocument } from './gamingSemanticJudgeModel.js';

export interface BenchPage {
  /** The page as it was extracted: each paragraph, list item or table row on a line of its own. */
  text: string;
  title?: string;
  headings?: string[];
  publishedAt?: string;
  version?: string;
  /** The publisher's own page. */
  official?: true;
  /** More of the page that did not fit into the reading. */
  unshown?: string[];
}
export interface BenchCase {
  game?: string;
  mode?: 'guide' | 'build' | 'meta';
  question: string;
  pages: ReadonlyArray<string | BenchPage>;
  /** Paragraphs, each ending with its source numbers in square brackets. */
  answer: string;
  /** How a careful person judges the statements of the answer. A string stands for one that the line with these words states. */
  says: ReadonlyArray<AuthoredStatement | [says: string, evidence: string]>;
  /** The parts of the question. Without them the whole question counts as answered. */
  asks?: AuthoredReading['request'];
  things?: AuthoredReading['things'];
  refers?: AuthoredReading['refers'];
  request?: { version?: string; edition?: string; platform?: string; spoilerMode?: 'none' | 'limited' | 'full'; constraints?: string[] };
  qualifications?: string[];
  suppliedPages?: number[];
  releaseNotes?: Array<{ release: string; text: string }>;
  printed?: true;
  /** Replace or change what a simulated model replies. */
  reader?: (reply: SemanticReadingReply, offered: OfferedSemanticReading) => unknown;
  reviewer?: (reply: SemanticVerdictDocument, offered: OfferedSemanticReview) => unknown;
  counter?: (reply: SemanticCounterReply, offered: OfferedCounterReview) => unknown;
}

const FETCHED = '2026-12-20T00:00:00.000Z';
const verified = 'verified' as const;
/** The admitted evidence of a case, as the pipeline holds it. */
export function benchContext(entry: BenchCase) {
  const game = entry.game ?? 'Meridian Reef';
  const { version, edition, platform, spoilerMode, constraints } = entry.request ?? {};
  const input = { game, mode: entry.mode ?? 'guide' as const, prompt: entry.question, [GAMING_QUESTION_READ]: true as const, ...(version ? { requestedVersion: version } : {}),
    ...(edition ? { edition } : {}), ...(platform ? { platform } : {}), ...(spoilerMode ? { spoilerMode } : {}), ...(constraints ? { constraints } : {}) };
  const pages = entry.pages.map(page => typeof page === 'string' ? { text: page } : page) as BenchPage[];
  const sources = pages.map((page, index) => ({ sourceId: 'page-' + (index + 1), url: 'https://bench.invalid/' + (index + 1), title: page.title ?? game + ' guide', sourceType: 'guide',
    snippet: page.text, fetchedAt: FETCHED, scopeLines: [page.title ?? game + ' guide', page.text.split('\n')[0]], ...(page.publishedAt ? { publishedAt: page.publishedAt } : {}),
    ...(page.version ? { verifiedPatchVersion: page.version } : {}), ...(page.official ? { freshnessMetadata: { authority: 'official' } } : {}),
    ...(page.unshown ? { unshown: page.unshown.map((text, ordinal) => ({ ordinal: ordinal + 1, text })) } : {}) }));
  const evidence = pages.map((page, index) => ({ sourceId: sources[index].sourceId, revisionId: 'revision-' + index, recordId: 'record-' + index, recordType: 'guide' as const,
    publicUrl: sources[index].url, text: page.text, ordinal: 0, lexicalScore: 1, combinedScore: 1, ...(page.headings ? { headingPath: page.headings } : {}), provenance: { fetchedAt: FETCHED } }));
  const gate = { identity: verified, security: verified, provenance: verified, claimSupport: verified, compatibility: verified, freshness: verified };
  return { input, sources, knowledge: { context: '', sources, evidence, ...(entry.releaseNotes ? { releaseNotes: entry.releaseNotes } : {}) },
    assessment: { profile: 'evidence', assessmentStatus: 'completed', decision: 'accept', blockingFindings: [], contextFingerprint: 'bench', subjectHash: 'bench', rubricVersion: 'bench',
      policyProfile: 'bench', gates: gate } } as unknown as Parameters<typeof prepareGamingReading>[0];
}

export function benchReading({ question, says, asks, things, refers }: BenchCase): AuthoredReading {
  return { statements: says.map(item => Array.isArray(item) ? { says: item[0], evidence: [item[1]] } : item as AuthoredStatement),
    request: asks ?? [{ text: question, status: 'ANSWERED' }], ...(things ? { things } : {}), ...(refers ? { refers } : {}) };
}

/** Take a case from its pages to what is delivered of its answer. */
export function benchAnswer(entry: BenchCase) {
  const context = benchContext(entry);
  const authored = benchReading(entry);
  const diagnostics: GamingJudgmentDiagnostic[] = [];
  const observe = (diagnostic: GamingJudgmentDiagnostic) => { diagnostics.push(diagnostic); };
  const preparedReading = prepareGamingReading(context);
  if (!preparedReading) throw new Error('The evidence of this case cannot be read.');
  const offeredReading = JSON.parse(preparedReading.data) as OfferedSemanticReading;
  const careful = readAuthoredEvidence(offeredReading, { own: authored, members: [] });
  const read = checkGamingReading(preparedReading, entry.reader ? entry.reader(careful, offeredReading) : careful, observe);
  if (read.status !== 'STATED') return { read, reading: undefined as GamingEvidenceReading | undefined, status: undefined, outcome: 'WITHHELD' as const, answer: undefined, diagnostics, offeredReading };
  const candidate = { ...context, answer: entry.answer, reading: read.reading, qualifications: entry.qualifications ?? [], requiredSourceIds: (entry.suppliedPages ?? []).map(page => 'page-' + page),
    ...(entry.printed ? { printed: true } : {}) };
  const prepared = prepareGamingJudgment(candidate, reason => observe({ reason }));
  if (!prepared) return { read, reading: read.reading, status: 'NOT_ASSESSED' as const, outcome: 'WITHHELD' as const, answer: undefined, diagnostics, offeredReading };
  const offered = JSON.parse(prepared.data) as OfferedSemanticReview;
  const offeredCounter = JSON.parse(prepared.counterData) as OfferedCounterReview;
  const [verdict, objections] = [judgeAuthoredReading(offered, authored), counterAuthoredReading(offeredCounter, authored)];
  const checked = checkGamingAnswer(prepared, candidate, { review: entry.reviewer ? entry.reviewer(verdict, offered) : verdict,
    counter: entry.counter ? entry.counter(objections, offeredCounter) : objections }, observe);
  return { read, reading: read.reading, status: checked.status, outcome: checked.delivery?.outcome ?? 'WITHHELD' as const, answer: checked.delivery?.answer, delivery: checked.delivery,
    decision: checked.decision, unanswered: checked.unanswered, diagnostics, offeredReading, offered, offeredCounter, prepared };
}

/** The id of the one offered line that holds these words. */
export function lineSaying(offered: Pick<OfferedSemanticReview, 'passages'>, words: string): string {
  const found = offered.passages.flatMap(offeredLines).filter(([, text]) => text.includes(words));
  if (found.length !== 1) throw new Error('Expected exactly one offered line to say: ' + words);
  return found[0][0];
}

/**
 * Two reviews that make the same mistake: both uphold these statements on these
 * lines, find no condition missing and every part answered. Their replies are
 * well formed and name real lines, so only what the backend knows by itself can
 * stop such an answer. `by` leaves one of the two careful.
 */
export function upholding(rows: ReadonlyArray<readonly [statement: string, ...lines: string[]]>, by: 'both' | 'review' | 'counter' = 'both'): Pick<BenchCase, 'reviewer' | 'counter'> {
  const linesOf = (offered: Pick<OfferedSemanticReview, 'passages'>, lines: readonly string[]) => lines.map(words => lineSaying(offered, words));
  return {
    ...(by === 'counter' ? {} : { reviewer: (reply: SemanticVerdictDocument, offered: OfferedSemanticReview): SemanticVerdictDocument => {
      const units = offered.blocks.flatMap(block => block.units);
      const changed = new Map(rows.map(([statement, ...lines]) => [units.find(([, text]) => text.includes(statement))![0], linesOf(offered, lines)]));
      const upheld = reply.units.map(row => changed.has(row.unit) ? { ...row, lines: changed.get(row.unit)!, finding: 'SUPPORTED' as const } : row);
      const supported = upheld.filter(row => row.finding === 'SUPPORTED').map(row => row.unit);
      return { ...reply, stray: [], units: upheld, conditions: reply.conditions.map(row => row.state === 'MISSING' ? { ...row, state: 'NOT_NEEDED' as const } : row),
        parts: reply.parts.map(row => row.state === 'OPEN' ? { ...row, units: supported, state: 'ANSWERED' as const } : row) };
    } }),
    ...(by === 'review' ? {} : { counter: (reply: SemanticCounterReply, offered: OfferedCounterReview): SemanticCounterReply => {
      const own = answerClaims(offered);
      const changed = new Map(rows.flatMap(([statement, ...lines]) => own.filter(({ text }) => statement.includes(text) || text.includes(statement))
        .map(({ claim }) => [claim, linesOf(offered, lines)] as const)));
      if (changed.size < rows.length) throw new Error('A statement has no claim of its own.');
      return { ...reply, open: reply.open.slice(-1), claims: reply.claims.map(row => changed.has(row.claim) ? { ...row, lines: changed.get(row.claim)!, finding: 'SUPPORTED' as const } : row),
        conditions: reply.conditions.map(row => row.state === 'MISSING' ? { ...row, state: 'NOT_NEEDED' as const } : row) };
    } })
  };
}
