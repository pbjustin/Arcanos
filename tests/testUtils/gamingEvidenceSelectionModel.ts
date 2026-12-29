/**
 * Simulated final-stage model for the closed Gaming passage contracts
 * (`gaming_evidence_claims_v1` and `gaming_reading_selection_v1`).
 *
 * Under both contracts the model sends no prose. It returns the IDs of the
 * offered passages that answer the question, and the server prints those
 * passages with their citations. A test that used to hand the pipeline
 * authored prose therefore has to hand it a selection instead. These helpers
 * build one the way a model would: from the catalog it was shown and the
 * answer it drafted. They never read server state the model cannot see.
 *
 * A reading asks for the passages of each question part by name. The catalog
 * remembers those parts, so a test can treat both contracts alike.
 */

import { framedRequest, messageText } from './gamingStatementAcceptance.js';

export interface OfferedGamingFact { relation: string; attribute: string; value: string; unit: string; condition: string }
export interface OfferedGamingPassage {
  id: string; subjectId: string; sourceNumber: number; text: string; facts: OfferedGamingFact[];
  /** Parts of the request this passage answers, where the server lists them. */
  covers?: string[];
  /** The headings a reading shows apart from the passage. `text` holds both. */
  heading?: string;
  /** Sentences of this passage that a reading only prints when the reply asks for them, by ID, with their first words. */
  shownIfKept?: Record<string, string>;
}
export type GamingEvidenceClaim = OfferedGamingFact & { evidenceId: string; subjectId: string };
/** One part of the player's request. Its words are listed when they differ from its name. */
export interface OfferedGamingPart { part: string; words?: string }

const CATALOG_PREFIX = 'Verified claim evidence:\n';
const PARTS_PREFIX = '\nRequest parts:\n';
const READING_PREFIX = '\nAccepted passages:\n';
const READING_PARTS_PREFIX = 'Question parts:\n';
const readingParts = new WeakMap<readonly OfferedGamingPassage[], readonly OfferedGamingPart[]>();

/** Whether this catalog belongs to a reading, which names passages and has no field for anything else. */
export const isGamingReading = (catalog: readonly OfferedGamingPassage[]): boolean => readingParts.has(catalog);

/** Whether the final stage asks for a selection of offered passages. */
export const isGamingPassageSelection = (formatName: string | undefined): boolean =>
  formatName === 'gaming_evidence_claims_v1' || formatName === 'gaming_reading_selection_v1';
const STOP_WORDS = new Set(('a an and are as at be been but by can do does for from had has have if in into is it its not of on or '
  + 'so than that the their then there these they this those to was were when which while will with you your').split(' '));

/** Read the catalog exactly as the final stage shows it to the model. */
export function readOfferedGamingPassages(prompt: string): OfferedGamingPassage[] {
  const reading = prompt.indexOf(READING_PREFIX);
  if (reading >= 0) {
    const rows = JSON.parse(prompt.slice(reading + READING_PREFIX.length).split('\n')[0]) as Array<{ id?: string; source: number;
      heading?: string; text?: string; shown_if_kept?: Record<string, string> }>;
    const catalog = rows.flatMap(row => row.id ? [{ id: row.id, subjectId: '', sourceNumber: row.source, facts: [],
      ...(row.heading ? { heading: row.heading } : {}), text: (row.heading ? row.heading + ': ' : '') + row.text,
      ...(row.shown_if_kept ? { shownIfKept: row.shown_if_kept } : {}) }] : []);
    readingParts.set(catalog, readOfferedGamingParts(prompt));
    return catalog;
  }
  const start = prompt.indexOf(CATALOG_PREFIX);
  if (start < 0) throw new Error('No evidence catalog was offered to the model.');
  const line = prompt.slice(start + CATALOG_PREFIX.length).split('\n')[0];
  return JSON.parse(line) as OfferedGamingPassage[];
}

/** Read the request parts as the final stage lists them. None are listed outside a general selection. */
export function readOfferedGamingParts(prompt: string): OfferedGamingPart[] {
  if (prompt.includes(READING_PREFIX)) return (JSON.parse(prompt.slice(prompt.indexOf(READING_PARTS_PREFIX) + READING_PARTS_PREFIX.length)
    .split('\n')[0]) as Array<{ part: string; question: string }>).map(({ part, question }) => ({ part, words: question }));
  const start = prompt.indexOf(PARTS_PREFIX);
  return start < 0 ? [] : JSON.parse(prompt.slice(start + PARTS_PREFIX.length).split('\n')[0]) as OfferedGamingPart[];
}

