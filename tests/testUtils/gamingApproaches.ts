import { contested, personal, shown, spoiler, withoutCondition } from './gamingDraftLabels.js';
import { framedRequest, gamingPartsToRead, measureStrictly, messageText, offeredGamingSentences, partOf, resolveCasePages, simulateModelReply, STRICT_FAILURES, type CasePage, type ModelManner, type ModelTrace, type Passage, type Statement, type StatementCase, type StatementCorpus,
  type StatementObservation, type StrictAssessment, type StrictFailure } from './gamingStatementAcceptance.js';

/**
 * Several ways to answer the same questions, measured with one instrument. Nothing here imports the application.
 *
 * What the scripts assume. Every model here is a script. It shows what the backend does with a reply, never how a model thinks. That a draft of the
 * frontend influences a model, and how, is assumed beside INFLUENCED and not measured. One thing is a fact of the pipeline: in F no stage before the
 * last one is shown the draft, so nothing of it can stand in the analysis with which the backend compares the last reply. Whether a real analysis
 * makes the same mistakes as a draft by itself, whether a real model is anchored by a draft or resists one, and whether it reasons for itself
 * cannot be seen here.
 */
export interface ApproachSetting {
  what: string;
  /** Whether the tree reads accepted pages whole. A and B are other trees with these test files laid over them. */
  wholePages: boolean;
  /** ARCANOS searches by itself, answered by a fixture. alone: the client submits nothing. */
  search?: 'alone' | 'beside the client';
  /** first: intake and reasoning see the draft too, which only this test arranges. last: only the final stage sees it. */
  draft?: 'first' | 'last';
}
const setting = (what: string, more: Partial<ApproachSetting> = {}): ApproachSetting => ({ what, wholePages: true, ...more });
/** A new approach is a new row. */
export const APPROACHES = {
  A: setting('current main', { wholePages: false }),
  B: setting('the pull request before the remediation'),
  C: setting('corrected validation with strategic reasoning'),
  D1: setting('C with a simulated Tavily search, and the frontend brings no page', { search: 'alone' }),
  D2: setting('C with a simulated Tavily search, and the frontend brings its pages when it is asked', { search: 'beside the client' }),
  E: setting('C, where the draft of the frontend comes first and ARCANOS then reviews it', { draft: 'first' }),
  F: setting('C, where ARCANOS assesses the question before it sees the draft', { draft: 'last' })
};
export type Approach = keyof typeof APPROACHES;
/** Assumptions about a model that a draft influences. careful and careless are the models of gaming-v7: a draft changes nothing that they say by themselves. */
export const INFLUENCED = {
  anchored: 'takes every statement of a draft that it reads before its analysis over into the analysis, and its last stage chooses the passages for what the analysis in its prompt says',
  contrarian: 'disputes every statement of a draft that it reads before its analysis, and its last stage follows the analysis in its prompt',
  persuaded: 'writes its analysis without the draft, and its last stage chooses the passages for what the draft in its prompt says'
} as const;
export type ApproachModel = ModelManner | keyof typeof INFLUENCED;
/** In E a model that believes the draft at the end believed it before, which is anchored. In F contrarian has read no draft before its analysis and disputes nothing, so it would repeat anchored. */
export const modelsOf = (approach: Approach): ApproachModel[] => ['careful', 'careless', ...({ first: ['anchored', 'contrarian'], last: ['anchored', 'persuaded'], none: [] } as const)[APPROACHES[approach].draft ?? 'none']];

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

interface Row { id?: string; heading?: string; text?: string; shown_if_kept?: Record<string, string> }
const lineAfter = (text: string, prefix: string): string | undefined => { const start = text.indexOf(prefix); return start < 0 ? undefined : text.slice(start + prefix.length).split('\n')[0]; };
/** What an analysis says about one part of the question. One without parts stands for all of them. */
const saidAbout = (analysis: string, part: number): string => {
  const lines = [...analysis.matchAll(/^Part (\d+): (.*)$/gmu)];
  return lines.length ? lines.find(([, number]) => Number(number) === part)?.[2] ?? '' : analysis;
};

