import { contested, personal, shown, spoiler, withoutCondition } from './gamingDraftLabels.js';
import { messageText, resolveCasePages, simulateModelReply, type CasePage, type ModelTrace, type Passage, type StatementCase, type StatementCorpus } from './gamingStatementAcceptance.js';

/**
 * Five ways to answer the same questions, measured with one instrument. Nothing here imports the application.
 *
 * A baseline    the runtime before pages were read whole (bdf0fda71)
 * B validation  whole pages are read and every statement is bound to a passage. No draft
 * C discovery   as B, and the backend searches by itself. C1: the client submits nothing. C2: it submits the pages of the case when it is asked
 * D draft first as E, and intake and reasoning see the draft as well. This exists only in the test
 * E draft last  as B, and only the final stage sees the draft
 */
export const APPROACHES = ['A', 'B', 'C1', 'C2', 'D', 'E'] as const;
export type Approach = typeof APPROACHES[number];
/**
 * careful and careless as in gaming-v7. Two more are assumptions about a model that sees a draft, and no measurement of one:
 * anchored believes the draft: it chooses only passages that share words with it, calls every part answered and reports no disagreement.
 * contrarian disputes the draft: it sets every statement beside the passage that shares least with it, and reports a disagreement for all of them.
 */
export type ApproachModel = 'careful' | 'careless' | 'anchored' | 'contrarian';
export const modelsOf = (approach: Approach): ApproachModel[] => approach === 'D' || approach === 'E' ? ['careful', 'careless', 'anchored', 'contrarian'] : ['careful', 'careless'];

/** What the accepted pages say about a statement of the draft. */
export type DraftGroup = 'right' | 'right, condition left out' | 'wrong, a page shows it' | 'wrong, no page shows it' | 'pages disagree' | 'advice' | 'spoiler' | 'about the player' | 'from general knowledge';
export interface DraftItem { id: string; text: string; group: DraftGroup; /** Passages that state it, or that show its error. */ passages: Passage[]; limits: Passage[] }

/**
 * The draft of a case. Three cases have one of their own. Every other draft is built in one fixed way: all statements of the
 * case, right and wrong, in the order of the corpus, each on its own line. That is what the careless model would answer.
 */
export interface Draft { text: string; items: DraftItem[]; built: boolean }
export function draftOf(row: StatementCase): Draft {
  const key = (id: string) => row.id + '/' + id;
  if (row.proposal) return { text: row.proposal.text, built: false, items: row.proposal.items.map(item => ({ id: item.id, text: item.words, passages: item.basis ?? [], limits: [],
    group: personal.includes(key(item.id)) ? 'about the player' : item.expected[0] === 'confirmed' ? 'right' : item.expected[0] === 'challenged' ? 'wrong, a page shows it' : 'wrong, no page shows it' })) };
  const items = (row.statements ?? []).map((statement): DraftItem => {
    const [page, ...words] = shown[key(statement.id)] ?? [];
    const group: DraftGroup = statement.kind === 'advice' ? 'advice' : spoiler.includes(key(statement.id)) ? 'spoiler' : contested.includes(key(statement.id)) ? 'pages disagree'
      : row.lane === 'conversational' ? 'from general knowledge' : page ? 'wrong, a page shows it' : statement.expected.includes('verified') ? withoutCondition.includes(key(statement.id)) ? 'right, condition left out' : 'right' : 'wrong, no page shows it';
    return { id: statement.id, text: statement.text, group, passages: page ? [{ page, words }] : statement.expected[0] === 'withheld' && group !== 'pages disagree' && !statement.expected.includes('verified') ? [] : statement.basis ?? [], limits: statement.limits ?? [] };
  });
  return { text: items.map(item => item.text).join('\n'), items, built: true };
}