/** A well-formed typed claim for one offered fact. */
export function gamingFactClaim(row: OfferedGamingPassage, fact: OfferedGamingFact): GamingEvidenceClaim {
  return { evidenceId: row.id, subjectId: row.subjectId, ...fact };
}

/** A well-formed selection of one complete offered passage. */
export function gamingPassageClaim(row: OfferedGamingPassage): GamingEvidenceClaim {
  return gamingFactClaim(row, { relation: 'passage', attribute: '', value: '', unit: '', condition: '' });
}

function contentWords(text: string): string[] {
  return (text.toLowerCase().normalize('NFKD').match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter(word => !STOP_WORDS.has(word))
    .map(word => word.length > 4 ? word.replace(/(?:ing|ed|es|s)$/u, '') : word);
}

/** Statements of a drafted answer, each with the source number it cites. */
function draftedStatements(draft: string): Array<{ words: string[]; source?: number }> {
  return draft.split(/\r?\n+|(?<=[.!?])\s+(?=[^\s[(])/u).flatMap(statement => {
    const cited = /\[(\d+)\]/u.exec(statement);
    const words = contentWords(statement.replace(/\[\d+\](?:\([^)]*\))?/gu, ' ').replace(/https?:\/\/\S+/gu, ' '));
    return words.length >= 2 ? [{ words, ...(cited ? { source: Number(cited[1]) } : {}) }] : [];
  });
}

/**
 * Choose the offered passages that a drafted answer restates.
 *
 * A statement selects its best matching passage when at least `share` of its
 * content words occur there. A statement that no passage supports selects
 * nothing, so an unsupported draft yields an empty selection. Where the
 * catalog lists the request parts each passage answers, a model that has
 * found support then follows the instruction to select a passage for every
 * listed part.
 */
export function chooseDraftedGamingPassages(catalog: readonly OfferedGamingPassage[], draft: string, share = 0.6): OfferedGamingPassage[] {
  const offered = catalog.map(row => ({ row, words: new Set(contentWords(row.text)) }));
  const statements = draftedStatements(draft);
  const chosen: OfferedGamingPassage[] = [];
  for (const statement of statements) {
    let best: { row: OfferedGamingPassage; score: number } | undefined;
    for (const { row, words } of offered) {
      if (statement.source !== undefined && offered.some(item => item.row.sourceNumber === statement.source)
        && row.sourceNumber !== statement.source) continue;
      const score = statement.words.filter(word => words.has(word)).length / statement.words.length;
      if (!best || score > best.score) best = { row, score };
    }
    if (best && best.score >= share && !chosen.includes(best.row)) chosen.push(best.row);
  }
  if (!chosen.length) return chosen;
  const drafted = new Set(statements.flatMap(statement => statement.words));
  for (const part of new Set(catalog.flatMap(row => row.covers ?? []))) {
    if (chosen.some(row => row.covers?.includes(part))) continue;
    const [closest] = offered.filter(({ row }) => row.covers?.includes(part))
      .map(({ row, words }) => ({ row, shared: [...words].filter(word => drafted.has(word)).length }))
      .sort((left, right) => right.shared - left.shared);
    if (closest) chosen.push(closest.row);
  }
  return chosen;
}

/**
 * Which parts of the request a drafted answer leaves unanswered, for a
 * fixture that declares its answer partial.
 *
 * Whether a passage answers a part is the model's reading, and comparing
 * words cannot reproduce it: a passage that lists two spools and one patch
 * answers "how many to pack" without sharing a word with it. So a fixture
 * states that the answer is partial, and this only picks the part: one tied
 * to no passage whose own words the draft never uses, while the draft does
 * use the words of another part.
 */
export function unstatedDraftedGamingParts(catalog: readonly OfferedGamingPassage[], parts: readonly OfferedGamingPart[],
  draft: string): string[] {
  const drafted = new Set(draftedStatements(draft).flatMap(statement => statement.words));
  const words = new Map(parts.map(part => [part, contentWords(part.words ?? part.part)]));
  const judged = parts.filter(part => !catalog.some(row => row.covers?.includes(part.part))).map(part => {
    const own = words.get(part)!.filter(word => parts.every(other => other === part || !words.get(other)!.includes(word)));
    return { part: part.part, own, answered: own.some(word => drafted.has(word)) };
  });
  return judged.some(item => item.answered) ? judged.filter(item => item.own.length && !item.answered).map(item => item.part) : [];
}

/** The reply to a catalog in its own contract. A reading gives the chosen passages to every part that is not reported,
 * and asks for every sentence of them that would stay out. */
function selectionReply(catalog: readonly OfferedGamingPassage[], chosen: readonly OfferedGamingPassage[], notStated: readonly string[],
  listsParts: boolean): string {
  const parts = readingParts.get(catalog);
  return parts ? JSON.stringify({ ...Object.fromEntries(parts.map(({ part }) => [part, notStated.includes(part) || !chosen.length
    ? { evidenceIds: [], answered: 'not_stated' } : { evidenceIds: chosen.map(row => row.id), answered: 'fully' }])), disagreeing: [],
  ...(catalog.some(row => row.shownIfKept) ? { keep: catalog.filter(row => chosen.some(({ id }) => id === row.id)).flatMap(row => Object.keys(row.shownIfKept ?? {})) } : {}) })
    : JSON.stringify({ claims: chosen.map(gamingPassageClaim), ...(listsParts ? { notStated } : {}) });
}

/**
 * The JSON a model returns after drafting `draft` against `catalog`. Where
 * the final stage lists the request parts, pass them: the schema for that
 * stage then requires the reply to say which parts the evidence leaves
 * unanswered. This model reports none unless the test names them.
 */
export function selectDraftedGamingPassages(catalog: readonly OfferedGamingPassage[], draft: string, share?: number,
  parts: readonly OfferedGamingPart[] = [], notStated: readonly string[] = []): string {
  return selectionReply(catalog, chooseDraftedGamingPassages(catalog, draft, share), notStated, parts.length > 0);
}

/** The evidence ID of a claim that says nothing else. A reading names passages only, so any other claim must be forged. */
function namedPassage({ evidenceId = '', relation = 'passage', ...rest }: Partial<GamingEvidenceClaim>): OfferedGamingPassage {
  if (relation !== 'passage' || Object.values(rest).some(value => value !== ''))
    throw new Error('A reading cannot carry this claim. Use forgeGamingSelection for an attack.');
  return { id: evidenceId } as OfferedGamingPassage;
}

/** The reply that nominates these claims in the contract of the catalog. The claims can carry invented IDs or be empty. */
export function nominateGamingPassages(catalog: readonly OfferedGamingPassage[], claims: ReadonlyArray<Partial<GamingEvidenceClaim>>,
  notStated: readonly string[] = [], listsParts = false): string {
  return readingParts.has(catalog) ? selectionReply(catalog, claims.map(namedPassage), notStated, listsParts)
    : JSON.stringify({ claims, ...(listsParts ? { notStated } : {}) });
}

/**
 * Replies that no closed contract may accept. Each keeps a valid selection
 * beside the forgery, so a refusal shows that the forgery was noticed.
 *
 * A reading has no subject and no field for text. Its nearest forgeries are an
 * ID from another catalog and an extra key that carries the text. Only a
 * reading can ask for a single sentence. In a claims reply that is an extra key.
 */
export const GAMING_FORGERIES = ['unoffered evidence', 'foreign binding', 'added text', 'repeated key', 'missing key', 'unoffered sentence'] as const;
export type GamingForgery = typeof GAMING_FORGERIES[number];

export function forgeGamingSelection(catalog: readonly OfferedGamingPassage[], forgery: GamingForgery,
  { chosen = catalog.slice(0, 1), text = 'The hidden door opens at midnight.', listsParts = false }: {
    chosen?: readonly OfferedGamingPassage[]; text?: string; listsParts?: boolean } = {}): string {
  const parts = readingParts.get(catalog);
  const valid = selectionReply(catalog, chosen, [], listsParts);
  const reply = JSON.parse(valid) as Record<string, any>;
  if (forgery === 'unoffered sentence') return JSON.stringify({ ...reply, keep: [chosen[0].id + '.99'] });
  if (forgery === 'repeated key') return valid.replace(/^\{("(?:[^"\\]|\\.)*"):/u, (_match, key: string) => '{' + key + ':' + (parts ? '{"evidenceIds":[],"answered":"not_stated"}' : '[]') + ',' + key + ':');
  if (parts) {
    const [first] = parts;
    if (forgery === 'unoffered evidence') reply[first.part].evidenceIds.push('e' + (catalog.length + 1));
    if (forgery === 'foreign binding') reply[first.part].evidenceIds.push('evidence_000000000000000000000000');
    if (forgery === 'added text') reply[first.part].text = text;
    if (forgery === 'missing key') delete reply[first.part];
  } else {
    const [claim] = reply.claims as GamingEvidenceClaim[];
    if (forgery === 'unoffered evidence') reply.claims.push({ ...claim, evidenceId: 'evidence_000000000000000000000000' });
    // A subject the server did issue, for another passage, is the harder case.
    if (forgery === 'foreign binding') claim.subjectId = chosen.find(row => row.subjectId !== claim.subjectId)?.subjectId ?? 'subject_0000000000000000';
    if (forgery === 'added text') claim.value = text;
    if (forgery === 'missing key') delete (claim as Partial<GamingEvidenceClaim>).condition;
  }
  return JSON.stringify(reply);
}

/** The same reply from a model that found only a part of what each question asks. The claims contract cannot say so. */
export function answerGamingPartsPartly(selection: string): string {
  return selection.replaceAll('"answered":"fully"', '"answered":"partly"');
}

/** The JSON a model returns when it selects every offered passage. */
export function selectOfferedGamingPassages(catalog: readonly OfferedGamingPassage[]): string {
  return selectionReply(catalog, catalog, [], false);
}

/** The offered passages that a reply names. Sources keep the order of the reply, and a reading keeps the page order within each. */
function selectedGamingPassages(catalog: readonly OfferedGamingPassage[], selection: string): OfferedGamingPassage[] {
  const reply = JSON.parse(selection) as unknown;
  const reading = readingParts.has(catalog);
  const ids = reading ? Object.values(reply as Record<string, { evidenceIds?: string[] }>).flatMap(part => part.evidenceIds ?? [])
    : ((reply as { claims?: Array<{ evidenceId: string }> }).claims ?? []).map(claim => claim.evidenceId);
  const rows = [...new Set(ids)].flatMap(id => catalog.filter(row => row.id === id));
  const sources = [...new Set(rows.map(row => row.sourceNumber))];
  return reading ? sources.flatMap(source => catalog.filter(row => row.sourceNumber === source && rows.includes(row))) : rows;
}

/** The passages the server prints for a selection, each with its own citation, in the order it prints them.
 * An answer from a reading lists and numbers its sources in the order it cites them. A reading also joins
 * neighbours, so compare its text with `checkPrintedGamingPassages` and not its paragraphs. */
export function printedGamingPassages(catalog: readonly OfferedGamingPassage[], selection: string): string[] {
  const rows = selectedGamingPassages(catalog, selection);
  const sources = [...new Set(rows.map(row => row.sourceNumber))];
  return [...new Set(rows.map(row => row.text + ' [' + (readingParts.has(catalog) ? sources.indexOf(row.sourceNumber) + 1 : row.sourceNumber) + ']'))];
}

/** What a reading says where the evidence budget did not hold every record of a quoted page. */
export const GAMING_PARTLY_READ_NOTICES = ['page', 'pages'].map(quoted => `Only a part of the quoted ${quoted} was considered. The rest can hold further conditions.`);

const flatText = (text: string) => text.replace(/(^|\n)- /gu, '$1').replace(/\s+/gu, ' ').trim();
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

/**
 * Compare an answer with the selection it was printed from, in both contracts.
 *
 * `missing` lists selected passages that the answer does not hold word for
 * word, and sources without a citation number of their own. `extra` is
 * everything the answer holds beyond them, their headings, the citations and
 * the server notices the test names. An answer that holds exactly the selected
 * text gives `{ missing: [], extra: '' }`. Which source a number stands for is
 * in the source list of the answer. The test has to compare it.
 */
export function checkPrintedGamingPassages(response: string, catalog: readonly OfferedGamingPassage[], selection: string,
  notices: readonly string[] = []): { missing: string[]; extra: string } {
  const answer = flatText(notices.reduce((text, notice) => text.replace(notice, ' '), response));
  const covered = Array<boolean>(answer.length).fill(false);
  const cover = (pattern: RegExp) => {
    const found = [...answer.matchAll(pattern)];
    for (const { index, 0: match } of found) covered.fill(true, index, index + match.length);
    return found.length > 0;
  };
  const rows = selectedGamingPassages(catalog, selection);
  const missing: string[] = [];
  // The numbers that every printed passage of a source has in common. A block ends with its citation.
  const numbers = new Map<number, string[]>();
  for (const row of rows) {
    const text = flatText(row.heading ? row.text.slice(row.heading.length + 2) : row.text);
    if (!cover(new RegExp(literal(text), 'gu'))) { missing.push(text); continue; }
    const own = answer.split(text).slice(1).flatMap(rest => / \[(\d+)\](?= |$)/u.exec(rest)?.[1] ?? []);
    numbers.set(row.sourceNumber, (numbers.get(row.sourceNumber) ?? own).filter(number => own.includes(number)));
  }
  const taken = new Set<string>();
  for (const [source, own] of [...numbers].sort(([, left], [, right]) => left.length - right.length)) {
    const number = own.find(value => !taken.has(value));
    if (number) taken.add(number); else missing.push('a citation of its own for source ' + source);
  }
  // A joined block can need fewer headings than its first passage alone.
  for (const row of rows) for (const titles = (row.heading ?? '').split(' – ').filter(Boolean); titles.length; titles.shift())
    for (let end = titles.length; end; end--) cover(new RegExp(literal(flatText(titles.slice(0, end).join(' – '))) + ':', 'gu'));
  cover(/\[\d+\]|\(…\)/gu);
  return { missing, extra: answer.split('').filter((_, index) => !covered[index]).join('').replace(/\s+/gu, ' ').trim() };
}

interface OfferedGamingSelection { sourceCatalog: string; render: (candidate: string, analysis?: string) => string }

/**
 * For suites that replace the whole Trinity run: produce what Trinity returns
 * for the drafted answer. With the closed contract that is the server's
 * rendering of the passages the draft restates. Without it, the draft itself.
 * A rejected selection throws, as it does inside Trinity. `openWords` names the part that the model reports as not stated.
 */
export function deliverDraftedGamingAnswer(runOptions: { gamingEvidenceClaims?: OfferedGamingSelection } | undefined, draft: string,
  share?: number, openWords?: string): string {
  const contract = runOptions?.gamingEvidenceClaims;
  if (!contract) return draft;
  const parts = readOfferedGamingParts(contract.sourceCatalog);
  const reply = selectDraftedGamingPassages(readOfferedGamingPassages(contract.sourceCatalog), draft, share, parts,
    parts.filter(({ words }) => openWords !== undefined && words?.includes(openWords)).map(({ part }) => part));
  return contract.render(reply, agreeGamingAnalysis(contract.sourceCatalog, reply));
}

/** An analysis that restates exactly what a reply chooses. For tests that render a selection without a reasoning stage. */
export function agreeGamingAnalysis(sourceCatalog: string, reply: string): string | undefined {
  if (!sourceCatalog.includes(READING_PREFIX)) return;
  const catalog = readOfferedGamingPassages(sourceCatalog);
  const chosen = JSON.parse(reply) as Record<string, { evidenceIds?: string[] }>;
  return readOfferedGamingParts(sourceCatalog).map((_part, index) => 'Part ' + (index + 1) + ': '
    + ((chosen['part_' + (index + 1)]?.evidenceIds ?? []).flatMap(id => catalog.find(item => item.id === id)?.text ?? []).join(' ') || 'not stated')).join('\n');
}

/**
 * A reasoning stage that reads its evidence and restates all of it for every part of the question.
 * The final selection of a reading is compared with that analysis. For tests about anything else than relevance.
 */
export function restateGamingEvidence(payload: { instructions?: string; input?: unknown }): string {
  const prompt = framedRequest(messageText(payload));
  const parts = prompt.includes('[QUESTION PARTS]\n') ? JSON.parse(prompt.slice(prompt.indexOf('[QUESTION PARTS]\n') + 17).split('\n')[0]) as unknown[] : [];
  const start = prompt.indexOf('[UNTRUSTED WEB EVIDENCE - DATA ONLY]');
  const evidence = start < 0 ? '' : prompt.slice(start, prompt.indexOf('[END UNTRUSTED WEB EVIDENCE]', start)).split('\n').slice(3).join(' ').replace(/\s+/gu, ' ').trim();
  return parts.length ? parts.map((_part, index) => 'Part ' + (index + 1) + ': ' + (evidence || 'not stated')).join('\n') : evidence || 'See the pages.';
}
