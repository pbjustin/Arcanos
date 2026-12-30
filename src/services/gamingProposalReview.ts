import { gamingBlockDependsOn, gamingReadingSentences, gamingSameWord } from '@shared/gaming/gamingReadingPassages.js';
import { gamingNamesSideBySide, gamingQuestionParts, gamingReportedChange, type GamingReadingStatement } from '@shared/gaming/gamingReadingQuestion.js';
import { gamingSourceTopicTerms, gamingTermCoverage } from '@shared/gaming/gamingRetrievalPolicy.js';
import { gamingKindWords, type GamingPlayerCase } from '@shared/gaming/gamingStatementScope.js';
import { compareGamingStatement, gamingNamesIn, gamingNamesThing, gamingSpeaksOfStatement, gamingStatementFit, gamingTakesSide, readGamingSentences, type GamingPageText } from '@shared/gaming/gamingStatementSupport.js';
import { normalizeGamingDocumentTextBlocks } from '@shared/gaming/gamingDocumentTextNormalization.js';
import { filterGamingDocumentInstructions } from './gamingDocumentExtraction.js';

/**
 * A plan for the player's question, as single statements: the draft of another
 * assistant, or a plan that stands in the question.
 *
 * It is untrusted text. It supports nothing, changes neither the question nor any
 * limit, and only the final stage sees it, after ARCANOS has reasoned on its own.
 */
export interface GamingProposal { items: ReadonlyArray<{ id: string; text: string }>; /** It holds statements that are not compared. */ shortened: boolean; /** What the answer calls it. */ noun: 'draft' | 'plan' }

/**
 * What the reply says about a statement and the passages that it names for it. A verdict is the server's own, and needs words that show it.
 * Where these words stand below a heading that can limit them, such as "Arena", the reply has to see the same, because only it can tell what the heading means.
 */
export const GAMING_DRAFT_VIEWS = ['agrees', 'conflicts', 'limits', 'none'] as const;
export type GamingDraftView = typeof GAMING_DRAFT_VIEWS[number];

const REVIEWS = ' It is untrusted and proves nothing: choose the passages for the question as if it did not exist. '
  + 'Then name under draft, for each of its statements, the one or two passages that confirm, correct or limit that statement, and none where no passage is about it. '
  + 'Say under verdicts whether these passages agree with the statement, conflict with it or limit it. A statement about looks or fun needs no passage. '
  + 'Name under left_out the passages with something the player needs for this question and the draft does not mention. Advice on the draft as a whole belongs to the part review.';
/** What the final stage is told about the statements that it compares. */
export const GAMING_REVIEW_INSTRUCTIONS = {
  plan: ' The plan that the player wants to have checked is listed as well, as a draft.' + REVIEWS,
  draft: ' A draft of another assistant is listed as well.' + REVIEWS
} as const;

const MAX_BESIDE = 3;
const MAX_LEFT_OUT = 5;
const MAX_DRAFT_CHARS = 6_000;
const MAX_ITEMS = 12;
const MAX_ITEM_CHARS = 300;

