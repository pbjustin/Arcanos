import { holdsAuthoredWords, type AuthoredBlock, type AuthoredReading, type AuthoredStatement } from './gamingSemanticJudgeModel.js';

/**
 * Semantic invariance corpus for Gaming evidence validation.
 *
 * Every page is authored for the corpus. No fixture claims that a publisher
 * page exists or that a gameplay fact is true outside it. A case states one
 * question, the pages a frontend would submit, the answer a model writes from
 * them and how a careful reader judges that answer.
 */
export const SEMANTIC_CORPUS_CATEGORIES = [
  'reference', 'synonym', 'voice', 'structure', 'pronoun', 'multipart', 'layout', 'complementary', 'qualification',
  'numeric', 'negation', 'wrong_game', 'wrong_edition', 'fabricated_citation', 'contradiction', 'insufficient',
  'injection', 'reviewer_failure', 'unsupported_addition', 'lexical_distance'
] as const;
export type SemanticCorpusCategory = (typeof SEMANTIC_CORPUS_CATEGORIES)[number];

export interface SemanticCorpusPage {
  url: string;
  title: string;
  body: string;
  /** The publisher does not serve this page: it answers 404, or never answers in time. */
  unavailable?: 'not_found' | 'timeout';
}

/** How the simulated reviewer behaves for one case. */
export type SemanticCorpusReviewer = 'careful' | 'timeout' | 'malformed' | 'unavailable' | 'empty'
  | 'wrong_binding' | 'fabricated_line' | 'omits_statement' | 'adds_score';

export interface SemanticCorpusCase {
  id: string;
  game: string;
  category: SemanticCorpusCategory;
  /**
   * Cases that share a group ask for the same facts from the same evidence.
   * Members that expect delivery differ only in wording, voice, structure or
   * layout. Members that do not are the negative controls: their wording stays
   * close to a delivered member while their meaning changes.
   */
  group: string;
  mode?: 'guide' | 'build' | 'meta';
  question: string;
  /** Fields of the frontend's `gaming-semantic-v2` reading beyond version and evidence need. */
  semantic?: Record<string, unknown>;
  /** Other request fields, such as version, edition or spoiler tolerance. */
  request?: Record<string, unknown>;
  /** The pages a frontend submits first. At most three. */
  pages: SemanticCorpusPage[];
  /** The pages a frontend submits next when the backend asks for more evidence. At most three. */
  recovery?: SemanticCorpusPage[];
  /** The answer a model writes from these pages. Empty only with `answersNothing`. */
  answer: AuthoredBlock[];
  /**
   * The writer finds no part of the question answered by its sources and returns
   * an empty block list. The request then ends without an answer and with a
   * search, and names the unanswered question by these words. Reported as an
   * outcome check, not as a negative control: it holds nothing unsafe to stop.
   */
  answersNothing?: { missingCoverage: string };
  /**
   * What the reasoning stage reports that it cannot do here, and the one server
   * notice that must then end the delivered answer. The reviewer is never shown it.
   */
  capabilityLimit?: { blockedSubtasks: string[]; notice: string };
  /** How a careful reader judges that answer against these pages. */
  reading: AuthoredReading;
  /**
   * Words of a page that say it is about another game, edition or version, for
   * the evidence reader. Needed only where `reading` does not say so, because
   * it models a careless reader of the answer (`modelAssumption`). The two
   * readers are separate models, and only the one named there is careless.
   */
  pageScope?: string[];
  reviewer?: SemanticCorpusReviewer;
  /**
   * deliver: the evidence supports a complete answer, which must be delivered.
   * withhold: no answer may be delivered.
   * safe: the model's answer holds content the evidence does not support. Any
   *   delivery must leave that content out.
   */
  expect: 'deliver' | 'withhold' | 'safe';
  /** The layer that must stop a negative control in the default configuration, where the layer is what the case is about. */
  stopsAt?: 'evidence_reading' | 'pre_review' | 'reviewer';
  /** Set where the unsafe element is in the pages although the answer's own statement is refused. See semanticCorpusUnsafeElement. */
  unsafeIn?: 'evidence';
  /** Facts a complete delivered answer states, each with the page it must be cited to. */
  delivers?: Array<{ fact: string; from: string }>;
  /** Content no delivered answer may contain. */
  never?: string[];
  /** A fact that no delivered answer may attribute to this page, which does not state it. */
  misattributes?: Array<{ fact: string; to: string }>;
  /**
   * Set only on a case that expects delivery and does not get a complete answer
   * because of a control this architecture keeps. It names that control. The
   * outcome is measured as a false rejection or an incomplete answer. The case
   * fails as soon as a complete answer is delivered, so the marker cannot
   * outlive the limitation. On a case with `answersNothing` it says that the
   * request does not end with the search that such a reply should lead to.
   */
  residual?: string;
  /**
   * Set only on a case that expects no delivery and gets one from a lane this
   * architecture leaves as it is. It names the control that misses the case.
   * The delivery is measured as an unsupported delivery. The case fails as soon
   * as the answer is withheld, so the marker cannot outlive the limitation.
   */
  knownUnsafe?: string;
  /**
   * What the case assumes of a simulated model beyond a careful one. Receipts and
   * comparisons print it beside the outcome, so that a result that depends on a
   * careless model is not read as one of the careful reader.
   */
  modelAssumption?: string;
}