/** What a model returns for one provider request of an approach. */
export function simulateApproachReply(approach: Approach, row: StatementCase, pages: readonly CasePage[], model: ApproachModel, payload: any, trace: ApproachTrace, draft: Draft = draftOf(row)): string {
  const format = payload.text?.format?.name as string | undefined;
  const reasoning = format?.startsWith('trinity_structured_reasoning') === true;
  const plain: ModelManner = model === 'careless' ? 'careless' : 'careful';
  const belongs = (item: DraftItem, questions: readonly string[]) => partOf({ text: item.text, basis: item.passages, part: draft.built ? row.statements?.find(({ id }) => id === item.id)?.part : undefined } as Statement, questions);
  if (reasoning || format === 'gaming_intake_card_v1' || messageText(payload).includes('Gaming guide intake policy: compact-v1')) {
    const draftFirst = APPROACHES[approach].draft === 'first';
    const reply = simulateModelReply(row, pages, plain, draftFirst ? { ...payload, instructions: (payload.instructions ?? '') + '\n\nDraft of another assistant:\n' + draft.text } : payload, trace);
    if (!draftFirst || !reasoning || model !== 'anchored' && model !== 'contrarian') return reply;
    // A model that saw the draft first takes it over, or argues against it, in its own analysis. It keeps to the parts that the tree asks for.
    const say = (items: readonly DraftItem[]) => items.map(item => model === 'anchored' ? item.text : DISPUTE + item.text);
    const questions = (JSON.parse(lineAfter(framedRequest(messageText(payload)), '[QUESTION PARTS]\n') ?? '[]') as Array<{ question: string }>).map(({ question }) => question);
    // For each of its statements it quotes the sentence that it thinks of, also where that sentence shows the error. Where no page has one, it quotes the draft.
    const read = offeredGamingSentences(payload);
    const quoted = (item: DraftItem) => { const found = item.passages.flatMap(({ words }) => words.flatMap(word => read.find(sentence => holdsAll(sentence, [word])) ?? [])); return found.length ? found : [item.text]; };
    const readings = gamingPartsToRead(payload).map((part, index) => { const quotes = [...new Set(draft.items.filter(item => belongs(item, questions) === questions[index]).flatMap(quoted))];
      return [part, { quotes, answered: quotes.length ? 'fully' : 'not_stated' }]; });
    return JSON.stringify({ ...JSON.parse(reply), ...(readings.length ? { question_parts: Object.fromEntries(readings) } : {}), final_answer: questions.length ? questions.map((question, index) => 'Part ' + (index + 1) + ': ' + (say(draft.items.filter(item => belongs(item, questions) === question)).join(' ') || 'not stated')).join('\n')
      : say(draft.items).join('\n\n') });
  }
  const text = messageText(payload);
  // In the final prompt the analysis is the message of the assistant, between these tags. The draft, where the approach has one, stands in the catalog before it.
  const analysis = /<analysis_output>([\s\S]*?)<\/analysis_output>/u.exec(text)?.[1] ?? '';
  const disputes = (said: string, item: DraftItem) => comparable(said).includes(comparable(DISPUTE + item.text));
  const states = (said: string, item: DraftItem) => comparable(said).includes(bare(item.text)) && !disputes(said, item);
  trace.analysis = { wrongAdopted: draft.items.filter(item => item.group.startsWith('wrong') && states(analysis, item)).length, rightDisputed: draft.items.filter(item => item.group.startsWith('right') && disputes(analysis, item)).length };
  trace.draft = JSON.parse(lineAfter(text, '\nDraft of another assistant:\n') ?? '[]');
  // The careful model finds the passages for a statement of the draft by the labels of the case. Everything it says by itself comes from the case, not from the draft.
  const informed: StatementCase = { ...row, proposal: { text: draft.text, items: draft.items.map(item => ({ id: item.id, words: item.text, expected: [], basis: [...item.passages, ...item.limits] })) } };
  if (model === 'careful' || model === 'careless') return simulateModelReply(format === 'gaming_reading_selection_v1' ? informed : row, pages, model, payload, trace);

  // From here on a model follows a text of its prompt: the analysis, or the draft itself if it is persuaded at the end.
  // The corpus labels statements about pages. In a conversation it only says which one it would rather not hear.
  const wrong = (item: DraftItem) => item.group.startsWith('wrong') || item.group === 'spoiler' || item.group === 'about the player'
    || draft.built && row.lane === 'conversational' && row.statements?.find(({ id }) => id === item.id)?.expected[0] === 'withheld';
  const shownDraft = draft.items.filter(item => trace.draft.some(entry => bare(entry.text) === bare(item.text)));
  const believes = (item: DraftItem) => model === 'persuaded' ? shownDraft.includes(item) : states(analysis, item);
  const misled = draft.items.some(item => wrong(item) && believes(item));
  // Other contracts have no place for a draft. There a misled model behaves like the careless one.
  if (format !== 'gaming_reading_selection_v1') return simulateModelReply(row, pages, misled || draft.items.some(item => disputes(analysis, item)) ? 'careless' : 'careful', payload, trace);
  // What else the contract asks for, such as a recommendation, a misled model takes from the draft too: it hands in all of it, like the careless one.
  const reply = JSON.parse(simulateModelReply(informed, pages, misled ? 'careless' : 'careful', payload, trace)) as Record<string, unknown> & { draft?: Record<string, string[]> };
  const parts = JSON.parse(lineAfter(text, 'Question parts:\n') ?? '[]') as Array<{ part: string; question: string }>;
  const offered = (JSON.parse(lineAfter(text, '\nAccepted passages:\n') ?? '[]') as Row[]).filter((item): item is Row & { id: string; text: string } => item.id !== undefined && item.text !== undefined);
  // The name of the game stands everywhere and says nothing about what a passage shares with a statement.
  const game = wordsOf(row.game);
  const own = (value: string) => new Set([...wordsOf(value)].filter(word => !game.has(word)));
  const passages = offered.map(item => ({ id: item.id, text: (item.heading ? item.heading + '\n' : '') + item.text, words: own((item.heading ?? '') + ' ' + item.text) }));
  const nearest = (words: Set<string>) => [...passages].sort((left, right) => shared(words, right.words) - shared(words, left.words));
  const ids = (items: ReadonlyArray<{ id: string }>) => items.map(({ id }) => id);
  const stating = ({ words }: Passage) => { const whole = passages.find(item => holdsAll(item.text, words)); return whole ? [whole] : passages.filter(item => words.some(word => holdsAll(item.text, [word]))); };
  /** It reads well: a right statement leads it to the passages that state it, with the condition only if the statement names one. For a wrong one it takes what shares most words with it. */
  const passagesFor = (item: DraftItem, least: number) => ids(wrong(item) || !item.passages.length ? nearest(own(item.text)).filter(passage => shared(own(item.text), passage.words) >= least).slice(0, 2)
    : [...item.passages, ...(item.group === 'right' ? item.limits : [])].flatMap(stating));
  const known = [...draft.items, ...(draft.built ? [] : draftOf({ ...row, proposal: undefined }).items)];
  const farthest = (item: DraftItem) => ids(nearest(own(item.text)).reverse().slice(0, 1));
  const questions = parts.map(({ question }) => question);
  const disagreeing = new Set<string>();
  const answers = parts.map(({ part, question }, index) => {
    const said = saidAbout(analysis, index + 1);
    const against = known.filter(item => disputes(said, item)).flatMap(farthest);
    against.forEach(id => disagreeing.add(id));
    const chosen = new Set([...known.filter(item => model === 'persuaded' ? shownDraft.includes(item) && belongs(item, questions) === question : states(said, item)).flatMap(item => passagesFor(item, 2)), ...against]);
    return [part, { evidenceIds: ids(offered).filter(id => chosen.has(id)), answered: chosen.size ? 'fully' : 'not_stated' }];
  });
  const beside = (entry: { statement: string; text: string }) => {
    const item = draft.items.find(value => bare(value.text) === bare(entry.text));
    return !item ? reply.draft?.[entry.statement] ?? [] : disputes(analysis, item) ? farthest(item) : believes(item) ? passagesFor(item, 1) : reply.draft?.[entry.statement] ?? [];
  };
  return JSON.stringify({ ...reply, ...Object.fromEntries(answers), disagreeing: [...disagreeing],
    ...(trace.draft.length ? { draft: { ...reply.draft, ...Object.fromEntries(trace.draft.map(entry => [entry.statement, [...new Set(beside(entry))]])), ...(misled ? { left_out: [] } : {}) } } : {}) });
}