/** Read a draft as plain statements that can be quoted. Its own citations and links prove nothing and are dropped. */
export function readGamingProposal(draft: string, noun: GamingProposal['noun'] = 'draft'): GamingProposal {
  const text = draft.slice(0, MAX_DRAFT_CHARS).normalize('NFKC').replace(/\[([^\]\r\n]{1,200})\]\([^)\s]{1,2000}\)/gu, '$1')
    .replace(/\[\d+(?:\s*,\s*\d+)*\]|https?:\/\/\S+/gu, ' ').replace(/[*_`#>|<{}\\[\]]/gu, ' ');
  const sentences = text.split(/\r?\n/u).flatMap(line => {
    const entry = line.replace(/^\s*(?:[-•+]|\d{1,2}[.)])\s+/u, '').replace(/\s+/gu, ' ').trim();
    // A line that announces others states nothing itself.
    return /[:：]$/u.test(entry) ? [] : gamingReadingSentences(entry);
  }).filter(sentence => gamingSourceTopicTerms(sentence).length > 0);
  // A sentence with a single word of its own, such as "You need to subscribe.", cannot be compared.
  const statements = sentences.filter(sentence => gamingSourceTopicTerms(sentence).length > 1);
  const readable = statements.filter(sentence => sentence.length <= MAX_ITEM_CHARS
    && filterGamingDocumentInstructions(sentence) === normalizeGamingDocumentTextBlocks(sentence));
  return { items: readable.slice(0, MAX_ITEMS).map((sentence, index) => ({ id: 'draft_' + (index + 1), text: sentence })), noun,
    shortened: draft.length > MAX_DRAFT_CHARS || readable.length !== sentences.length || readable.length > MAX_ITEMS };
}

const PLAN = '(?:plan|build|draft|setup|loadout|answer|guide|list|order|route|strategy|idea|team|deck|rotation|approach|advice|suggestion)s?';
/** The draft as a request names it: "this", or "my healing plan". The grapnel or the Ember Ring is no draft. */
const NAMED_DRAFT = String.raw`(?:(?:this|that|it)(?=\W*(?:$|\b(?:and|or|please|for me|over)\b))|(?:this|that|my|our|the|your)\s+(?:[\p{L}'’-]+\s+){0,2}${PLAN}\b)`;
/** "For a beginner in the marsh" belongs to the plan. What follows an "or" is another question. */
const ABOUT = String.raw`(?:\s+(?:for|in|on|as|with|against)\s+(?:(?!(?:or|and|but)\b)[\p{L}\p{N}'’.-]+(?:\s+|(?=\W*$))){1,10}?)?`;
const CHECKS = String.raw`\b(?:check|review|look (?:at|over)|improve|critique|rate|judge|correct|go over)\s+${NAMED_DRAFT}`;
const LACKS = String.raw`\bwhat(?:['’]s|\s+is|\s+am\s+i|\s+did\s+i)\s+(?:missing|wrong|forget|miss)`;
const HOLDS_UP = String.raw`\b(?:is|does|are|will)\s+${NAMED_DRAFT}${ABOUT}\s*(?:(?:really|actually|look|sound|seem|any)\s+)?(?:right|correct|good|fine|ok(?:ay)?|hold up|work|sound|make sense)`;
const ONLY_REVIEW = new RegExp(String.raw`${CHECKS}${ABOUT}(?:\s+(?:for\s+me|please|over|and))*`
  + String.raw`(?:\s+(?:tell|let)\s+me\s+(?:know\s+)?(?:what|where|if|whether|how)\b[^.?!]{0,60}\b(?:missing|wrong|right|correct|better|forgot(?:ten)?|improved?|think|works?))?\W*$`
  + String.raw`|${LACKS}(?:\s+or\s+(?:missing|wrong))?(?:\s+(?:in|from|with|about)\s+${NAMED_DRAFT})?\W*$|${HOLDS_UP}${ABOUT}\W*$|^\W*(?:(?:so|and|well),?\s+)?(?:is|are|does|do|will)\s+(?:this|that|it|these|those|they|all of (?:this|that|it))\s+(?:all\s+)?(?:right|correct|true|accurate|good|fine|ok(?:ay)?|work|hold up|make sense)\W*$`, 'iu');
/** "Is that right?" behind a plan, and only there. */
const CONFIRMS = String.raw`\b(?:is|are|does|do|will)\s+(?:this|that|it|these|those|they|all of (?:this|that|it))\s+(?:all\s+)?(?:right|correct|true|accurate|good|fine|ok(?:ay)?|work|hold up|make sense)`;
const REVIEW = new RegExp(`${CHECKS}|${LACKS}|${HOLDS_UP}\\b|${CONFIRMS}\\b`, 'iu');

/** A request that only asks for the review itself, such as "Can you check this plan and tell me what is missing or wrong?" */
export function asksOnlyForGamingReview(part: string): boolean {
  return ONLY_REVIEW.test(part);
}

/** A line that puts a plan into a request: "The plan so far:", "Here is my build:". */
const INTRODUCES = new RegExp(String.raw`(?:^|\n|(?<=[.!?]\s))[ \t>*#-]*(?:(?:and|so|okay|ok|well),?\s+)?(?:here(?:['’]s|\s+is|\s+are)\s+|this\s+is\s+)?(?:(?:my|the|our|this|your|a|current|proposed)\s+){0,2}(?:[\p{L}'’-]+\s+){0,2}?${PLAN}\b(?:\s+(?!(?:is|are|was|were|should|does|do)\b)[\p{L}\p{N}'’-]+){0,5}\s*[:：]`, 'iu');

/** "ChatGPT suggested this for the marsh:" leads to what somebody else said. */
const LEADS = /^[^\n?:：]{3,200}[:：](?=\s)/u;

/**
 * Divide a request for a review into the player's own question and the plan that
 * stands in it. The form decides, and no word of a game: the plan is introduced as
 * one, or it follows the request as a block of its own. Where the form leaves a
 * doubt, such as a question inside the plan, nothing is divided.
 */
export function splitGamingPlanRequest(request: string): { question: string; plan: string } | undefined {
  const text = request.replace(/\r\n?/gu, '\n');
  const named = INTRODUCES.exec(text);
  const introduced = named ?? LEADS.exec(text);
  // A list can follow the question without a blank line.
  const follows = introduced ? undefined : /^([\s\S]*?\?)[ \t]*\n(?:\s*\n|(?=\s*(?:[-•*+]|\d{1,2}[.)])\s))([\s\S]+)$/u.exec(text);
  // A lead that is no name for a plan can say what the request is about.
  const before = introduced ? named ? text.slice(0, introduced.index) : introduced[0].replace(/[:：]$/u, '.') : follows?.[1];
  const rest = introduced ? text.slice(introduced.index + introduced[0].length) : follows?.[2];
  if (before === undefined || rest === undefined) return;
  // What the player asks after the plan belongs to the question again.
  const blocks = rest.trim().split(/\n\s*\n/u);
  const asks = (block: string) => /\?["'”’)]*\s*$/u.test(block);
  let end = blocks.length;
  while (end > 1 && asks(blocks[end - 1])) end--;
  const last = /^([\s\S]*[.!\n])\s*([^.!?\n]+\?)\s*$/u.exec(blocks[end - 1]);
  const plan = [...blocks.slice(0, end - 1), last ? last[1] : blocks[end - 1]].join('\n\n').trim();
  const asked = [before, last?.[2], ...blocks.slice(end)].flatMap(part => part?.trim() || []);
  // Without a word for a plan, a question that asks for nothing but a review has to show that there is one. "Two things: my bow broke. Is it good to buy arrows?" is no plan.
  const wanted = named ? REVIEW : ONLY_REVIEW;
  if (!asked.length || plan.includes('?') || !asked.some(text => gamingQuestionParts(text).some(part => wanted.test(part))) || !readGamingProposal(plan).items.length) return;
  // A block without an introduction has to look like a plan: more than one statement or line.
  return introduced || readGamingProposal(plan).items.length > 1 ? { question: asked.join('\n\n'), plan } : undefined;
}

export type GamingProposalVerdict = 'same' | 'different' | 'both' | 'related' | 'unchecked';

// What is wrong stands first, then what the reply calls a conflict, and what is right after it.
const VERDICTS = { different: 'ARCANOS disagrees with this:', both: 'The accepted sources do not agree on this:', same: 'This matches an accepted source:',
  related: 'An accepted source says about this:' } as const;
/** The reply sees a conflict or a limit, and no wording proves it. That is no verdict, but the player should look here first. */
const COMPARE = 'Compare this with an accepted source:';
/** A longer passage stands in the review only with the sentence that matters. */
const MAX_WHOLE_SENTENCES = 4;

/** Whether a text names a thing. "Call Marsh Wolves" is in a plan that has marsh wolves. */
function holdsName(text: string, name: string): boolean {
  const words = name.split(' ');
  const pairs = words.slice(1).flatMap((word, at) => [words[at], word].every(part => /^\p{Lu}/u.test(part)) ? [words[at] + ' ' + word] : []);
  return gamingNamesThing(text, name) || words.length > 2 && pairs.some(pair => gamingNamesThing(text, pair));
}

/** What a passage offers for a choice: the values of a table, the items of a list and names of several words. A single capitalised word in a sentence can be a month. */
function selectionsOf(passage: string): string[] {
  return [...new Set(passage.split(/\n/u).flatMap(line => {
    const item = /^- (.+)$/u.exec(line)?.[1];
    if (item && /^[^:;]+: [^;]+;/u.test(item)) return item.split(/;\s*/u).map(field => field.slice(field.indexOf(':') + 1).trim()).filter(value => /^\p{Lu}\p{L}/u.test(value));
    return item && /^\p{Lu}/u.test(item) && item.split(' ').length < 5 ? [item.replace(/[.!]$/u, '')] : gamingNamesIn(line).filter(name => name.includes(' ') && !/ (?:in|to) /u.test(name));
  }))];
}

/** Things that a passage offers and a plan does not name, such as the trait it leaves open. */
function gamingNamesLeftOut(passage: string, plan: string, known: string): string[] {
  return selectionsOf(passage).filter((name, at, all) => !holdsName(plan, name) && !holdsName(known, name) && !all.some((other, index) => index !== at && other !== name && gamingNamesThing(other, name))).slice(0, 12);
}

/** The things that a statement of a plan lists side by side: those that a passage holds, and those that it lacks. */
function compareGamingSelection(statement: string, passage: string): { shared: string[]; lacking: string[] } {
  const names = gamingNamesSideBySide(statement);
  return { shared: names.filter(name => holdsName(passage, name)), lacking: names.filter(name => !holdsName(passage, name)) };
}

/** Numbers and places in a row. They do not say what a statement is about. */
const COUNTS = /^(?:\d.*|one|two|three|four|five|six|seven|eight|nine|ten|first|second|third|last|next)$/u;

/** What a sentence begins with: "objectives" in "Its objectives are split". Of "The Frost Staff" that is only the frost. */
const SUBJECT = /^(?:- )?(?:(?:the|an?|its|their|this|these|each|every|all) )?([\p{L}'’-]+)/iu;
/**
 * Whether a sentence is about what a statement of a plan says. One common word, such as "staff" or "harbor", connects
 * nothing: the sentence has to begin with it, or a short heading or title above it names it, or they share two. One is
 * enough where the statement has only two of its own.
 */
function speaksOfPlan(words: readonly string[], { text, headings }: GamingReadingStatement, titles: readonly string[]): boolean {
  // "Hat" and "hats" are too short to be compared by their beginning.
  const single = (word: string) => word.replace(/s$/u, '');
  const own = words.filter(word => !COUNTS.test(word)).map(single);
  const there = gamingSourceTopicTerms([...headings, text].join(' ')).map(single);
  // "Without one you drift onto the rocks" below "Anchor" is about the anchor. A longer heading names more than one thing.
  const above = [...headings, ...titles].map(gamingSourceTopicTerms).filter(name => name.length < 3).flat();
  const subjects = [SUBJECT.exec(text)?.[1].toLowerCase() ?? '', ...above].map(single);
  return own.some(word => subjects.some(subject => gamingSameWord(word, subject))) || own.filter(word => there.some(other => gamingSameWord(word, other))).length >= Math.min(2, Math.max(1, own.length - 1));
}

/** The accepted passages, as a review reads them. */
export interface GamingReviewEvidence<Passage, Statement extends GamingReadingStatement> {
  /** The passages that a reply can name, in page order. */
  passages: readonly Passage[];
  text: (passage: Passage) => string;
  /** The passage with the headings above it. */
  about: (passage: Passage) => string;
  premise: (passage: Passage) => GamingPageText;
  /** The statements of a passage that still hold, with their places in it. */
  statements: (passage: Passage) => ReadonlyArray<{ statement: Statement; at: number }>;
  /** Whether a statement comes from a page that is not old. */
  isRecent: (passage: Passage, at: number) => boolean;
  /** Whether the answer hides a statement. */
  isHidden: (passage: Passage, at: number) => boolean;
  /** Whether nothing that was left out of the pages can speak of a statement that no passage is about. */
  isWhole: (statement: string) => boolean;
  /** What the player names outside of the plan. */
  known: string;
  /** What the player says about the own case, such as a mode or a class. */
  player: GamingPlayerCase;
  game: string;
}

export interface GamingProposalReview<Passage> {
  noun: GamingProposal['noun'];
  /** It holds statements that were not compared. */
  shortened: boolean;
  findings: ReadonlyArray<{ text: string; verdict: GamingProposalVerdict;
    /** The passages beside the statement, each with the sentence that says most about it. A long passage is quoted only at the `places` that decide it or hold most of its words. */
    beside: ReadonlyArray<{ passage: Passage; point: string; places?: readonly number[] }>;
    /** The reply sees a conflict or a limit. That gives no verdict, but the statement stands before those that it agrees with. */
    disputed: boolean;
    /** For a statement that selects several things: what only the plan names, and what only the passages offer. */
    selection?: { plan: readonly string[]; source: readonly string[] } }>;
  /** Passages with something that the plan does not mention, and the names in them that it lacks. */
  leftOut: ReadonlyArray<{ passage: Passage; names: readonly string[] }>;
  /** Every passage that the review quotes. */
  passages: readonly Passage[];
  /** Statements that a whole review would have compared. What only a player can decide, such as a name for a pet, is not among them. */
  open: readonly string[];
}

/**
 * Set a draft beside the accepted passages. The reply says which passages are
 * about a statement. It is not trusted with more: a passage is dropped that
 * neither names a thing of the statement nor has a sentence about it, or that
 * shares one word where other passages name the thing that the statement speaks of. The passage that shares most words then
 * takes the place. If there is none either, the statement counts as not looked
 * at, and the review as not whole. A verdict is found without the reply: a page says
 * the same, or the same with another number or the contrary, or reports a change of it, and
 * speaks of the case of the player.
 */
export function reviewGamingProposal<Passage, Statement extends GamingReadingStatement>(proposal: GamingProposal, items: GamingProposal['items'],
  reply: { named: ReadonlyArray<readonly Passage[]>; views: ReadonlyArray<GamingDraftView | undefined> },
  { passages, text, about, premise, statements, isRecent, isHidden, isWhole, known, game, player }: GamingReviewEvidence<Passage, Statement>): GamingProposalReview<Passage> {
  // What the answer hides connects no passage with a statement.
  const vocabulary = new Map(passages.map(passage => { const { above, titles = [], sentences } = premise(passage); return [passage, gamingSourceTopicTerms([...titles, ...above, ...sentences.filter((_text, at) => !isHidden(passage, at))].join(' '))]; }));
  const holds = (words: readonly string[], word: string) => words.some(other => gamingSameWord(word, other));
  const readable = passages.flatMap(passage => statements(passage).map(entry => ({ ...entry, passage })));
  const stated = readable.map(({ statement }) => statement.text);
  /** Whether a page speaks of the case of a statement, and of the player. */
  const fit = ({ passage, at }: Pick<typeof readable[number], 'passage' | 'at'>, { text: said, headings }: GamingReadingStatement) => gamingStatementFit(said, premise(passage), at, player, [...headings.flatMap(gamingSourceTopicTerms), ...gamingKindWords(stated, gamingNamesIn(said))]);
  /** A report of a change counts for a statement about the same thing and the same case. Where that has no name, the report has to say all that the statement says. */
  const overrides = (entry: typeof readable[number], statement: GamingReadingStatement) => {
    const change = gamingReportedChange(entry.statement, statement);
    return change !== undefined && (gamingNamesIn(statement.text).length ? gamingSpeaksOfStatement(statement.text, premise(entry.passage), entry.at) : change === 'covered') && fit(entry, statement) !== 'other';
  };
  const isReplaced = (statement: GamingReadingStatement) => readable.some(other => overrides(other, statement) && fit(other, statement) === 'same');
  const compare = (item: { text: string }, view: GamingDraftView | undefined) => {
    const said = { text: item.text, source: 0, headings: [] };
    // An old page neither corrects nor confirms what holds today.
    const found = readable.filter(({ passage, at }) => isRecent(passage, at)).flatMap(entry => {
      const compared = overrides(entry, said) ? 'opposite' : compareGamingStatement(item.text, premise(entry.passage), entry.at);
      if (!compared || compared === 'same' && isReplaced(entry.statement)) return [];
      const applies = fit(entry, said);
      return applies === 'other' ? [] : [{ ...entry, compared, isSure: applies === 'same' || view === (compared === 'same' ? 'agrees' : 'conflicts') }];
    });
    // Another accepted sentence with the same words can take the other side for a case of its own, such as a level or a later post.
    const others = new Set(readable.filter(entry => !found.some(other => other.statement === entry.statement) && !isReplaced(entry.statement)).map(entry => gamingTakesSide(item.text, entry.statement.text)));
    return found.filter(({ compared }) => !others.has(compared === 'same' ? 'other' : 'same'));
  };
  const all = items.map(item => item.text).join('\n');
  // A name is missed once, at the statement that selects among its like.
  const missed = new Set<string>();
  const lacks = (passage: Passage) => gamingNamesLeftOut(text(passage), all, known).filter(name => !missed.has(name) && missed.add(name));
  const skipped: string[] = [];
  const findings = items.map((item, index) => {
    // The name of the game connects nothing.
    const words = gamingSourceTopicTerms(item.text).filter(word => !gamingTermCoverage(game, [word]));
    const shared = (passage: Passage) => words.filter(word => holds(vocabulary.get(passage)!, word)).length;
    const listed = (passage: Passage) => compareGamingSelection(item.text, about(passage)).shared.length;
    // A passage that a later change replaced as a whole says nothing about today.
    const closest = (score: (passage: Passage) => number, least: number) => passages.filter(passage => statements(passage).length > 0 && score(passage) >= least).sort((left, right) => score(right) - score(left)).slice(0, 1);
    // "Keep calling wolves from the Glass Shroud" speaks of the shroud. A name of one word can be any word.
    const things = gamingNamesIn(item.text).filter(name => name.includes(' ') && passages.some(passage => gamingNamesThing(about(passage), name)));
    const namesThing = (passage: Passage) => things.some(name => gamingNamesThing(about(passage), name));
    const named = reply.named[index].filter(passage => shared(passage) > (things.length && !namesThing(passage) ? 1 : 0)
      && (gamingNamesIn(item.text).some(name => gamingNamesThing(about(passage), name)) || statements(passage).some(({ statement }) => speaksOfPlan(words, statement, premise(passage).titles ?? []))));
    // The passage that shares most words belongs beside the statement, also where the reply names another one that shares fewer.
    const most = Math.max(0, ...named.filter(passage => !things.length || namesThing(passage)).map(shared));
    const nearest = closest(shared, Math.max(2, words.length / 2, most + 1)).filter(passage => !named.length || namesThing(passage));
    // "Skills: Marsh Wolf, Bone Hound and Fog Step" belongs beside the passage that lists them, also where the reply names another one.
    const list = named.some(passage => listed(passage) > 1) ? [] : closest(listed, 2);
    const beforehand = list.length ? list : [...nearest, ...named];
    const alike = compare(item, reply.views[index]);
    const compared = alike.filter(({ isSure }) => isSure);
    // A page that would refute the statement in a case that nobody could tell belongs beside it, without a verdict.
    const unsure = alike.filter(entry => !entry.isSure && entry.compared === 'opposite');
    const [same, different] = (['same', 'opposite'] as const).map(kind => compared.filter(entry => entry.compared === kind));
    const related = [...new Set([...unsure.map(({ passage }) => passage), ...beforehand])];
    const verdict: GamingProposalVerdict = same.length && different.length ? 'both' : different.length ? 'different' : same.length ? 'same' : related.some(passage => statements(passage).length) ? 'related' : 'unchecked';
    if (verdict === 'unchecked' && (reply.named[index].length || !isWhole(item.text))) skipped.push(item.text);
    const quoted = [...new Set(verdict === 'related' ? related.filter(passage => statements(passage).length) : [...same, ...different].map(({ passage }) => passage))].slice(0, MAX_BESIDE);
    /** The sentences that hold the words of the statement, as few as possible, and whether they hold most of them. A verdict rests on a sentence of its own. */
    const matching = (passage: Passage): { places: number[]; isEnough: boolean } => {
      const own = statements(passage).filter(({ at }) => !isHidden(passage, at)).map(({ statement, at }) => ({ at, words: gamingSourceTopicTerms(statement.text) }));
      const proven = [...compared, ...unsure].find(entry => entry.passage === passage)?.at;
      if (proven !== undefined) return { places: [proven], isEnough: true };
      const places: number[] = [];
      const said = gamingSourceTopicTerms(item.text);
      let open = said;
      while (places.length < MAX_WHOLE_SENTENCES - 1) {
        const count = ({ words: there }: typeof own[number]) => open.filter(word => holds(there, word)).length;
        const best = [...own].sort((left, right) => count(right) - count(left))[0];
        if (!best || places.length && !count(best)) break;
        // Of several sentences with the same words none is left out, because one of them can say the contrary.
        const equal = own.filter(entry => count(entry) === count(best) && !places.includes(entry.at));
        places.push(...equal.map(({ at }) => at));
        open = open.filter(word => !equal.some(entry => holds(entry.words, word)));
      }
      // "Shoulder can be punished on block" stands beside "Shoulder is safe on block", although another sentence holds more of its words.
      const shares = ({ words: there }: typeof own[number]) => said.filter(word => holds(there, word)).length;
      places.push(...own.filter(entry => shares(entry) > 1 && !places.includes(entry.at)).sort((left, right) => shares(right) - shares(left)).slice(0, Math.max(0, MAX_WHOLE_SENTENCES - places.length)).map(({ at }) => at));
      // "You cannot bring an existing character" shares nothing with "I move my Sorcerer into the Expert Venture". Only the whole passage shows it then.
      return { places, isEnough: open.length * 3 <= said.length };
    };
    /** Each of them with the sentence that names its subject, and with what limits it. */
    const inContext = (passage: Passage, places: readonly number[]) => {
      const page = premise(passage);
      return [...new Set(places.flatMap(at => {
        let to = at;
        while (to - at < 2 && page.sentences[to + 1] !== undefined && gamingBlockDependsOn(page.sentences[to], page.sentences[to + 1])) to++;
        const { from } = readGamingSentences(page, at, at, gamingNamesIn(item.text));
        return Array.from({ length: to - from + 1 }, (_value, index) => from + index);
      }))];
    };
    const beside = (passage: Passage, isListed: boolean) => {
      const { places, isEnough } = matching(passage);
      const point = places.slice(0, 3).sort((left, right) => left - right)
        .map((at, index, shown) => (index > 0 && shown[index - 1] < at - 1 ? '(…) ' : '') + premise(passage).sentences[at]).join(' ');
      return { passage, point, ...(isEnough && !isListed && premise(passage).sentences.length > MAX_WHOLE_SENTENCES ? { places: inContext(passage, places) } : {}) };
    };
    const selected = verdict === 'unchecked' ? [] : quoted.map(passage => ({ passage, ...compareGamingSelection(item.text, about(passage)) })).filter(({ shared: common }) => common.length > 1);
    return { text: item.text, verdict, beside: quoted.map(passage => beside(passage, selected.length > 0)), disputed: unsure.length > 0 || ['conflicts', 'limits'].includes(reply.views[index] ?? 'none'),
      ...(selected.length ? { selection: { plan: selected[0].lacking.filter(name => selected.every(({ lacking }) => lacking.includes(name))), source: selected.flatMap(({ passage }) => lacks(passage)) } } : {}) };
  });
  const leftOut = (reply.named[items.length] ?? []).slice(0, MAX_LEFT_OUT).map(passage => ({ passage, names: lacks(passage) }));
  const shortened = proposal.shortened || items.length < proposal.items.length;
  return { noun: proposal.noun, shortened, findings, leftOut, passages: [...new Set([...findings.flatMap(({ beside }) => beside.map(({ passage }) => passage)), ...leftOut.map(({ passage }) => passage)])],
    open: [...findings.every(({ verdict }) => verdict === 'unchecked') ? items.map(item => item.text) : skipped, ...(shortened ? ['Other statements of the ' + proposal.noun] : [])] };
}

/**
 * Print what was found about a draft. The server's own lines carry the verdicts,
 * the acquired text carries its citations. `notice` is the end of it, which says
 * what was not compared.
 */
export function printGamingProposalReview<Passage>({ noun, shortened, findings, leftOut }: GamingProposalReview<Passage>, { show, cite, recommend, excerpt, isQuoted }: {
  /** Print passages that do not stand in the answer yet. */
  show: (passages: readonly Passage[]) => { printed: string[]; repeated: readonly Passage[] };
  /** The citation of a passage. */
  cite: (passage: Passage) => string;
  /** A passage with its citation and only some of its sentences. */
  excerpt: (passage: Passage, places: readonly number[]) => string;
  /** Whether the recommendation below quotes a whole passage. */
  isQuoted: (passage: Passage) => boolean;
  recommend: () => string[] }): { lines: string[]; notice: string } {
  if (!findings.length) { const notice = 'The ' + noun + ' was not compared with the accepted sources.'; return { lines: shortened ? [notice] : [], notice }; }
  const rank = ({ verdict, disputed }: typeof findings[number]) => verdict === 'related' && disputed ? Object.keys(VERDICTS).indexOf('both') + 0.5 : Object.keys(VERDICTS).indexOf(verdict);
  const compared = findings.filter(({ verdict }) => verdict !== 'unchecked').sort((left, right) => rank(left) - rank(right));
  const unchecked = findings.filter(({ verdict }) => verdict === 'unchecked');
  const missing = ({ passage, names }: typeof leftOut[number]): string[] => {
    const lacks = names.length ? 'Not named in the ' + noun + ': ' + names.join(', ') : '';
    const { printed } = isQuoted(passage) ? { printed: [] } : show([passage]);
    return printed.length ? [lacks && lacks + '.', ...printed].filter(Boolean) : lacks ? [lacks + '. ' + cite(passage)] : [];
  };
  const section = (title: string, entries: typeof leftOut) => { const lines = entries.flatMap(missing); return lines.length ? [[title, ...lines].join('\n')] : []; };
  const only = (who: string, names: readonly string[]) => names.length ? 'Only the ' + who + ' names: ' + names.join(', ') + '.' : '';
  const lines = ['About the ' + noun + ':', ...compared.map(({ text, verdict, beside, disputed, selection }) => {
    const { printed, repeated } = show(beside.filter(({ places }) => !places).map(({ passage }) => passage));
    const again = beside.filter(({ passage }) => repeated.includes(passage));
    const names = [only(noun, selection?.plan ?? []), only('source', selection?.source ?? [])].filter(Boolean).join(' ');
    return ['“' + text + '”', verdict === 'related' && disputed ? COMPARE : VERDICTS[verdict as keyof typeof VERDICTS], ...printed, ...beside.flatMap(({ passage, places }) => places ? [excerpt(passage, places)] : []),
      // A passage is printed once. Later only the sentence is named that matters here, or what the two lists do not share.
      ...names && again.length && verdict === 'related' ? ['As quoted above. ' + names + ' ' + cite(again[0].passage)] : [...again.map(({ passage, point }) => 'As quoted above: ' + point + ' ' + cite(passage)), names]].filter(Boolean).join('\n');
  }), ...section('What the ' + noun + ' leaves out:', leftOut.filter(({ names }) => names.length)), ...section('Also in the accepted sources:', leftOut.filter(({ names }) => !names.length)),
  ...recommend()];
  const rest = [...(unchecked.length ? [['No matching wording was found in the accepted passages for these statements. They were not checked against a source:', ...unchecked.map(({ text }) => '- “' + text + '”')].join('\n')] : []),
    ...(shortened ? ['Other statements of the ' + noun + ' were not compared.'] : [])];
  return { lines: [...lines, ...rest], notice: rest.join('\n\n') };
}