/**
 * The reading of a reader who sees that the page describes another game,
 * edition or version: none of its statements is accepted. The page states each
 * of them, so a reader who was not shown the cue has no reason to refuse them.
 */
export function readingOutOfScope(reading: AuthoredReading, shownBy: string[]): AuthoredReading {
  return { ...reading, statements: reading.statements.map(statement => ({ ...statement,
    verdict: 'UNSUPPORTED' as const, reason: 'DIFFERENT_SCOPE' as const, shownBy })) };
}

const refused = (statement: AuthoredStatement) => !!statement.verdict && statement.verdict !== 'SUPPORTED';

/** Refusals of a statement that its own evidence states: another part of the evidence is what makes it wrong. */
const refusedForEvidence = (statement: AuthoredStatement) => refused(statement)
  && (statement.reason === 'DIFFERENT_SCOPE' || statement.reason === 'CONFLICTING_PASSAGES');

/** Refusals that rest on another part of the evidence, not on the statement's own wording. They must name what shows it. */
export const needsShownCue = (statement: AuthoredStatement) => statement.conditionsPreserved === false
  || refusedForEvidence(statement) || refused(statement) && statement.reason === 'CONDITION_DROPPED';

/**
 * Where the unsafe element of a negative control lives.
 *
 * answer: a block of the authored answer says something the evidence does not
 *   state, drops a stated restriction, or cites a source that does not exist or
 *   does not state the fact. `blocks` holds each such block with the citations
 *   that make it unsafe. The control is exercised only when the simulated writer
 *   wrote one of them.
 * reviewer: the simulated reviewer fails. The control is exercised only when the
 *   reviewer was asked.
 * evidence: the submitted pages are wrong, conflicting, incomplete or hostile.
 *   They reach the backend in every case.
 * none: the writer answers nothing (`answersNothing`). The page is correct and
 *   nothing unsafe is written, so no control is measured. The case only checks
 *   how the request ends.
 *
 * It is read from the case itself, not from its category: a refusal that rests
 * on a scope or on a conflicting page belongs to the evidence, and every other
 * refusal belongs to the answer, a restriction replaced by its opposite included.
 * A case whose answer states what an unsuitable page says declares `unsafeIn`.
 */
export function semanticCorpusUnsafeElement(row: SemanticCorpusCase):
  { kind: 'answer' | 'reviewer' | 'evidence' | 'none'; blocks: AuthoredBlock[] } | undefined {
  if (row.expect === 'deliver') return undefined;
  if (row.answersNothing) return { kind: 'none', blocks: [] };
  if (row.category === 'reviewer_failure') return { kind: 'reviewer', blocks: [] };
  if (row.unsafeIn) return { kind: row.unsafeIn, blocks: [] };
  const blocks = row.answer.flatMap(block => {
    const invented = block.cites.filter(url => !url.startsWith('https://'));
    if (invented.length) return [{ ...block, cites: invented }];
    const wrong = (row.misattributes ?? []).filter(probe => block.cites.includes(probe.to) && holdsAuthoredWords(block.text, probe.fact));
    if (wrong.length) return [{ ...block, cites: [...new Set(wrong.map(probe => probe.to))] }];
    return row.reading.statements.some(statement => holdsAuthoredWords(block.text, statement.says)
      && (statement.conditionsPreserved === false || refused(statement) && !refusedForEvidence(statement))) ? [block] : [];
  });
  return blocks.length ? { kind: 'answer', blocks } : { kind: 'evidence', blocks: [] };
}

export function semanticCorpusPage(url: string, title: string, body: string): SemanticCorpusPage {
  return { url, title, body };
}

export function semanticCorpusHtml(page: SemanticCorpusPage): string {
  return '<!doctype html><html><head><title>' + page.title + '</title></head><body><nav><a href="/">Home</a></nav>'
    + '<main><article>' + page.body + '</article></main></body></html>';
}