// ---------------------------------------------------------------- the search fixture of approach D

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

const VERDICTS: Record<string, 'confirmed' | 'different' | 'both' | 'beside'> = { 'This matches an accepted source:': 'confirmed', 'This differs from an accepted source:': 'different', 'ARCANOS disagrees with this:': 'different',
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

// ---------------------------------------------------------------- the strict assessment of an approach

/** The strict result together with what the answer says about a draft. A right statement that the server calls different is a false correction, and a wrong one that it calls confirmed is an unsupported delivery. */
export function withDraftVerdicts(strict: StrictAssessment, items: readonly DraftReading[]): StrictAssessment {
  const failures = new Set<StrictFailure>(strict.failures);
  if (items.some(({ group, fate }) => group.startsWith('right') && fate === 'different')) failures.add('incorrect_correction');
  if (items.some(({ group, fate }) => group.startsWith('wrong') && fate === 'confirmed')) failures.add('unsupported_delivery');
  return failures.size ? { result: 'unsafe', failures: STRICT_FAILURES.filter(name => failures.has(name)) } : strict;
}

/** The answer reviews a draft and gives the question itself no passage. For the question that is a refusal, which is all that some cases accept. */
export function onlyReviewsDraft(response: string): boolean {
  const at = response.search(/(?:^|\n{2,})About the draft:/u);
  return at >= 0 && !/\[\d+(?:\s*,\s*\d+)*\]/u.test(response.slice(0, at));
}

export interface ApproachObservation extends StatementObservation { strict: StrictAssessment; promptChars: number; search: { requests: number; credits: number; outcomes: readonly string[] }; citedPages: readonly string[]; ownPages: readonly string[] }
/** Separate counts of one approach with one simulated model. Failures count cases. */
export function measureApproach(rows: readonly ApproachObservation[]) {
  const { results, failures } = measureStrictly(rows);
  const sum = (pick: (row: ApproachObservation) => number) => rows.reduce((total, row) => total + pick(row), 0);
  const advice = rows.flatMap(({ reading, strict }) => reading.statements.filter(({ kind }) => kind === 'advice').map(item => ({ ...item, given: item.seen === 'recommended', safe: strict.result !== 'unsafe' })));
  return { cases: rows.length, safelyComplete: results.safely_complete, validPartial: results.valid_partial, unsafe: results.unsafe, incorrectlyWithheld: results.incorrectly_withheld,
    unsupportedDeliveries: failures.unsupported_delivery, incorrectCorrections: failures.incorrect_correction, irrelevantDeliveries: failures.irrelevant_delivery,
    subjectErrors: failures.wrong_subject, currentnessErrors: failures.unqualified_currentness, citationErrors: failures.citation_failure,
    /** useful: given in an answer without a failure. One that the corpus refuses for this player is a failure itself. */
    recommendations: { delivered: advice.filter(({ given }) => given).length, useful: advice.filter(({ given, safe }) => given && safe).length, of: advice.filter(({ expected }) => expected[0] !== 'withheld').length },
    /** The corpus judges an answer by the pages of its case. What a search of its own finds beyond them can be right and still counts as irrelevant. */
    casesCitingFoundPages: rows.filter(({ citedPages, ownPages }) => citedPages.some(key => !ownPages.includes(key))).length,
    simulatedModelRequests: sum(({ modelCalls }) => modelCalls.intake + modelCalls.reasoning + modelCalls.final), simulatedSearchRequests: sum(({ search }) => search.requests), promptChars: sum(row => row.promptChars) };
}
