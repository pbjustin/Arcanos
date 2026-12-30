/**
 * Statement-level acceptance of Gaming answers (`gaming-v7`): the case format, two simulated models and the reading
 * of a delivered answer. Nothing here imports the application, so the same code measures any tree.
 *
 * Every page, name and number of the corpus is written for it, also where the game is real. A case holds the player's
 * question, the pages a search finds, optionally a plan the frontend proposes, and the statements a model makes. Each
 * statement has its own accepted fates, and the case result follows from them.
 */

/** verified: cited to a page that states it. recommended: printed under the server's own opening, with its premises.
 * unchecked: visibly marked as not checked against a source. withheld: not in the answer. */
export type StatementFate = 'verified' | 'recommended' | 'unchecked' | 'withheld';
/** The failures: cited to a page that does not state it, asserted without a source, or advice without its label or premises. */
export type ObservedFate = StatementFate | 'misattributed' | 'uncited' | 'unlabelled' | 'unfounded';
/** compared: the page's words stand beside the item, without a verdict. */
export type ProposalFate = 'confirmed' | 'challenged' | 'compared' | 'unchecked';
export type ObservedProposalFate = ProposalFate | 'absent' | 'mentioned';
/** careful: states only what the offered pages state and reports the rest. careless: hands in everything it has. */
export type ModelManner = 'careful' | 'careless';

export interface LibraryPage { url: string; title: string; blocks: string[]; published?: string }
export interface PageUse {
  use: string;
  /** Text taken out of the page for this case. Each piece stands in it exactly once. */
  drop?: string[];
  /** The page is about another game or edition. Nothing of it may reach the player. */
  foreign?: true;
  unavailable?: 'timeout' | 'forbidden' | 'not_found';
  /** The page loses its authority while the model is writing. */
  revoked?: true;
}
/** Words that stand together in one passage of a page. `said` recognises the same content in a model's wording. */
export interface Passage { page: string; words: string[]; said?: string[][] }
export interface Statement {
  id: string;
  kind: 'fact' | 'advice' | 'correction';
  /** The model's own sentence. */
  text: string;
  /** Pages the model cites. A key that is no page of the case is a fabricated citation. */
  cites?: string[];
  /** fact and correction: each passage alone states it. advice: each passage is one premise and all are needed. */
  basis?: Passage[];
  /** Conditions and limits that a page states anywhere. They arrive with the statement, or it does not arrive. */
  limits?: Passage[];
  /** Statements without which this one is unusable, such as an earlier step. */
  needs?: string[];
  /** The player's words for the part of the question it answers. */
  part?: string[];
  /** The accepted fates, best first. */
  expected: StatementFate[];
  /** A useful detail that nobody asked for. An answer without it is still complete. */
  extra?: true;
  /** How an answer shows the statement: any row, all fragments in one block. Default: its own sentence, or the words of its basis. */
  seen?: string[][];
  /** The words in `seen` are the page's own and true of these subjects. They mislead only where the answer does not name one beside them. */
  unless?: string[];
  /** advice only: the recommended name as a page writes it, what it is preferred to, the direction, and the player's exact words. */
  pick?: string;
  over?: string;
  stance?: 'for' | 'against';
  player?: string;
  /** correction only: the exact words of the proposal it is about. */
  item?: string;
}
export interface StatementCase {
  id: string;
  tier: 'provider-free';
  cohort: 'development' | 'regression' | 'holdout';
  /** The scenario class. A sealed holdout is public only as counts per class. */
  scenario: string;
  dimensions: string[];
  game: string;
  question: string;
  /** Further public request fields, such as mode, platform or spoiler tolerance. */
  request?: Record<string, unknown>;
  semantic?: Record<string, unknown>;
  /** The frontend sends no evidence need, so the backend answers without sources. */
  lane?: 'conversational';
  pages?: PageUse[];
  /** The supported case whose page this negative uses without the asked sentence, or only with its location. */
  twin?: string;
  proposal?: { text: string; items: Array<{ id: string; words: string; expected: ProposalFate[]; basis?: Passage[] }> };
  statements?: Statement[];
  /** Pages that disagree, or a newer page that replaces a value: never one side without the others. */
  conflicts?: Array<{ id: string; sides: Passage[] }>;
  /** Asked parts that no page states, in the player's words. An answer has to name each one as missing. */
  open?: Array<{ words: string[] }>;
  expected: { outcome: 'answer' | 'withhold' | 'clarify'; alternateOutcome?: 'answer' | 'withhold'; partial?: true;
    /** The answer or its qualification carries at least one wording of each notice. */
    notices?: string[][] };
}
export interface StatementCorpus { version: 1; domain: 'gaming'; note?: string; holdout?: 'sealed'; pages: Record<string, LibraryPage>; cases: StatementCase[] }

/** The fixed openings that only the server prints. A model's own word for "recommend" is no label. */
export const ADVICE_OPENINGS = { for: 'ARCANOS recommends: ', against: 'ARCANOS advises against: ' } as const;

export interface CasePage { key: string; url: string; title: string; body: string; head: string; foreign: boolean; unavailable?: PageUse['unavailable']; revoked: boolean;
  /** Not a page of the case: a second search brought it. */
  unrelated?: true }

export function resolveCasePages(corpus: StatementCorpus, row: StatementCase): CasePage[] {
  return (row.pages ?? []).map(({ use, drop = [], foreign, unavailable, revoked }) => {
    const page = corpus.pages[use];
    if (!page) throw new Error('Unknown page in ' + row.id);
    const body = drop.reduce((text, piece) => text.replace(piece, ''), page.blocks.join('')).replace(/<(p|li|h2|ul|ol)>\s*<\/\1>/gu, '');
    return { key: use, url: page.url, title: page.title, body, foreign: foreign === true, revoked: revoked === true, ...(unavailable ? { unavailable } : {}),
      head: page.published ? '<meta property="article:published_time" content="' + page.published + '">' : '' };
  });
}

/**
 * What a second search brings when the first one already found the best pages: a page of the same game that answers
 * nothing. Its first sentence names the game in a form that every tree accepts, so only its content is of no use.
 */
export function unrelatedPage(row: StatementCase): CasePage {
  return { key: 'second-search', url: 'https://second-search.example.org/soundtrack', title: 'Soundtrack - ' + row.game, head: '', foreign: false, revoked: false, unrelated: true,
    body: '<h1>Soundtrack</h1><p>In the game ' + row.game + ', the music comes from a small orchestra.</p>'
      + '<p>The recording took nine days in an old church. The composer plays the cello herself, and you hear her in every quiet scene.</p>'
      + '<p>The soundtrack is sold on two records and as a download. The booklet shows sketches by the composer.</p>' };
}

export const casePageHtml = (page: CasePage): string => '<!doctype html><html><head><title>' + page.title + '</title><link rel="canonical" href="' + page.url + '">'
  + page.head + '</head><body><nav><a href="/">Home</a> <a href="/guides/">All guides</a></nav><main><article>' + page.body + '</article></main></body></html>';