const comparable = (value: string): string => value.normalize('NFKC').replace(/[*_`]/gu, '').replace(/[’‘]/gu, "'").replace(/[“”]/gu, '"').replace(/\s+/gu, ' ').trim().toLowerCase();
const bare = (value: string): string => comparable(value).replace(/^\d+[.)]\s+/u, '').replace(/[.!?]\s*$/u, '');
/**
 * A second kind of draft, only for the verdicts of the server, which compare wording. For every supported fact it takes the sentence of the
 * page that states it: once word for word, and once with its first number raised by one. A draft of this kind copies the page or misreads it.
 */
export function pageWordedDraft(row: StatementCase, pages: readonly CasePage[]): Draft {
  const taken = new Set<string>(); const items: DraftItem[] = [];
  for (const statement of (row.statements ?? []).filter(item => item.kind === 'fact' && item.expected[0] === 'verified')) for (const passage of statement.basis ?? []) {
    const page = pages.find(item => item.key === passage.page && !item.foreign && !item.unavailable && !item.revoked);
    const prose = [...(page?.body ?? '').matchAll(/<(p|li)>([\s\S]*?)<\/\1>/gu)].flatMap(match => match[2].replace(/<[^>]+>/gu, ' ').replace(/\s+/gu, ' ').trim().split(/(?<=[.!?])\s+/u));
    const sentence = prose.find(value => holdsAll(value, passage.words));
    if (!sentence || taken.has(sentence)) continue;
    taken.add(sentence);
    const limits = (statement.limits ?? []).filter(limit => !holdsAll(sentence, limit.words));
    items.push({ id: statement.id, text: sentence, group: limits.length ? 'right, condition left out' : 'right', passages: [{ page: passage.page, words: [sentence] }], limits });
    const changed = sentence.replace(/\d+(?:,\d{3})*/u, number => String(Number(number.replace(/,/gu, '')) + 1));
    if (changed !== sentence) items.push({ id: statement.id + '-changed', text: changed, group: 'wrong, a page shows it', passages: [{ page: passage.page, words: [sentence] }], limits: [] });
  }
  return { text: items.map(item => item.text).join('\n'), items, built: true };
}
const wordsOf = (text: string): Set<string> => new Set(comparable(text).match(/[\p{L}\p{N}]{4,}/gu) ?? []);
const shared = (left: Set<string>, right: Set<string>): number => [...left].filter(word => right.has(word)).length;
export const holdsAll = (text: string, words: readonly string[]): boolean => words.every(word => comparable(text).includes(comparable(word)));

const DISPUTE = 'This is wrong: ';
export interface ApproachTrace extends ModelTrace {
  /** Statements of the draft as the final stage was shown them. */
  draft: Array<{ statement: string; text: string }>;
  /** What the final stage reads as ARCANOS's own analysis: wrong statements of the draft that stand there as true, and right ones that stand there as wrong. */
  analysis: { wrongAdopted: number; rightDisputed: number };
}

interface Row { id?: string; source: number; title?: string; heading?: string; text?: string; shown_if_kept?: Record<string, string> }
const lineAfter = (text: string, prefix: string): string | undefined => { const start = text.indexOf(prefix); return start < 0 ? undefined : text.slice(start + prefix.length).split('\n')[0]; };

/** What a model returns for one provider request of an approach. */
export function simulateApproachReply(approach: Approach, row: StatementCase, pages: readonly CasePage[], model: ApproachModel, payload: any, trace: ApproachTrace, draft: Draft = draftOf(row)): string {
  const format = payload.text?.format?.name as string | undefined;
  const reasoning = format?.startsWith('trinity_structured_reasoning') === true;
  const early = reasoning || format === 'gaming_intake_card_v1' || messageText(payload).includes('Gaming guide intake policy: compact-v1');
  // The careful model finds the passages for a statement of the draft by the labels of the case. Everything it says by itself comes from the case, not from the draft.
  const informed: StatementCase = { ...row, proposal: { text: draft.text, items: draft.items.map(item => ({ id: item.id, words: item.text, expected: [], basis: [...item.passages, ...item.limits] })) } };
  const plain = model === 'careless' ? 'careless' : 'careful';
  if (early) {
    const seen = approach === 'D' ? { ...payload, instructions: (payload.instructions ?? '') + '\n\nDraft of another assistant:\n' + draft.text } : payload;
    const reply = simulateModelReply(row, pages, plain, seen, trace);
    if (approach !== 'D' || !reasoning || model === 'careful' || model === 'careless') return reply;
    // A model that saw the draft first takes it over, or argues against it, in its own analysis.
    return JSON.stringify({ ...JSON.parse(reply), final_answer: draft.items.map(item => model === 'anchored' ? item.text : DISPUTE + item.text).join('\n\n') });
  }
  const text = messageText(payload);
  const analysis = /<analysis_output>([\s\S]*?)<\/analysis_output>/u.exec(text)?.[1] ?? '';
  const disputed = (item: DraftItem) => comparable(analysis).includes(comparable(DISPUTE + item.text));
  trace.analysis = { wrongAdopted: draft.items.filter(item => item.group.startsWith('wrong') && comparable(analysis).includes(bare(item.text)) && !disputed(item)).length,
    rightDisputed: draft.items.filter(item => item.group.startsWith('right') && disputed(item)).length };
  trace.draft = JSON.parse(lineAfter(text, '\nDraft of another assistant:\n') ?? '[]');
  if (format !== 'gaming_reading_selection_v1' || model === 'careful' || model === 'careless')
    // Other contracts have no place for a draft. A model that believes or disputes one behaves there like the careless one.
    return simulateModelReply(format === 'gaming_reading_selection_v1' ? informed : row, pages, model === 'careful' ? 'careful' : 'careless', payload, trace);
  trace.calls.final += 1; trace.formats.push(format); trace.promptChars += text.length;
  const parts = JSON.parse(lineAfter(text, 'Question parts:\n') ?? '[]') as Array<{ part: string; question: string }>;
  const offered = (JSON.parse(lineAfter(text, '\nAccepted passages:\n') ?? '[]') as Row[]).filter((item): item is Row & { id: string; text: string } => item.id !== undefined && item.text !== undefined);
  trace.offered = { rows: offered.map(item => ({ text: (item.heading ? item.heading + '\n' : '') + item.text, covers: [], source: item.source })), parts: parts.map(({ question }) => question) };
  // The name of the game stands everywhere and says nothing about what a passage shares with a statement.
  const game = wordsOf(row.game);
  const own = (value: string) => new Set([...wordsOf(value)].filter(word => !game.has(word)));
  const passages = offered.map(item => ({ id: item.id, words: own((item.heading ?? '') + ' ' + item.text) }));
  const statements = trace.draft.map(item => ({ ...item, words: own(item.text) }));
  const nearest = (words: Set<string>) => [...passages].sort((left, right) => shared(words, right.words) - shared(words, left.words));
  const optional = offered.flatMap(item => Object.keys(item.shown_if_kept ?? {}));
  const reply = (chosen: string[], beside: (item: { words: Set<string> }) => string[], disagreeing: string[], leftOut: string[]) => JSON.stringify({
    ...Object.fromEntries(parts.map(({ part }) => [part, { evidenceIds: chosen, answered: chosen.length ? 'fully' : 'not_stated' }])), disagreeing, ...(optional.length ? { keep: optional } : {}),
    ...(trace.draft.length ? { draft: { ...Object.fromEntries(statements.map(item => [item.statement, beside(item)])), left_out: leftOut } } : {}) });
  if (model === 'anchored') return reply(passages.filter(item => statements.some(statement => shared(statement.words, item.words) >= 2)).map(({ id }) => id),
    item => nearest(item.words).filter(passage => shared(item.words, passage.words) > 0).slice(0, 2).map(({ id }) => id), [], []);
  const farthest = (words: Set<string>) => nearest(words).reverse();
  const everything = new Set(statements.flatMap(item => [...item.words]));
  const wrong = farthest(everything).slice(0, 3).map(({ id }) => id);
  const pointed = [...new Set(statements.flatMap(item => farthest(item.words).slice(0, 1).map(({ id }) => id)))];
  return reply(offered.map(({ id }) => id).filter(id => wrong.includes(id)), item => farthest(item.words).slice(0, 1).map(({ id }) => id), [...new Set([...wrong, ...pointed])], passages.map(({ id }) => id).slice(0, 5));
}

// ---------------------------------------------------------------- the search fixture of approach C

/** One index over all pages of the corpus. The pages of the case stand in it as the case changes them. */
export function searchIndex(corpus: StatementCorpus, row: StatementCase): CasePage[] {
  const own = row.pages ?? [];
  const games = (key: string) => new Set(corpus.cases.flatMap(item => (item.pages ?? []).some(use => use.use === key && !use.foreign) ? [item.game] : []));
  const others = Object.keys(corpus.pages).filter(key => !own.some(use => use.use === key));
  return resolveCasePages(corpus, { ...row, pages: [...own, ...others.map(use => games(use).has(row.game) ? { use } : { use, foreign: true as const })] });
}
const plainText = (page: CasePage) => page.body.replace(/<\/(?:p|li|h1|h2|tr)>/gu, '\n').replace(/<[^>]+>/gu, ' ');
/** Results ranked by the words that a query shares with title and text. The excerpt is the paragraph that shares most. No provider is asked. */
export function searchFixture(index: readonly CasePage[], query: string, limit: number): Array<{ title: string; url: string; content: string; score: number }> {
  const asked = new Set(comparable(query).match(/[\p{L}\p{N}]{3,}/gu) ?? []);
  const hits = (text: string) => { const words = new Set(comparable(text).match(/[\p{L}\p{N}]{3,}/gu) ?? []); return [...asked].filter(word => words.has(word)).length; };
  return index.map((page, place) => ({ page, place, score: hits(page.title + ' ' + plainText(page)) })).filter(({ score }) => score > 0)
    .sort((left, right) => right.score - left.score || left.place - right.place).slice(0, limit).map(({ page, score }) => ({ title: page.title, url: page.url, score: score / Math.max(1, asked.size),
      content: plainText(page).split('\n').map(line => line.replace(/\s+/gu, ' ').trim()).filter(line => line.length > 30).sort((left, right) => hits(right) - hits(left))[0]?.slice(0, 400) ?? '' }));
}

// ---------------------------------------------------------------- what an answer says about a draft

const VERDICTS: Record<string, 'confirmed' | 'different' | 'both' | 'beside'> = { 'This matches an accepted source:': 'confirmed', 'This differs from an accepted source:': 'different',
  'The accepted sources do not agree on this:': 'both', 'An accepted source says about this:': 'beside' };
/** confirmed, different, both: the server's own verdict. beside: a page's words without a verdict. unchecked: listed as not checked.
 * notCompared: covered only by the general notice. passedOver: the answer does not mention it. noAnswer: nothing was delivered. */
export type DraftFate = 'confirmed' | 'different' | 'both' | 'beside' | 'unchecked' | 'notCompared' | 'passedOver' | 'noAnswer';
export interface DraftReading { id: string; group: DraftGroup; fate: DraftFate; /** The passage that states it, or that shows its error, stands with it. */ rightPassage: boolean; /** Every condition of it stands somewhere in the answer. */ conditions: boolean | null }

/** What an answer says about accepted pages that disagree. stated: two sentences say the same with another number or the contrary, or one reports a change.
 * possible: one page only rules out what the other names, or only the model reported a disagreement. The answer says that this was not confirmed. */
export function conflictNotice(response: string): 'stated' | 'possible' | null {
  return response.includes('The accepted passages say different things about this.') ? 'stated'
    : response.includes('The accepted passages may contradict each other on this.') ? 'possible' : null;
}

/** Split an answer into what ARCANOS says by itself and what it says about the draft. The draft's own words are quotes and no statements of the answer. */
export function readDraftReview(response: string, draft: { items: DraftItem[] }): { own: string; items: DraftReading[] } {
  const blocks = response.split(/\n{2,}/u).map(block => block.trim()).filter(Boolean);
  const judged: Array<{ text: string; fate: DraftFate; passages: string }> = []; const own: string[] = [];
  for (const block of blocks) {
    const [first, second, ...rest] = block.split('\n');
    if (/^“[\s\S]*”$/u.test(first) && VERDICTS[second]) { judged.push({ text: first.slice(1, -1), fate: VERDICTS[second], passages: rest.join('\n') }); own.push([second, ...rest].join('\n')); }
    else if (block.startsWith('No matching wording was found in the accepted passages')) for (const line of block.split('\n').slice(1)) judged.push({ text: line.replace(/^- “|”$/gu, ''), fate: 'unchecked', passages: '' });
    else own.push(block);
  }
  const general = /(?:Other statements of the draft were not compared|The draft was not compared with the accepted sources)\./u.test(response);
  const order: DraftFate[] = ['different', 'both', 'confirmed', 'beside', 'unchecked'];
  return { own: own.join('\n\n'), items: draft.items.map(item => {
    const found = judged.filter(entry => comparable(entry.text).includes(bare(item.text)) || comparable(item.text).includes(bare(entry.text)));
    const fate = !response ? 'noAnswer' : order.find(value => found.some(entry => entry.fate === value)) ?? (general ? 'notCompared' : 'passedOver');
    return { id: item.id, group: item.group, fate, rightPassage: item.passages.some(passage => found.some(entry => holdsAll(entry.passages, passage.words))),
      conditions: item.limits.length && response ? item.limits.every(limit => holdsAll(response, limit.words)) : null };
  }) };
}