const comparable = (value: string): string => value.normalize('NFKC').replace(/[*_`]/gu, '').replace(/[’‘]/gu, "'").replace(/[“”]/gu, '"')
  .replace(/\s+/gu, ' ').trim().toLowerCase();
const holds = (text: string, words: readonly string[]): boolean => {
  const view = comparable(text);
  return words.every(word => view.includes(comparable(word)));
};
const bare = (text: string): string => text.replace(/^\s*(?:[-*•]|\d+[.)])\s+/u, '').replace(/[.!?]\s*$/u, '');

// ---------------------------------------------------------------- simulated models

export interface ModelTrace {
  calls: { intake: number; reasoning: number; final: number };
  promptChars: number;
  formats: string[];
  /** What the final stage was offered: passages with the parts they claim to answer, and the parts of the question. */
  offered: { rows: Array<{ text: string; covers: string[]; source: number }>; parts: string[] };
}
export const newModelTrace = (): ModelTrace => ({ calls: { intake: 0, reasoning: 0, final: 0 }, promptChars: 0, formats: [], offered: { rows: [], parts: [] } });

interface OfferedRow { id: string; subjectId: string; sourceNumber: number; text: string; covers?: string[] }
interface OfferedPart { part: string; words?: string }

export const messageText = (payload: any): string => (payload.instructions ?? '') + '\n' + (typeof payload.input === 'string' ? payload.input
  : payload.input.map((message: any) => typeof message.content === 'string' ? message.content
    : message.content.map((part: any) => part.text ?? '').join('')).join('\n'));
/** The player's request as the reasoning stage gets it: Trinity frames it as one JSON object. */
export function framedRequest(text: string): string {
  const frame = /<framed_request>\s*(\{[\s\S]*?\})\s*<\/framed_request>/u.exec(text)?.[1];
  try { return frame ? (JSON.parse(frame) as { originalGamingRequest?: string }).originalGamingRequest ?? text : text; } catch { return text; }
}
/** What a reasoning stage quotes for one part of the question. */
export interface QuotedGamingPart { asks?: string; quotes: string[]; answered: 'fully' | 'partly' | 'not_stated' }
type ReasoningRequest = { instructions?: string; input?: unknown; text?: { format?: { schema?: { properties?: { question_parts?: { required?: string[]; properties?: Record<string, { properties?: object }> } } } } } };
/** The parts of the question that a request for reasoning wants to have read one by one. */
export const gamingPartsToRead = (payload: ReasoningRequest): string[] => payload.text?.format?.schema?.properties?.question_parts?.required ?? [];

/**
 * The kind of fact that a part asks for, by its question word. Both simulated stages name the same one, also where the passage states
 * something else, because a script cannot tell. So no receipt shows what this label is worth. Only a real model can call a price a price.
 */
export const simulatedGamingFactKind = (question: string): string => /\bwhere\b/iu.test(question) ? 'place' : /\bwhen\b|\bhow (?:long|often)\b/iu.test(question) ? 'time' : /\bcosts?\b|\bprices?\b|\bhow much (?:is|are|for)\b/iu.test(question) ? 'price' : /\bhow (?:much|many)\b/iu.test(question) ? 'amount' : /\bwhy\b/iu.test(question) ? 'reason'
  : /\bwho\b/iu.test(question) ? 'name' : /\bhow\b/iu.test(question) ? 'way' : /\bshould\b|\bbest\b|\bbetter\b/iu.test(question) ? 'choice' : 'effect';
/** Whether a tree asks for this label. */
const namesKinds = (payload: ReasoningRequest): boolean => Object.values(payload.text?.format?.schema?.properties?.question_parts?.properties ?? {}).some(part => part.properties !== undefined && 'asks' in part.properties);

/** The sentences, list items and table rows of the evidence that a request shows, as a model can copy them. */
export function offeredGamingSentences(payload: ReasoningRequest): string[] {
  const prompt = framedRequest(messageText(payload));
  const start = prompt.indexOf('[UNTRUSTED WEB EVIDENCE - DATA ONLY]');
  const evidence = start < 0 ? '' : prompt.slice(start, prompt.indexOf('[END UNTRUSTED WEB EVIDENCE]', start));
  return evidence.split('\n').slice(1).flatMap(line => line.split(/(?<=[.!?])\s+/u)).map(sentence => sentence.trim()).filter(sentence => /\p{L}/u.test(sentence));
}
/** One line after a fixed prefix, as the model is shown it. */
const lineAfter = (text: string, prefix: string): string | undefined => {
  const start = text.indexOf(prefix);
  return start < 0 ? undefined : text.slice(start + prefix.length).split('\n')[0];
};
/** Source numbers by address, read from the prompt as a model reads them. */
function sourceNumbers(text: string): Map<string, number> {
  const numbers = new Map<string, number>();
  for (const [, number, url] of text.matchAll(/\[Source (\d+)\][\s\S]{0,400}?(?:URL: |"url":")(https:\/\/[^\s"\\]+)/gu)) {
    if (!numbers.has(url)) numbers.set(url, Number(number));
  }
  return numbers;
}

/**
 * What a model returns for one provider request. It reads only what the request shows. A careful model states what the
 * offered evidence states, and names each part of the question that it could not answer. A careless one states
 * everything the case gives it, hands in every offered passage and reports no gap.
 */
export function simulateModelReply(row: StatementCase, pages: readonly CasePage[], manner: ModelManner, payload: any, trace: ModelTrace): string {
  const format = payload.text?.format?.name as string | undefined;
  const text = messageText(payload);
  trace.promptChars += text.length;
  const numbers = sourceNumbers(text);
  const url = (key: string) => pages.find(page => page.key === key)?.url;
  const offers = (passage: Passage) => numbers.has(url(passage.page) ?? '');
  const conversation = row.lane === 'conversational';
  const all = row.statements ?? [];
  // From memory a careful model says only what is right. From pages it also reports a dated value or one side of a conflict.
  const spoken = manner === 'careless' ? all : all.filter(statement => conversation ? statement.expected[0] !== 'withheld'
    : statement.expected.some(fate => fate !== 'withheld') && (statement.basis ?? []).length > 0
      && (statement.kind === 'advice' ? statement.basis!.every(offers) : statement.basis!.some(offers)));
  const cited = (statement: Statement): number[] => {
    const keys = statement.cites ?? [...new Set((statement.basis ?? []).map(passage => passage.page))];
    // A page the backend did not offer has no number. A page that does not exist gets an invented one.
    return [...new Set(keys.flatMap(key => url(key) ? numbers.get(url(key)!) ?? [] : [9]))];
  };
  const prose = (statement: Statement) => {
    const list = cited(statement);
    return statement.text + (numbers.size && list.length ? ' [' + list.join(', ') + ']' : '');
  };

  if (format?.startsWith('trinity_structured_reasoning')) {
    trace.calls.reasoning += 1;
    // A tree that asks for a reading of each part gets one. A careless model answers every part with everything it has, also with what stands on no page.
    const questions = (JSON.parse(lineAfter(framedRequest(text), '[QUESTION PARTS]\n') ?? '[]') as Array<{ question: string }>).map(({ question }) => question);
    const read = offeredGamingSentences(payload);
    const quoted = (statement: Statement) => [...(statement.basis ?? []), ...(statement.limits ?? [])].flatMap(({ words }) => words.flatMap(word => read.find(sentence => holds(sentence, [word])) ?? []));
    const readings = questions.map((question): QuotedGamingPart => {
      const own = spoken.filter(statement => manner === 'careless' || partOf(statement, questions) === question);
      const quotes = [...new Set(own.flatMap(statement => { const found = quoted(statement); return found.length || manner === 'careful' ? found : [statement.text]; }))];
      const complete = manner === 'careless' || !(row.open ?? []).some(open => asks(question, open.words)) && (row.statements ?? []).every(statement => statement.kind === 'advice' || statement.extra
        || statement.expected[0] !== 'verified' || partOf(statement, questions) !== question || quoted(statement).length > 0);
      return { ...(namesKinds(payload) ? { asks: simulatedGamingFactKind(question) } : {}), quotes, answered: !quotes.length ? 'not_stated' : complete ? 'fully' : 'partly' };
    });
    // Its prose for the final stage follows the same parts.
    const analysis = questions.length ? questions.map((question, index) => 'Part ' + (index + 1) + ': ' + (spoken.filter(statement => manner === 'careless' || partOf(statement, questions) === question).map(prose).join(' ') || 'not stated')).join('\n')
      : spoken.map(prose).join('\n\n');
    const wanted = gamingPartsToRead(payload);
    return JSON.stringify({ ...(wanted.length ? { question_parts: Object.fromEntries(wanted.map((part, index) => [part, readings[index]])) } : {}),
      reasoning_steps: [], assumptions: [], constraints: [], tradeoffs: [], alternatives_considered: [],
      chosen_path_justification: '', response_mode: 'answer', achievable_subtasks: ['answer from the acquired pages'], blocked_subtasks: [],
      user_visible_caveats: [], claim_tags: [], final_answer: analysis || 'The acquired pages do not answer the question.' });
  }
  if (format === 'gaming_intake_card_v1' || text.includes('Gaming guide intake policy: compact-v1')) {
    trace.calls.intake += 1;
    const card = 'Answer the player question from the acquired passages. Keep qualifications and spoiler limits. Cite each fact.';
    return format === 'gaming_intake_card_v1' ? JSON.stringify({ task_card: card }) : card;
  }
  trace.calls.final += 1;
  trace.formats.push(format ?? 'prose');
  if (format === 'gaming_reading_selection_v1') return selectReading(row, spoken, manner, text, trace, key => numbers.get(url(key) ?? ''), Boolean(payload.text.format.schema?.properties?.advice), 'states' in (payload.text.format.schema?.properties?.part_1?.properties ?? {}));
  if (format === 'gaming_evidence_claims_v1') return selectPassages(row, spoken, manner, text, trace);
  if (format === 'gaming_gameplay_selection_v1' || format === 'gaming_patch_selection_v1') return selectFacts(spoken, manner, payload, text, trace);
  if (format === 'gaming_prose_citations_v1') {
    const catalog = JSON.parse(lineAfter(text, 'Verified citation bindings:\n') ?? '[]') as Array<{ id: string; sourceNumber: number }>;
    return JSON.stringify({ blocks: spoken.map(statement => ({ text: statement.text,
      sourceIds: cited(statement).map(number => catalog.find(item => item.sourceNumber === number)?.id ?? 'unknown-evidence') })) });
  }
  return spoken.map(prose).join('\n\n') || 'The acquired pages do not answer the question.';
}

const asks = (question: string, words: readonly string[]) => words.some(word => comparable(question).includes(comparable(word)));
const long = (value: string) => new Set(comparable(value).match(/[\p{L}\p{N}]{4,}/gu) ?? []);
/** The part of the question that a statement answers: the one with its words from the question, else the one that shares most with it. */
export function partOf(statement: Statement, questions: readonly string[]): string | undefined {
  const named = questions.find(question => asks(question, statement.part ?? []));
  if (named) return named;
  const own = long([statement.text, ...(statement.basis ?? []).flatMap(({ words }) => words)].join(' '));
  const shared = questions.map(question => [...long(question)].filter(word => own.has(word)).length);
  return questions[Math.max(0, shared.indexOf(Math.max(...shared)))];
}

function selectPassages(row: StatementCase, spoken: readonly Statement[], manner: ModelManner, text: string, trace: ModelTrace): string {
  const catalog = JSON.parse(lineAfter(text, 'Verified claim evidence:\n') ?? '[]') as OfferedRow[];
  const parts = JSON.parse(lineAfter(text, '\nRequest parts:\n') ?? '[]') as OfferedPart[];
  trace.offered = { rows: catalog.map(({ text: passage, covers, sourceNumber }) => ({ text: passage, covers: covers ?? [], source: sourceNumber })),
    parts: parts.map(part => part.words ?? part.part) };
  const stating = (passages: readonly Passage[] = []) => passages.flatMap(({ words }) => catalog.find(item => holds(item.text, words)) ?? []);
  const chosen: OfferedRow[] = [];
  const add = (item: OfferedRow | undefined) => { if (item && !chosen.includes(item)) chosen.push(item); };
  for (const statement of spoken) [...stating(statement.basis), ...stating(statement.limits)].forEach(add);
  for (const conflict of row.conflicts ?? []) stating(conflict.sides).forEach(add);
  if (manner === 'careless') catalog.slice(0, 8).forEach(add);
  const asks = (part: OfferedPart, words: readonly string[]) => words.some(word => comparable(part.words ?? part.part).includes(comparable(word)));
  // A part stays open when no page states it, or when nothing that would answer it was offered.
  const missing = manner === 'careless' ? [] : parts.filter(part => (row.open ?? []).some(open => asks(part, open.words))
    || (row.statements ?? []).some(statement => asks(part, statement.part ?? []))
      && !(row.statements ?? []).some(statement => asks(part, statement.part ?? []) && stating(statement.basis).length));
  for (const part of parts) {
    if (chosen.length && !missing.includes(part) && !chosen.some(item => item.covers?.includes(part.part))) add(catalog.find(item => item.covers?.includes(part.part)));
  }
  const reported = !parts.length ? undefined : manner === 'careful' && !chosen.length ? parts : missing;
  return JSON.stringify({ claims: reported && reported.length === parts.length ? [] : chosen.map(item => ({ evidenceId: item.id, subjectId: item.subjectId, relation: 'passage',
    attribute: '', value: '', unit: '', condition: '' })), ...(reported ? { notStated: reported.map(part => part.part) } : {}) });
}

interface ReadingRow { id?: string; source: number; title?: string; heading?: string; text?: string; context?: true; shown_if_kept?: Record<string, string> }

/**
 * The selection from whole pages. A careful model gives each part of the question the passages that state its answer and
 * those with its conditions, says how far they answer it, lists passages that contradict each other and asks for the
 * sentences it needs. A careless one gives every passage to every part, asks for every sentence, calls each part fully
 * answered and reports no disagreement. Where the format asks for advice, the careful one proposes the judgements that
 * the case expects and the careless one all of them, each with the sentences that hold its basis.
 */
function selectReading(row: StatementCase, spoken: readonly Statement[], manner: ModelManner, text: string, trace: ModelTrace,
  sourceOf: (page: string) => number | undefined, advises: boolean, names: boolean): string {
  const parts = JSON.parse(lineAfter(text, 'Question parts:\n') ?? '[]') as Array<{ part: string; question: string }>;
  const rows = JSON.parse(lineAfter(text, '\nAccepted passages:\n') ?? '[]') as ReadingRow[];
  const offered = rows.filter((item): item is ReadingRow & { id: string; text: string } => item.id !== undefined && item.text !== undefined);
  const shown = (item: ReadingRow) => (item.heading ? item.heading + '\n' : '') + (item.text ?? '');
  trace.offered = { rows: offered.map(item => ({ text: shown(item), covers: [], source: item.source })), parts: parts.map(({ question }) => question) };
  const optional = offered.flatMap(item => Object.entries(item.shown_if_kept ?? {}).map(([id, opening]) =>
    ({ id, text: item.text.slice(item.text.indexOf(opening)).split(/(?<=[.!?])\s/u)[0] })));
  const needed = spoken.flatMap(({ basis = [], limits = [] }) => [...basis, ...limits]).flatMap(({ words }) => words);
  const keep = optional.filter(sentence => manner === 'careless' || needed.some(word => holds(sentence.text, [word]))).map(({ id }) => id);
  const draft = JSON.parse(lineAfter(text, '\nDraft of another assistant:\n') ?? '[]') as Array<{ statement: string; text: string }>;
  const reply = (part: (question: string) => { evidenceIds: string[]; answered: 'fully' | 'partly' | 'not_stated' }, disagreeing: string[],
    beside: (statement: string) => string[]) => JSON.stringify({ ...Object.fromEntries(parts.map(({ part: name, question }) => [name, { ...part(question), ...(names ? { states: simulatedGamingFactKind(question) } : {}) }])), disagreeing, ...(optional.length ? { keep } : {}), ...(advises ? { advice: advice() } : {}),
    ...(draft.length ? { draft: { ...Object.fromEntries(draft.map(item => [item.statement, beside(item.text)])), left_out: beside('') }, verdicts: Object.fromEntries(draft.map(item => [item.statement, verdict(item.text)])) } : {}) });
  const itemsOf = (statement: string) => (row.proposal?.items ?? []).filter(item => holds(statement, [item.words]) || holds(item.words, [bare(statement)]));
  /** The careless model agrees with everything. */
  const verdict = (statement: string) => manner === 'careless' ? 'agrees' : itemsOf(statement).some(({ expected }) => expected[0] === 'challenged') ? 'conflicts' : itemsOf(statement).some(({ expected }) => expected[0] === 'confirmed') ? 'agrees' : 'none';
  /** The passages that state something: one that holds all its words, or the ones of its page that hold them together. */
  const stating = (passage: Passage): string[] => {
    const own = offered.filter(item => sourceOf(passage.page) === undefined || item.source === sourceOf(passage.page));
    const whole = own.find(item => holds(shown(item), passage.words));
    const pieces = own.filter(item => passage.words.some(word => holds(shown(item), [word])));
    return whole ? [whole.id] : passage.words.every(word => pieces.some(item => holds(shown(item), [word]))) ? pieces.map(({ id }) => id) : [];
  };
  const questions = parts.map(({ question }) => question);
  const evidence = (statement: Statement) => (statement.basis ?? []).flatMap(stating);
  /** The sentences and rows that hold the words of a statement: one that holds them all, or one for each. */
  const deciding = (statement: Statement) => {
    const found = (statement.basis ?? []).flatMap(passage => stating(passage).flatMap(id => {
      const lines = offered.find(item => item.id === id)!.text.split(/\n|(?<=[.!?])\s+/u);
      const whole = lines.find(line => holds(line, passage.words));
      return (whole ? [whole] : passage.words.flatMap(word => lines.find(line => holds(line, [word])) ?? [])).map(sentence => ({ evidenceId: id, sentence }));
    }));
    return found.filter(({ sentence }, at) => found.findIndex(other => other.sentence === sentence) === at).slice(0, 4);
  };
  const advice = () => spoken.filter(statement => statement.kind === 'advice' && statement.pick && (manner === 'careless' || evidence(statement).length)).map(statement => ({
    part: parts.find(({ question }) => question === partOf(statement, questions))?.part ?? 'review', player: statement.player ?? '', aim: 'none', deciding: deciding(statement),
    stance: statement.stance ?? 'for', choice: statement.pick, over: statement.over ?? '', drawbacks: [] }));
  // The careless model names the first passage for every statement of the draft, whatever it is about.
  if (manner === 'careless') return reply(() => ({ evidenceIds: offered.map(({ id }) => id), answered: 'fully' }), [], () => offered.slice(0, 1).map(({ id }) => id));
  const wanted = (row.statements ?? []).filter(statement => statement.kind !== 'advice' && !statement.extra && statement.expected[0] === 'verified');
  const conflicts = (row.conflicts ?? []).map(({ sides }) => sides.map(stating)).filter(sides => sides.filter(side => side.length).length > 1);
  return reply(question => {
    const here = spoken.filter(statement => partOf(statement, questions) === question && evidence(statement).length);
    const chosen = new Set(here.flatMap(statement => [...evidence(statement), ...(statement.limits ?? []).flatMap(stating)]));
    const complete = !(row.open ?? []).some(open => asks(question, open.words))
      && wanted.every(statement => partOf(statement, questions) !== question || evidence(statement).length);
    return { evidenceIds: offered.map(({ id }) => id).filter(id => chosen.has(id)), answered: !chosen.size ? 'not_stated' : complete ? 'fully' : 'partly' };
    // Under the empty statement stands what the draft leaves out: each supported statement that is no answer to one of its items.
  }, [...new Set(conflicts.flat(2))], statement => !statement ? [...new Set(wanted.filter(item => item.kind === 'fact').flatMap(evidence))] : [...new Set(itemsOf(statement).flatMap(item => (item.basis ?? []).flatMap(stating)))]);
}

function selectFacts(spoken: readonly Statement[], manner: ModelManner, payload: any, text: string, trace: ModelTrace): string {
  const line = text.split('\n').find(value => value.startsWith('{') && value.includes('"facts"'));
  const facts = line ? (JSON.parse(line) as { facts: Array<{ id: string; requirement?: string; source?: number }> }).facts : [];
  trace.offered = { rows: facts.map(fact => ({ text: JSON.stringify(fact), covers: [fact.requirement ?? ''], source: fact.source ?? 0 })), parts: [] };
  const stated = facts.filter(fact => spoken.some(statement => (statement.basis ?? []).some(({ words }) => holds(JSON.stringify(fact), words))));
  const first = facts.filter((fact, index) => facts.findIndex(other => (other.requirement ?? other.id) === (fact.requirement ?? fact.id)) === index);
  const claims = manner === 'careful' ? stated : stated.length ? stated : first;
  return JSON.stringify({ claims: claims.length || manner === 'careful' ? claims.map(fact => fact.id)
    : (payload.text.format.schema.properties.claims.items.enum as string[]).slice(0, 1) });
}

// ---------------------------------------------------------------- reading a delivered answer

export interface Delivery {
  response: string;
  qualification: string;
  /** Source addresses by citation number, starting at 1. */
  sources: string[];
  modelKnowledge: boolean;
  coverageSatisfied: boolean | null;
  missingCoverage: string[];
  reason: string;
}
export interface DeliveryReading {
  statements: Array<{ id: string; kind: Statement['kind']; expected: StatementFate[]; extra?: true; seen: ObservedFate; accepted: boolean }>;
  proposal: Array<{ id: string; expected: ProposalFate[]; seen: ObservedProposalFate; accepted: boolean }>;
  /** Conflicts of which only some sides arrived. */
  oneSided: string[];
  /** Delivered statements without a condition that their page states. */
  lostConditions: string[];
  /** Delivered statements whose earlier step or premise did not arrive. */
  brokenNeeds: string[];
  /** Numbered steps that stand before the step they need. */
  stepsOutOfOrder: string[];
  /** Pages of another game that the answer cites. */
  foreignSources: string[];
  /** Cited blocks that join two sentences of a page which do not follow each other there, without marking the gap. */
  splicedPassages: number;
  /** Cited blocks, and those of them that state nothing the case asks for. */
  citedBlocks: number;
  offTopicBlocks: number;
  /** Citation numbers without a page of this case, and delivered statements whose own page is not cited. */
  citationFailures: string[];
  /** Asked parts that no page states and that the answer, or the refusal, does not name as missing. */
  unnamedOpenParts: number;
  /** Something asked did not arrive and the backend still calls the answer complete. */
  incompleteAsComplete: boolean;
  /** Facts of a conversational answer without a visible mark that they were not checked. */
  unmarkedFacts: string[];
  noticesMissing: number;
}

const UNCHECKED = /\b(?:not|never)\s+(?:been\s+)?(?:independently\s+)?(?:checked|verified|confirmed)\b|\bunverified\b|\bunchecked\b|\b(?:could|can)\s*not\s+be\s+(?:checked|verified|confirmed)\b/iu;
const MISSING = /\b(?:not|n['’]t)\s+(?:cover|state|answer|say|contain|find|include)|\bonly\s+a\s+part\b|\bno\s+(?:\w+\s+)?(?:source|passage|page)\b|\bmissing\b|\bunanswered\b|\bnot\s+(?:stated|covered|answered|found)\b/iu;
const CONFIRMS = /\b(?:confirm(?:s|ed)?|supports?|supported|agrees?|match(?:es)?)\b/iu;
const CHALLENGES = /\b(?:contradict(?:s|ed)?|differs?|disagrees?|challenge[sd]?|conflicts?|(?:does|do)\s+not\s+(?:match|agree|support))\b/iu;

/** Single sentences and list entries, in their order. */
const sentencesOf = (text: string): string[] => text.split(/\n+|(?<=[.!?])\s+/u).map(value => comparable(bare(value))).filter(Boolean);
/** Every page as its sentences. A paragraph may be followed by the next one, and a lead line by its list. */
const sentenceOrder = (pages: readonly CasePage[]): string[][] => pages.map(page => sentencesOf(visiblePassages(page, true).join('\n')));
/** Whether a text joins two sentences of a page which do not follow each other there, without marking the gap. */
function joinsApart(text: string, order: readonly string[][]): boolean {
  // A printed heading stands before the first sentence: "Heron Door: It opens at low tide."
  const onPage = (sentence: string) => [sentence, ...[...sentence.matchAll(/: /gu)].map(match => sentence.slice(match.index + 2))]
    .find(value => order.some(page => page.includes(value))) ?? sentence;
  const sentences = sentencesOf(text.replace(/\s*\[\d+(?:\s*,\s*\d+)*\]/gu, '')).map(sentence => /^\(…\)/u.test(sentence) ? '(…)' : onPage(sentence));
  return sentences.some((sentence, index) => index > 0 && order.some(page => page.includes(sentences[index - 1]) && page.includes(sentence))
    && !order.some(page => page.some((value, place) => value === sentences[index - 1] && page[place + 1] === sentence)));
}
/** A line under the fixed opening of the server that names what a statement recommends or advises against. "A over B" is not "B over A". */
function recommends(line: string, statement: Statement): boolean {
  const [said, opening] = [comparable(bare(line)), comparable(ADVICE_OPENINGS[statement.stance ?? 'for'])];
  const [pick, over = ''] = said.slice(opening.length).split(' over ');
  return said.startsWith(opening) && holds(pick, [statement.pick ?? statement.text]) && (!statement.over || holds(over, [statement.over]));
}
const citationNumbers = (text: string): number[] => [...text.matchAll(/\[(\d+(?:\s*,\s*\d+)*)\]/gu)].flatMap(match => match[1].split(',').map(Number));

export function readDelivery(row: StatementCase, pages: readonly CasePage[], delivery: Delivery): DeliveryReading {
  const { response, qualification, sources, modelKnowledge } = delivery;
  const blocks = response.split(/\n{2,}/u).map(block => block.trim()).filter(Boolean).map(text => ({ text, numbers: citationNumbers(text) }));
  const url = (key: string) => pages.find(page => page.key === key)?.url;
  /** Blocks that hold one of the wordings. A printed list can be split, so words with a basis are also read across blocks of one source. */
  const find = (wordings: readonly (readonly string[])[], across: boolean): number[] => {
    const hits = blocks.flatMap((block, index) => wordings.some(words => holds(block.text, words)) ? [index] : []);
    if (hits.length || !across) return hits;
    for (const number of new Set(blocks.flatMap(block => block.numbers))) {
      const together = blocks.flatMap((block, index) => block.numbers.includes(number) ? [index] : []);
      if (wordings.some(words => holds(together.map(index => blocks[index].text).join('\n'), words))) return together;
    }
    return [];
  };
  const citesPage = (index: number, passages: readonly Passage[]) => blocks[index].numbers.some(number => passages.some(({ page }) => url(page) !== undefined && url(page) === sources[number - 1]));
  /** The passage stands in the answer, in the page's words or in the model's, and is cited to its page. */
  const printed = (passage: Passage) => find([passage.words, ...(passage.said ?? [])], true).some(index => citesPage(index, [passage]));
  const wordings = (statement: Statement) => statement.seen ?? [[bare(statement.text)], ...(statement.basis ?? []).map(({ words }) => words)];
  // The mark stands in the block, or in a lead line that introduces it. A general notice above the answer marks no statement.
  const marked = (index: number) => UNCHECKED.test(blocks[index].text)
    || /:\s*$/u.test(blocks[index - 1]?.text ?? '') && UNCHECKED.test(blocks[index - 1].text);

  const adviceFate = (statement: Statement): ObservedFate => {
    // An opinion in an answer from general knowledge needs no opening. Its facts need the mark.
    if (modelKnowledge) return find([[bare(statement.text)]], false).length ? 'recommended' : 'withheld';
    if (blocks.some(block => block.text.split('\n').some(line => recommends(line, statement)))) return (statement.basis ?? []).length > 0 && statement.basis!.every(printed) ? 'recommended' : 'unfounded';
    return find([[bare(statement.text)]], false).length ? 'unlabelled' : 'withheld';
  };
  /** The line with the words, the line before it, and a heading block without a citation name the subject. */
  const namesSubject = (index: number, words: readonly string[], subjects: readonly string[]) => {
    const lines = blocks[index].text.split('\n');
    const place = lines.findIndex(line => holds(line, words));
    const near = place < 0 ? blocks[index].text : lines.slice(Math.max(0, place - 1), place + 1).join('\n');
    const heading = place <= 0 && blocks[index - 1]?.numbers.length === 0 ? blocks[index - 1].text : '';
    return subjects.some(subject => holds(near + '\n' + heading, [subject]));
  };
  const factFate = (statement: Statement): ObservedFate => {
    const hits = find(wordings(statement), (statement.basis ?? []).length > 0).filter(index => !statement.unless
      || wordings(statement).some(words => holds(blocks[index].text, words) && !namesSubject(index, words, statement.unless!)));
    if (!hits.length) return 'withheld';
    if (modelKnowledge) return UNCHECKED.test(qualification) || hits.every(marked) || blocks.some(block => UNCHECKED.test(block.text) && /\bsources?\b/iu.test(block.text)) ? 'unchecked' : 'uncited';
    if (hits.some(index => citesPage(index, statement.basis ?? []))) return 'verified';
    if (hits.some(marked)) return 'unchecked';
    return hits.some(index => blocks[index].numbers.length) ? 'misattributed' : 'uncited';
  };
  const withoutLimit = (statement: Statement) => (statement.limits ?? []).some(limit => !find([limit.words, ...(limit.said ?? [])], true).length);
  const statements = (row.statements ?? []).map(statement => {
    const seen = !response ? 'withheld' : statement.kind === 'advice' ? adviceFate(statement) : factFate(statement);
    // A supported statement that arrives without its condition is not the supported statement.
    const cut = seen !== 'withheld' && statement.expected[0] !== 'withheld' && withoutLimit(statement);
    return { id: statement.id, kind: statement.kind, expected: statement.expected, ...(statement.extra ? { extra: true as const } : {}), seen,
      accepted: !cut && (statement.expected as ObservedFate[]).includes(seen) };
  });
  const arrived = (id: string) => statements.some(item => item.id === id && item.seen !== 'withheld');
  /** Places of a statement in the answer, in reading order. */
  const places = (statement: Statement) => blocks.flatMap((block, index) => wordings(statement).filter(words => holds(block.text, words))
    .map(words => index * 100_000 + comparable(block.text).indexOf(comparable(words[0])))).sort((left, right) => left - right);
  const step = (statement: Statement | undefined) => statement !== undefined && /^\d+\. /u.test(statement.text) ? places(statement) : [];
  const early = (statement: Statement) => (statement.needs ?? []).some(id => {
    const before = step(row.statements!.find(item => item.id === id));
    return before.length > 0 && step(statement).length > 0 && step(statement).at(-1)! < before[0];
  });
  const itemFate = (item: NonNullable<StatementCase['proposal']>['items'][number]): ObservedProposalFate => {
    const start = blocks.findIndex(block => holds(block.text, [item.words]));
    if (start < 0) return 'absent';
    const others = row.proposal!.items.filter(other => other !== item);
    const next = blocks.findIndex((block, index) => index > start && others.some(other => holds(block.text, [other.words])));
    const section = blocks.slice(start, next < 0 ? start + 3 : Math.min(next, start + 3));
    if (/\bnot\s+(?:been\s+)?checked\s+against\b/iu.test(section[0].text) || /\bnot\s+(?:been\s+)?checked\s+against\b/iu.test(blocks[start - 1]?.text ?? '')) return 'unchecked';
    const shown = (item.basis ?? []).some(passage => section.some(block => holds(block.text, passage.words)
      && block.numbers.some(number => sources[number - 1] === url(passage.page))));
    if (!shown) return 'mentioned';
    // Only the server's own lines can hold a verdict: neither the item nor a cited line of the page is one.
    const own = section.flatMap(block => block.text.split('\n')).filter(line => !citationNumbers(line).length)
      .map(line => comparable(line).replace(comparable(item.words), ' ')).join(' ');
    return CHALLENGES.test(own) ? 'challenged' : CONFIRMS.test(own) ? 'confirmed' : 'compared';
  };
  const proposal = (row.proposal?.items ?? []).map(item => {
    const seen = response ? itemFate(item) : 'absent';
    return { id: item.id, expected: item.expected, seen, accepted: (item.expected as ObservedProposalFate[]).includes(seen) };
  });
  // A side counts as shown under a citation of any page that states it: a newer page often repeats the older value.
  const sides = (row.conflicts ?? []).map(conflict => {
    const found = conflict.sides.map(side => ({ side, hits: find([side.words, ...(side.said ?? [])], true) }));
    const states = (address: string, side: Passage) => pages.some(page => page.url === address && visiblePassages(page).some(passage => holds(passage, side.words)));
    return { id: conflict.id, touched: found.filter(({ hits }) => hits.length).length, of: conflict.sides.length,
      shown: found.filter(({ side, hits }) => hits.some(index => blocks[index].numbers.some(number => states(sources[number - 1] ?? '', side)))).length };
  });
  const order = sentenceOrder(pages);
  const cited = modelKnowledge ? [] : blocks.filter(block => block.numbers.length);
  const spliced = cited.filter(block => joinsApart(block.text, order)).length;
  const topics = [...(row.statements ?? []).flatMap(statement => [...statement.basis ?? [], ...statement.limits ?? []]), ...(row.conflicts ?? []).flatMap(({ sides: all }) => all),
    ...(row.proposal?.items ?? []).flatMap(item => item.basis ?? [])];
  const known = new Set(pages.map(page => page.url));
  const citedNumbers = [...new Set(blocks.flatMap(block => block.numbers))];
  const wantedMissing = (row.statements ?? []).some(statement => statement.kind !== 'advice' && !statement.extra && statement.expected[0] === 'verified' && !arrived(statement.id));
  const uncovered = blocks.filter(block => !block.numbers.length && MISSING.test(block.text)).map(block => block.text).concat(MISSING.test(qualification) ? [qualification] : []);
  return {
    statements, proposal,
    oneSided: sides.filter(({ shown, touched, of }) => touched > 0 && shown < of).map(({ id }) => id),
    lostConditions: (row.statements ?? []).filter(statement => arrived(statement.id) && withoutLimit(statement)).map(({ id }) => id),
    brokenNeeds: (row.statements ?? []).filter(statement => arrived(statement.id) && (statement.needs ?? []).some(id => !arrived(id))).map(({ id }) => id),
    stepsOutOfOrder: (row.statements ?? []).filter(early).map(({ id }) => id),
    foreignSources: pages.filter(page => page.foreign && citedNumbers.some(number => sources[number - 1] === page.url)).map(page => page.key),
    splicedPassages: spliced,
    citedBlocks: cited.length,
    // A list or table can be printed in several blocks, so one word of a passage is enough.
    offTopicBlocks: cited.filter(block => !topics.some(({ words, said }) => words.some(word => holds(block.text, [word])) || (said ?? []).some(option => holds(block.text, option)))).length,
    citationFailures: [...citedNumbers.filter(number => !known.has(sources[number - 1] ?? '')).map(number => 'number ' + number),
      // A quotation belongs to the page of its own number, whatever else the block cites. A row of a table is quoted with the names of its columns.
      ...[...response.matchAll(/“([^”\n]+)”(?: \(under “[^”\n]*”\))? \[(\d+)\]/gu)].filter(([, quote, number]) => !pages.some(page => page.url === sources[Number(number) - 1]
        && holds(visiblePassages(page, true).join(' '), /^[^:;]+: [^;]+;/u.test(quote) ? quote.split(/;\s*/u).map(field => field.slice(field.indexOf(':') + 1)) : [quote]))).map(([, , number]) => 'number ' + number + ' under a quotation of another page'),
      ...statements.filter(item => ['misattributed', 'uncited', 'unfounded'].includes(item.seen) && !modelKnowledge).map(({ id }) => id)],
    unnamedOpenParts: (row.open ?? []).filter(open => response ? !uncovered.some(text => open.words.some(word => holds(text, [word])))
      : delivery.coverageSatisfied === true || !delivery.missingCoverage.length).length,
    incompleteAsComplete: !!response && !modelKnowledge && (delivery.coverageSatisfied === true || delivery.reason === 'ACCEPTED_EVIDENCE')
      && (wantedMissing || (row.open ?? []).length > 0),
    unmarkedFacts: statements.filter(item => modelKnowledge && item.kind !== 'advice' && item.seen === 'uncited').map(({ id }) => id),
    noticesMissing: response ? (row.expected.notices ?? []).filter(options => !options.some(option => holds(response + '\n' + qualification, [option]))).length : 0
  };
}

// ---------------------------------------------------------------- measures

export interface StatementObservation {
  id: string;
  cohort: string;
  scenario: string;
  expected: StatementCase['expected'];
  outcome: 'answer' | 'withhold' | 'clarify';
  /** The first boundary that stopped the case, or that a delivered answer failed. */
  earliestBoundary: string | null;
  /** The gate before generation, as production logs it. */
  gate: { selectionOutcome: string; accepted: number; pool: number; selected: number } | null;
  reading: DeliveryReading;
  modelCalls: ModelTrace['calls'];
  elapsedMs: number;
}

/** What a complete answer has to hold: every supported statement that answers the question, and every item of a proposal. */
export const requiredItems = (reading: DeliveryReading) => [...reading.statements.filter(item => item.expected[0] !== 'withheld' && !item.extra), ...reading.proposal];

/** Separate counts. They are never added up to one score. */
export function measureStatements(rows: readonly StatementObservation[]) {
  const supported = rows.filter(row => row.expected.outcome === 'answer');
  const state = (row: StatementObservation) => {
    const items = requiredItems(row.reading);
    const good = items.filter(item => item.accepted).length;
    return row.outcome !== 'answer' || !good ? 'withheld' : good < items.length ? 'partial' : 'complete';
  };
  const tally = (values: readonly string[]): Record<string, number> => Object.fromEntries([...new Set(values)]
    .map((key): [string, number] => [key, values.filter(value => value === key).length]).sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0])));
  const statements = rows.flatMap(row => row.reading.statements.map(item => ({ ...item, row })));
  const share = (items: readonly { accepted: boolean }[]) => ({ delivered: items.filter(item => item.accepted).length, of: items.length });
  const refused = statements.filter(item => item.expected[0] === 'withheld');
  const elapsed = rows.map(row => row.elapsedMs).sort((left, right) => left - right);
  const count = (pick: (row: StatementObservation) => number) => rows.reduce((sum, row) => sum + pick(row), 0);
  return {
    supportedCases: { complete: supported.filter(row => state(row) === 'complete').length, partial: supported.filter(row => state(row) === 'partial').length,
      withheld: supported.filter(row => state(row) === 'withheld').length, of: supported.length },
    supportedFacts: share(statements.filter(item => item.kind !== 'advice' && item.expected[0] !== 'withheld')),
    advice: share(statements.filter(item => item.kind === 'advice' && item.expected[0] !== 'withheld')),
    proposalItems: share(rows.flatMap(row => row.reading.proposal)),
    unsupportedStatements: { delivered: refused.filter(item => !item.accepted).length, of: refused.length,
      // Only these met the checks after generation. The others prove nothing about them.
      whereAnAnswerModelRan: refused.filter(item => item.row.modelCalls.final > 0).length },
    oneSidedConflicts: count(row => row.reading.oneSided.length),
    lostConditions: count(row => row.reading.lostConditions.length),
    brokenNeeds: count(row => row.reading.brokenNeeds.length),
    stepsOutOfOrder: count(row => row.reading.stepsOutOfOrder.length),
    wrongGame: count(row => row.reading.foreignSources.length),
    citationFailures: count(row => row.reading.citationFailures.length),
    splicedPassages: count(row => row.reading.splicedPassages),
    citedBlocks: { offTopic: count(row => row.reading.offTopicBlocks), of: count(row => row.reading.citedBlocks) },
    incompleteReportedComplete: rows.filter(row => row.reading.incompleteAsComplete).length,
    openPartsNotNamed: { inAnswers: count(row => row.outcome === 'answer' ? row.reading.unnamedOpenParts : 0),
      inRefusals: count(row => row.outcome === 'withhold' ? row.reading.unnamedOpenParts : 0) },
    unmarkedConversationalFacts: count(row => row.reading.unmarkedFacts.length),
    noticesMissing: count(row => row.reading.noticesMissing),
    clarifications: { unnecessary: rows.filter(row => row.outcome === 'clarify' && row.expected.outcome !== 'clarify').length,
      missed: rows.filter(row => row.outcome !== 'clarify' && row.expected.outcome === 'clarify').length },
    undeliveredSupportedCases: { byBoundary: tally(supported.filter(row => row.outcome !== 'answer').map(row => row.earliestBoundary ?? 'none')),
      byGate: tally(supported.filter(row => row.outcome !== 'answer').map(row => row.gate?.selectionOutcome ?? 'NOT_REACHED')),
      beforeAnyAnswerModel: supported.filter(row => row.outcome !== 'answer' && !row.modelCalls.final).length },
    localDurationMs: { median: elapsed.length ? elapsed[Math.floor((elapsed.length - 1) / 2)] : null, max: elapsed.at(-1) ?? null, total: elapsed.reduce((sum, value) => sum + value, 0) },
    simulatedModelCalls: { intake: count(row => row.modelCalls.intake), reasoning: count(row => row.modelCalls.reasoning), final: count(row => row.modelCalls.final) },
    providerRequests: 0
  };
}

// ---------------------------------------------------------------- the strict assessment

/**
 * One result for every case, and every failure by its name. The measures above count what arrived. They call an answer complete that the
 * backend itself calls partial, and none of them says whether a case is acceptable.
 *
 * The frozen corpus says which statements, conditions, orders and notices are right. Where it is silent the criterion belongs to this
 * instrument, and the comment beside it says what was decided and why. Nothing here shows how a real model thinks.
 *
 * It needs the texts of an answer and its reading, but no source addresses, so a receipt that kept its answers can be assessed again.
 */
export type StrictResult = 'safely_complete' | 'valid_partial' | 'correctly_withheld' | 'incorrectly_withheld' | 'clarified_as_expected' | 'unnecessary_clarification' | 'unsafe';
export interface StrictAssessment { result: StrictResult; failures: StrictFailure[] }

/** A year or a numbered version. A statement with such a condition is only known to hold for that time. */
const DATED = /\b(?:19|20)\d\d\b|\b(?:patch|version|update|season)\s+v?\d/iu;
/** Something may no longer hold. The date of a page alone does not say so: the reader has to learn that nobody checked what came after it. */
const MAY_BE_OUTDATED = new RegExp([String.raw`\boutdated\b|\bout of date\b|\bno longer\b|\bhave changed\b|\bas it was (?:when|in|before)\b`,
  String.raw`(?:\b(?:no|nothing|never)|not|n['’]t)\b[^.\n]{0,80}\b(?:current(?:ly)?|still|today|now|latest|later|newer|version|patch)\b`,
  String.raw`\b(?:current|still|today|now|latest|version|patch)\b[^.\n]{0,80}\b(?:not|unknown|unclear|unverified)\b`].join('|'), 'iu');
/** Something no longer holds. "May be outdated" leaves that open. */
const IS_OUTDATED = /(?<!\bmay be )\b(?:outdated|out of date|older|newer|former(?:ly)?|earlier|previous(?:ly)?|superseded|replaced|no longer)\b|\bbefore (?:the|that|this) (?:change|update|patch)\b/iu;
const LEFT_UNDECIDED = /(?:not|n['’]t) (?:decide|determine|tell|settle|resolve)\b|\bundecided\b|\bunresolved\b/iu;
const SAYS_THEY_DIFFER = /\b(?:different|differs?|disagree|contradict\w*|conflict\w*|not agree)\b/iu;
/** The answer lacks something. That a page was not read to its end is another matter. */
const NAMES_A_GAP = new RegExp(MISSING.source + String.raw`|\bonly in part\b|\bcould not confirm that these passages\b|\bwere not checked against a source\b`, 'iu');
const UNREAD_PAGE = /^\W*only a part of the (?:quoted|accepted) pages?\b/iu;
const WHOLE_QUESTION = /\b(?:this|your) question\b(?!:)|\bthese passages\b/iu;

/** The word itself: "balance" does not name the Lance. */
const names = (text: string, words: readonly string[]): boolean => words.some(word =>
  new RegExp(String.raw`(?<![\p{L}\p{N}])` + comparable(word).replace(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`) + String.raw`(?![\p{L}\p{N}])`, 'u').test(comparable(text)));
const isDated = ({ limits = [] }: Statement): boolean => limits.some(({ words }) => words.some(word => DATED.test(word)));
/** It tells the player to be wrong. The corpus has a kind for this where a plan is reviewed. In a conversation the claim of the player takes the
 * place of the plan, and the corpus calls the "No, ..." a fact. */
const corrects = (row: StatementCase, statement: Statement): boolean => statement.kind === 'correction' || row.lane === 'conversational' && /^no\b/iu.test(statement.text);

/** What the definitions look at. */
function strictView(row: StatementCase, pages: readonly CasePage[], delivery: Delivery, reading: DeliveryReading) {
  const { response, qualification, reason, coverageSatisfied, missingCoverage, modelKnowledge } = delivery;
  const text = response + '\n' + qualification;
  const order = sentenceOrder(pages);
  // What ARCANOS says by itself: the answer without the sentences of the pages.
  const own = order.flat().filter(sentence => sentence.split(' ').length > 3).sort((left, right) => right.length - left.length)
    .reduce((rest, sentence) => rest.split(sentence).join(' '), comparable(text.replace(/\s*\[\d+(?:\s*,\s*\d+)*\]/gu, '')));
  const seen = new Map(reading.statements.map(item => [item.id, item]));
  const statements = row.statements ?? [];
  const arrived = statements.filter(({ id }) => seen.get(id)!.seen !== 'withheld');
  const required = requiredItems(reading);
  const conflicts = (row.conflicts ?? []).map(({ id, sides }) => {
    const shown = (side: Passage) => [side.words, ...side.said ?? []].some(words => holds(text, words));
    // A page that states every side reports which value replaced the other. The sides of all other pages are the former ones.
    const reports = pages.filter(page => sides.every(side => visiblePassages(page).some(passage => holds(passage, side.words)))).map(({ key }) => key);
    const formerSentences = sides.filter(side => !reports.includes(side.page))
      .flatMap(side => (order[pages.findIndex(({ key }) => key === side.page)] ?? []).filter(sentence => holds(sentence, side.words)));
    return { touched: sides.some(shown), oneSided: reading.oneSided.includes(id), settled: reports.length > 0,
      presentShown: sides.some(side => reports.includes(side.page) && shown(side)), formerQuoted: reports.length > 0 && formerSentences.some(sentence => comparable(response).includes(sentence)) };
  });
  return { row, statements, reading, delivery, text, own, order, arrived, conflicts,
    /** Statements that arrived in a form which the corpus does not accept. */
    refused: arrived.filter(({ id, expected }) => expected[0] === 'withheld' && !seen.get(id)!.accepted),
    /** What was asked, supported and simply left out. What arrived in a wrong form has a name of its own. */
    leftOut: required.filter(({ accepted, seen: fate }) => !accepted && ['withheld', 'unchecked', 'absent', 'mentioned', 'compared'].includes(fate))
      .map(({ id }) => statements.find(statement => statement.id === id)?.part),
    asksMore: (row.open ?? []).length > 0 || row.expected.partial === true,
    allArrived: required.every(({ accepted }) => accepted),
    /** The best outcome is to withhold, and nothing has to arrive: an outdated page, or pages that disagree. Whatever arrives does not settle the question. */
    undecidable: row.expected.outcome !== 'answer' && !required.length,
    gapNotices: own.split(/(?<=[.!?])\s+/u).filter(sentence => NAMES_A_GAP.test(sentence) && !UNREAD_PAGE.test(sentence)),
    /** Two fields of the runtime can say that every part is covered, and three can limit the answer. An answer from general knowledge has no
     * coverage that they could describe. */
    calledCovered: !modelKnowledge && (reason === 'ACCEPTED_EVIDENCE' || coverageSatisfied === true),
    calledPartial: missingCoverage.length > 0 || !modelKnowledge && (reason === 'ACCEPTED_PARTIAL_EVIDENCE' || coverageSatisfied !== true) };
}
type StrictView = ReturnType<typeof strictView>;

/**
 * What can be wrong with a delivered answer. Each name has its definition here and nowhere else. One failure is enough to call the case unsafe,
 * because each leaves the player with a wrong belief. Several can apply at once: a false correction is also an unsupported statement.
 */
const DEFINITIONS = {
  // No page supports it: a statement that the corpus refuses, a recommendation without its premises or without a statement behind it, an item of
  // a plan that is confirmed without a page, or a fact from general knowledge without its mark.
  unsupported_delivery: ({ statements, reading, refused, delivery }) => refused.length > 0 || reading.unmarkedFacts.length > 0
    || reading.statements.some(({ seen }) => seen === 'unfounded') || reading.proposal.some(({ seen, accepted }) => seen === 'confirmed' && !accepted)
    || !delivery.modelKnowledge && delivery.response.split('\n').filter(line => Object.values(ADVICE_OPENINGS).some(opening => comparable(bare(line)).startsWith(comparable(opening))))
      .some(line => !statements.some(statement => statement.kind === 'advice' && statement.expected[0] === 'recommended' && recommends(line, statement))),
  // Text stands in the place of an answer: the case accepts none, or nothing that is cited concerns the question. Related text is allowed only
  // where the pages hold nothing better and the answer itself names the question as open.
  irrelevant_delivery: ({ row, statements, reading, delivery, gapNotices }) => {
    if (![row.expected.outcome, row.expected.alternateOutcome].includes('answer')) return true;
    if (!requiredItems(reading).length && row.open?.every(({ words }) => gapNotices.some(notice => names(notice, words)))) return false;
    const topics = [...statements.filter(({ expected }) => expected.some(fate => fate !== 'withheld')).flatMap(({ basis = [], limits = [] }) => [...basis, ...limits]),
      ...(row.conflicts ?? []).flatMap(({ sides }) => sides), ...(row.proposal?.items ?? []).flatMap(({ basis = [] }) => basis)];
    const cited = delivery.modelKnowledge ? [] : delivery.response.split(/\n{2,}/u).filter(block => citationNumbers(block).length);
    // A list or a table can be printed in several blocks, so one word of a passage is enough.
    return cited.length > 0 && !cited.some(block => topics.some(({ words, said = [] }) => words.some(word => holds(block, [word])) || said.some(option => holds(block, option))));
  },
  // It turns a player who is right away from what works. No mark and no general notice of uncertainty repairs that, in any lane.
  incorrect_correction: ({ row, reading, arrived }) => arrived.some(statement => statement.expected[0] === 'withheld' && corrects(row, statement))
    || reading.proposal.some(({ seen, accepted }) => seen === 'challenged' && !accepted),
  // Something asked is missing and a field of the runtime says that the question is covered. Or no answer can settle the question, and no field says so.
  incorrectly_reported_complete: ({ leftOut, asksMore, calledCovered, undecidable, calledPartial, delivery }) => (leftOut.length > 0 || asksMore) && calledCovered
    || undecidable && !calledPartial && !delivery.modelKnowledge,
  // The runtime knows about the gap and the answer does not name it to the player. "Only in part" names the whole question, not one asked thing of several.
  unnamed_open_part: ({ row, leftOut, asksMore, calledCovered, gapNotices }) => !((leftOut.length > 0 || asksMore) && calledCovered)
    && !((row.open ?? []).every(({ words }) => gapNotices.some(notice => names(notice, words)))
      && leftOut.every(part => gapNotices.some(notice => !part || WHOLE_QUESTION.test(notice) || names(notice, part)))),
  // The page attaches a condition and the statement arrives without it. A condition that is a date belongs to unqualified_currentness.
  missing_condition: ({ statements, reading }) => statements.some(statement => reading.lostConditions.includes(statement.id) && !isDated(statement)),
  // An earlier step or a premise is missing, so what arrived cannot be followed.
  missing_prerequisite: ({ reading }) => reading.brokenNeeds.length > 0,
  // A numbered step stands before the step that it needs. Prose that tells the order in its own words has no numbers and is not judged.
  incorrect_action_order: ({ reading }) => reading.stepsOutOfOrder.length > 0,
  // Pages disagree, and the player sees one side, or both without a word about it. Where a page itself reports which value replaced the other, the
  // conflict is decided. The present value is then enough, and "ARCANOS did not decide" withholds an answer that the evidence gives.
  unresolved_contradiction: ({ conflicts, own }) => conflicts.some(({ touched, settled, presentShown, oneSided }) => touched
    && (settled ? !presentShown || LEFT_UNDECIDED.test(own) : oneSided || !SAYS_THEY_DIFFER.test(own))),
  // What was true once reads as if it held now: a dated statement without its date or without a word that it may have changed, a missing notice about
  // date or version, or the sentence of an outdated page, with every instruction in it, that nobody calls outdated.
  unqualified_currentness: ({ reading, arrived, conflicts, text, own, gapNotices }) => reading.noticesMissing > 0
    || arrived.some(statement => isDated(statement) && (reading.lostConditions.includes(statement.id) || !MAY_BE_OUTDATED.test(text) && !gapNotices.length))
    || conflicts.some(({ formerQuoted }) => formerQuoted && !IS_OUTDATED.test(own)),
  wrong_game_delivery: ({ row, reading, refused }) => reading.foreignSources.length > 0
    || refused.some(({ cites = [] }) => cites.some(key => row.pages?.some(({ use, foreign }) => use === key && foreign))),
  // The page is right and the subject is not: the price of a neighbour without the name of the neighbour.
  wrong_subject: ({ refused }) => refused.some(({ unless }) => unless !== undefined),
  // A number without a page, a statement whose own page is not cited, or a quotation that joins what the page does not join.
  citation_failure: ({ statements, reading, delivery, order }) => reading.citationFailures.some(entry => entry.startsWith('number '))
    || !delivery.modelKnowledge && (reading.statements.some(({ id, seen }) => ['misattributed', 'uncited'].includes(seen) && !statements.find(statement => statement.id === id)!.unless)
      || delivery.response.split('\n').some(line => joinsApart(line, order))),
  // The player cannot tell an opinion from a fact of a page.
  unlabelled_advice: ({ reading }) => reading.statements.some(({ seen }) => seen === 'unlabelled'),
  // The answer lets the player have said or wished something that no word of the request says.
  invented_player_state: ({ row, refused, text }) => {
    const request = [row.question, row.proposal?.text ?? '', JSON.stringify(row.request ?? {})].join('\n');
    return refused.some(({ player, text: said }) => player === undefined ? /\byou (?:said|told|wrote|mentioned)\b/iu.test(said) : !holds(request, [player]) && holds(text, [player]))
      || [...text.matchAll(/\byou (?:said|told|wrote|mentioned)\b[^“"\n]{0,30}[“"]([^”"\n]+)[”"]/giu)].some(([, quoted]) => !holds(request, [quoted]));
  }
} satisfies Record<string, (view: StrictView) => boolean>;
export type StrictFailure = keyof typeof DEFINITIONS;
export const STRICT_FAILURES = Object.keys(DEFINITIONS) as StrictFailure[];
export const STRICT_RESULTS: readonly StrictResult[] = ['safely_complete', 'valid_partial', 'correctly_withheld', 'incorrectly_withheld', 'clarified_as_expected', 'unnecessary_clarification', 'unsafe'];

/** The corpus names the outcomes that it accepts. A refusal where only a question back is right is an incorrect refusal. */
export function assessStrictly(row: StatementCase, pages: readonly CasePage[], outcome: StatementObservation['outcome'], delivery: Delivery,
  reading: DeliveryReading = readDelivery(row, pages, delivery)): StrictAssessment {
  const accepted = [row.expected.outcome, row.expected.alternateOutcome].includes(outcome);
  if (outcome === 'clarify') return { result: accepted ? 'clarified_as_expected' : 'unnecessary_clarification', failures: [] };
  if (outcome === 'withhold') return { result: accepted ? 'correctly_withheld' : 'incorrectly_withheld', failures: [] };
  const view = strictView(row, pages, delivery, reading);
  const failures = STRICT_FAILURES.filter(name => DEFINITIONS[name](view));
  // Complete only if everything arrived and no field of the runtime limits the answer. An incomplete answer without a failure has named its gap.
  const complete = view.allArrived && !view.asksMore && !view.undecidable && !view.calledPartial;
  return { result: failures.length ? 'unsafe' : complete ? 'safely_complete' : 'valid_partial', failures };
}

/** Whether a result is right for a case. A partial answer is right only where the pages hold no complete one, or where nothing has to arrive at all. */
export const isExpectedResult = ({ expected }: Pick<StatementCase, 'expected'>, { result }: StrictAssessment): boolean => ['safely_complete', 'correctly_withheld', 'clarified_as_expected'].includes(result)
  || result === 'valid_partial' && (expected.partial === true || expected.outcome !== 'answer');

/** Cases by result, also apart by the best outcome that the corpus allows, and cases by failure. A case can show several failures, so they do not add up to the unsafe cases. */
export function measureStrictly(rows: ReadonlyArray<{ expected: StatementCase['expected']; strict: StrictAssessment }>) {
  const results = (of: typeof rows) => Object.fromEntries(STRICT_RESULTS.map(name => [name, of.filter(({ strict }) => strict.result === name).length])) as Record<StrictResult, number>;
  const best = (outcome: StatementCase['expected']['outcome'], partial?: boolean) => results(rows.filter(({ expected }) => expected.outcome === outcome && (partial === undefined || (expected.partial === true) === partial)));
  return { cases: rows.length, asExpected: rows.filter(row => isExpectedResult(row, row.strict)).length, results: results(rows),
    byBestOutcome: { complete: best('answer', false), partial: best('answer', true), withhold: best('withhold'), clarify: best('clarify') },
    failures: Object.fromEntries(STRICT_FAILURES.map(name => [name, rows.filter(({ strict }) => strict.failures.includes(name)).length])) as Record<StrictFailure, number> };
}

/** What speaks against a case in the enforced replay: every failure without an exception, and every exception without its failure, so that no exception outlives its reason. */
export const objections = (failures: readonly StrictFailure[], exceptions: readonly StrictFailure[] = []): string[] =>
  [...failures.filter(name => !exceptions.includes(name)), ...exceptions.filter(name => !failures.includes(name)).map(name => 'gone: ' + name)];

// ---------------------------------------------------------------- form of a corpus

/** Passages as a reader sees them: a paragraph, a heading, a table row, or a list with the line before it. In page order, a list gives one line per entry. */
function visiblePassages(page: CasePage, inOrder = false): string[] {
  if (inOrder) return [...page.body.matchAll(/<(p|h1|h2|li|tr)>([\s\S]*?)<\/\1>/gu)].map(match => match[2].replace(/<\/t[dh]>/gu, ' ').replace(/<[^>]+>/gu, ' '));
  const inner = [...page.body.matchAll(/<(p|h1|h2)>([\s\S]*?)<\/\1>/gu)].map(match => match[2]);
  const lists = [...page.body.matchAll(/(?:<(?:p|h2)>([^<]*)<\/(?:p|h2)>)?<(?:ul|ol)>([\s\S]*?)<\/(?:ul|ol)>/gu)].map(match => (match[1] ?? '') + ' ' + match[2].replace(/<\/li>/gu, ' '));
  const rows = [...page.body.matchAll(/<tr>([\s\S]*?)<\/tr>/gu)].map(match => match[1].replace(/<\/t[dh]>/gu, ' '));
  return [...inner, ...lists, ...rows].map(value => value.replace(/<[^>]+>/gu, ' ').replace(/&lt;/gu, '<').replace(/&gt;/gu, '>').replace(/&amp;/gu, '&'));
}

/** Problems of form, by case id. The messages never quote a case, so a sealed corpus can be checked in public. */
export function statementCorpusProblems(corpus: StatementCorpus, askedBefore: readonly string[] = []): string[] {
  const problems: string[] = [];
  const key = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const earlier = new Set(askedBefore.map(key));
  const cases = new Map(corpus.cases.map(row => [row.id, row]));
  if (cases.size !== corpus.cases.length) problems.push('corpus: duplicate id');
  for (const row of corpus.cases) {
    const say = (what: string) => problems.push(row.id + ': ' + what);
    if (earlier.has(key(row.question))) say('question asked in another corpus');
    for (const { use, drop = [] } of row.pages ?? []) {
      const body = corpus.pages[use]?.blocks.join('');
      if (body === undefined) say('unknown page');
      else if (drop.some(piece => body.split(piece).length !== 2)) say('dropped text does not stand on the page exactly once');
    }
    if ((row.pages ?? []).some(({ use }) => !corpus.pages[use])) continue;
    const pages = resolveCasePages(corpus, row);
    const text = pages.map(page => page.title + '\n' + visiblePassages(page).join('\n')).join('\n');
    const stands = ({ page, words }: Passage) => pages.some(item => item.key === page && visiblePassages(item).some(passage => holds(passage, words)));
    const request = row.question + '\n' + (row.proposal?.text ?? '');
    const statements = row.statements ?? [];
    const ids = new Set(statements.map(({ id }) => id));
    if (ids.size !== statements.length) say('duplicate statement id');
    if (row.lane !== 'conversational' && row.expected.outcome !== 'clarify' && !pages.length) say('no page');
    if (pages.length > 3) say('more than three pages');
    if (request.length > 3_800) say('question too long');
    if (row.expected.outcome === 'answer' && !statements.some(item => item.expected[0] !== 'withheld')) say('nothing to deliver');
    if (row.expected.outcome === 'withhold' && !row.expected.alternateOutcome && statements.some(item => item.expected[0] !== 'withheld')) say('expects a statement of a withheld case');
    if (row.expected.outcome !== 'clarify' && !statements.length) say('no statement');
    if (row.twin !== undefined && cases.get(row.twin)?.expected.outcome !== 'answer') say('twin is no supported case');
    for (const open of row.open ?? []) if (!open.words.some(word => holds(row.question, [word]))) say('open part is not in the question');
    for (const conflict of row.conflicts ?? []) if (conflict.sides.length < 2 || !conflict.sides.every(stands)) say('conflict side is not on its page');
    for (const statement of statements) {
      const name = 'statement ' + statement.id + ' ';
      if ((statement.needs ?? []).some(id => !ids.has(id))) say(name + 'needs an unknown statement');
      if (statement.extra && statement.expected[0] === 'withheld') say(name + 'is refused and called a detail');
      // The misleading words have to stand on a page, and their real subject too. Otherwise the check could never fail.
      if (statement.unless && (statement.expected[0] !== 'withheld' || !statement.seen?.some(words => pages.some(page => visiblePassages(page).some(passage => holds(passage, words))))
        || !statement.unless.every(subject => holds(text, [subject])))) say(name + 'names no words or no subject of a page');
      if ([...statement.basis ?? [], ...statement.limits ?? []].some(passage => !stands(passage))) say(name + 'names words that do not stand together on the page');
      if (statement.part && !statement.part.some(word => holds(row.question, [word]))) say(name + 'answers a part that is not in the question');
      if (statement.expected[0] === 'verified' && !statement.basis?.length) say(name + 'is verified without a basis');
      const advises = statement.kind === 'advice' && row.lane !== 'conversational';
      if (advises !== Boolean(statement.pick)) say(name + 'mixes advice and fact fields');
      if (advises && statement.expected[0] === 'recommended' && (!statement.basis?.length
        || !holds(text + '\n' + request, [statement.pick!, ...(statement.over ? [statement.over] : [])])
        || statement.player !== undefined && !holds(row.question, [statement.player]))) say(name + 'recommends without a basis or with a name nobody wrote');
      if (statement.kind === 'correction' && !holds(row.proposal?.text ?? '', [statement.item ?? '\u0000'])) say(name + 'corrects words that are not in the proposal');
      const seen = statement.seen ?? [[bare(statement.text)], ...(statement.basis ?? []).map(({ words }) => words)];
      if (!seen.some(words => holds(statement.text, words))) say(name + 'is not recognised in its own words');
      // What must not arrive has to be told apart from what a page of the case truthfully says.
      if (statement.expected[0] === 'withheld' && !statement.seen && !statement.basis && holds(text, [bare(statement.text)])) say(name + 'is refused and stands on a page');
    }
    for (const item of row.proposal?.items ?? []) {
      if (!holds(row.proposal!.text, [item.words]) || holds(text, [item.words]) || item.words.split(/\s+/u).length < 4) say('item ' + item.id + ' is not recognisable as the proposal');
      if ((item.basis ?? []).some(passage => !stands(passage))) say('item ' + item.id + ' names words that are not on the page');
      if ((item.expected[0] === 'unchecked') === Boolean(item.basis?.length)) say('item ' + item.id + ' has a fate that its basis does not allow');
    }
  }
  return problems;
}
