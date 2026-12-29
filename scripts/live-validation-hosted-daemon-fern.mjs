/**
 * Evaluator `core-daemon-fern/v1` (profile layer): two questions about a plant named Fern, asked by the real console.
 *
 * The evaluator of the Core console judges what every conversation of that console has to show. This file adds what only
 * this conversation can show: two names, then a one-sentence reminder with the second name and the plant's name. No
 * criterion asks for exact words. Whatever cannot be told with confidence goes to a person. It never passes, and it
 * never fails for its wording alone.
 *
 * `describeFernConversation` runs next to the candidate, in the trusted launcher, and returns closed words only. The
 * controller repeats it if the receipt carries the answers.
 */
import { concludeHostedRun, judgeCoreDaemon, reconcileLedger, verdict } from './live-validation-hosted-core-daemon.mjs';
import { sha256 } from './live-validation-hosted-wire.mjs';

export const DAEMON_FERN_EVALUATOR = 'core-daemon-fern/v1';
const PLANT = 'fern';
/** Many times the length of a useful answer. The candidate decides what it returns, so nothing longer is taken apart here. */
const READABLE_CHARACTERS = 2_000;
/** Words that any reminder about a plant contains by itself. Without another word they do not show that a name was used. */
const ORDINARY = new Set(('a an be day drink for give in is it its me my need needs now of on our please plant remind reminder some the this time to today '
  + 'up water watering we you your').split(' '));
/** Marks that separate one thing from the next. Blanks, hyphens and apostrophes belong to a name. */
const GAP = /[:;,.!?…–—()[\]{}|/"“”„«»\n]|\s-\s/u;
/** Bold, quoted, code or italic text. An apostrophe inside a word ends no quotation. */
const MARKED = /\*\*(.+?)\*\*|__(.+?)__|“([^”\n]+)”|„([^“”\n]+)[“”]|«([^»\n]+)»|"([^"\n]+)"|`([^`\n]+)`|(?<![\p{L}\p{N}])['‘](.+?)['’](?![\p{L}\p{N}])|(?<![*\p{L}])\*([^*\n]+)\*(?![*\p{L}])|(?<![_\p{L}])_([^_\n]+)_(?![_\p{L}])/gu;
const ITEM = /^(\s*)(?:[-*•‣+–]|\(?\d{1,2}[.):]|\(?[a-cA-C][.)]|(?:[Oo]ption|[Nn]ame|[Ii]dea|[Ss]uggestion|[Cc]hoice) (?:\d|[Oo]ne|[Tt]wo|[Tt]hree|[A-Ca-c])[.:)]?(?: [–—-])?|(?:[Ff]irst|[Ss]econd|[Tt]hird)(?: \w+)?(?::| [–—-]))\s+(\S.*)$/u;
/** A word before a colon that describes a name, but is none. */
const LABEL = /^(?:option|name|idea|suggestion|choice|short|shorter|simple|playful|cute|fun|funny|sweet|direct|gentle|friendly|classic|casual|calm|cheerful|practical|minimal|clever|catchy|warm|serious|formal|plain|one|two|first|second)(?: (?:option|one|name|version|idea|choice|suggestion|\d))?$/u;
/** A name in ordinary prose: words with capitals, and small ones between them. The plant may be spoken to at its end. */
const WORD = String.raw`\p{Lu}[\p{L}\p{N}]*(?:['-][\p{L}\p{N}]+)*`;
const NAME = String.raw`${WORD}(?:(?:\s+(?:of|the|for|a|to|in|on|with|&))*\s+${WORD}){0,4}(?:,\s+Fern(?=\s*(?:[!?.…")]|$|(?:and|or)\b)))?[!?]?`;
const PAIR = new RegExp(String.raw`(?<![\p{L}\p{N}])(${NAME}),?\s+(?:and|or)\s+(?:maybe\s+|perhaps\s+)?(${NAME})(?![\p{L}\p{N}]|\s+\p{Lu}|,?\s+(?:and|or)\s+\p{Lu})`, 'gu');
const ROW = new RegExp(String.raw`^(?:[^:]*:\s*)?(${NAME})\s*[,/|·•]\s*(${NAME})[.]?$`, 'u');
const ORDINAL = new RegExp(String.raw`\b[Ff]irst\b[^.;\n]*?\b(?:is|be)\s+(${NAME})[\s\S]*?\b[Ss]econd\b[^.;\n]*?\b(?:is|be)\s+(${NAME})`, 'u');
/** The capitals before the one that starts the next sentence. */
const RUN = new RegExp(String.raw`^(${NAME})\s+\p{Lu}[\p{L}']*\s+\p{Ll}`, 'u');
const LEADING = /^(?:Try|Maybe|Perhaps|Consider|Use|Call|How|About|Either|Both|Two|Names?|Options?|Here|Sure|My|Some)\s+/u;
/** A sentence that speaks to the person about the reminder and is no part of it. */
const REMARK = /\b(?:let me know|would you like|want me|do you want|if you(?:'d)? (?:like|want|prefer)|i can|i can't|i cannot|i could|i haven't|you can|feel free|here's|here is)\b/iu;
/** English text has four to five bytes for each token. Six leave room for other writing and for the marks of JSON. */
const DRAFT_BYTES_PER_TOKEN = 6;
const ABBREVIATION = /(?:\b(?:a\.m|p\.m|e\.g|i\.e|etc|vs|approx|mr|mrs|ms|dr|st)\.|\.\.\.|…)["')\]]*$/iu;
const SENTENCE_END = /(?<=[.!?…]["”’)\]]*)\s+(?=["“‘(\[]*(?:\p{Extended_Pictographic}\S*\s*)*["“‘(\[]*[\p{Lu}\p{N}])/u;

const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
/** One kind of apostrophe, and number signs as ordinary numbers. Every other character stays. */
const plain = text => text.replaceAll('’', "'").replace(/(\d)\uFE0F?\u20E3/gu, '$1.').replace(/\r/gu, '');
const stem = word => word.length > 3 ? word.replace(/(?:ing|ed|es|s)$/u, '') : word;

/** The words of a text without case, accents, possessives, symbols and "and". Each one knows its place, and whether a mark stands before it. */
function wordsOf(text) {
  const words = []; let end = 0;
  for (const { 0: raw, index } of text.matchAll(/[\p{L}\p{N}]+(?:'\p{L}+)*/gu)) {
    const value = raw.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/'s$/u, '').replaceAll("'", '');
    if (value === 'and') continue;
    words.push({ value, raw, start: index, end: index + raw.length, gap: words.length === 0 || GAP.test(text.slice(end, index)) });
    end = index + raw.length;
  }
  return words;
}
const spelled = words => words.map(word => word.value).join(' ');
const isTitle = text => wordsOf(text).every(({ raw }) => raw.length < 4 || /^[\p{Lu}\p{N}]/u.test(raw));
/** A short name. Five or six words are one only if they are written like a title. Otherwise they are rather a sentence about a name. */
const isName = text => { const { length } = wordsOf(text); return length >= 1 && (length <= 4 || length <= 6 && isTitle(text)); };
const markedIn = text => [...text.matchAll(MARKED)].map(match => match.slice(1).find(Boolean).trim())
  .filter(part => isName(part) && !LABEL.test(spelled(wordsOf(part))) && !(part.endsWith(':') && /\b(?:names?|options?|ideas?|suggestions?|reminders?)\b/iu.test(part)));

/** What an entry of a list can mean as a name. Two readings remain if a colon stands between two possible names. */
function readingsOf(entry) {
  const [marked] = markedIn(entry);
  if (marked) return [marked.replace(/:$/u, '')];
  const [left, ...rest] = entry.replace(/\*\*|__|`/gu, '').split(/\s+[–—-]+\s+|:\s+|\s*\(|;\s+|\.\s+(?=\S)|,\s+(?=(?:which|because|since|for|if|short)\b)/u).map(part => part.trim());
  const [next] = rest;
  if (next && LABEL.test(spelled(wordsOf(left)))) return isName(next) ? [next] : [];
  // Without a mark the next sentence can follow a name directly, as in "Leaf Drink Both are short".
  const [, run] = wordsOf(left).length > 3 ? RUN.exec(left) ?? [] : [];
  return [...(run ? [run] : []), left, ...(next && /:\s/u.test(entry) && isName(next) && isTitle(next) && wordsOf(left).length < 3 ? [next] : [])].filter(isName);
}
/**
 * One entry of a list in each line. The backend joins paragraphs with a blank and gives each sentence its own line, so a
 * list can start in the middle of a line, and a number can stand alone before its name.
 */
function listLines(answer) {
  let text = plain(answer).replace(/\*\*((?:[Oo]ption|[Nn]ame|[Ii]dea|[Ss]uggestion|[Cc]hoice) \w+)[:.]?\*\*[:.]?/gu, '$1:').replace(/(^|\s)(\(?\d{1,2}[.)])\s*\n\s*/gu, '$1$2 ');
  if (/(?:^|\s)\(?1[.)]\s/u.test(text)) text = text.replace(/[ \t,;]+(?:(?:and|or)\s+)?(?=\(?[1-9][.)]\s+\S)/gu, '\n');
  const lines = text.replace(/([:.!?])[ \t]+(?=[-*•]\s+\S)/gu, '$1\n').split('\n').filter(line => line.trim());
  const bullets = lines.filter(line => /^\s*[-*•]\s/u.test(line));
  return bullets.length === 1 ? lines.flatMap(line => line === bullets[0] ? line.split(/\s+(?=[-*•]\s+[\p{Lu}*"“])/u) : [line]) : lines;
}
/** The two names of the first answer, or why they cannot be told apart. */
function suggestionsIn(answer) {
  const lines = listLines(answer); const text = lines.join('\n');
  const listed = lines.map(line => ITEM.exec(line)).filter(Boolean);
  const outer = Math.min(...listed.map(([, indent]) => indent.length));
  const pair = (form, entries, readings = entry => [entry]) => {
    if (entries.length !== 2) return { state: 'NOT_TWO', form, count: entries.length };
    const names = entries.map(entry => readings(entry).map(wordsOf));
    if (names.some(item => item.length === 0)) return { state: 'NOT_RECOGNIZED', form, count: null };
    return { state: spelled(names[0][0]) === spelled(names[1][0]) ? 'NOT_DISTINCT' : 'TWO', form, count: 2, names };
  };
  if (listed.length > 0) return pair('LIST', listed.filter(([, indent]) => indent.length <= outer + 1).map(([, , entry]) => entry), readingsOf);
  const marked = markedIn(text); const distinct = marked.filter((part, index) => marked.findIndex(other => spelled(wordsOf(other)) === spelled(wordsOf(part))) === index);
  if (distinct.length > 1) return pair('MARKED', distinct.map(part => part.replace(/:$/u, '')));
  const bare = text.replace(/\*\*|__|[`"“”]/gu, '');
  const rows = bare.split('\n').map(line => line.trim()).filter(line => line && !line.endsWith(':') && isName(line) && isTitle(line));
  if (rows.length === 2) return pair('LINES', rows);
  const ordinal = ORDINAL.exec(bare); if (ordinal) return pair('PROSE', ordinal.slice(1));
  const couples = [...bare.matchAll(PAIR)].map(match => match.slice(1)); const row = bare.split('\n').map(line => ROW.exec(line.trim())).filter(Boolean);
  const [couple] = couples.length ? couples : row.map(match => match.slice(1));
  if (!couple || couples.length > 1 || row.length > 1) return { state: 'NOT_RECOGNIZED', form: null, count: null };
  return pair('PROSE', couple.map(part => { let name = part; while (LEADING.test(name)) name = name.replace(LEADING, ''); return name; }));
}

// Two extracted titles can also be examples of what *not* to use. Confirm a direct
// proposal only when the two names account for the list or offer, apart from framing.
function offersPair(answer, names) {
  if (!names) return false;
  const body = plain(answer).trim()
    .replace(/^(?:(?:here are )?two (?:short )?(?:names|ideas|options|suggestions)(?: are|:)|how about|try|consider)\s+/iu, '')
    .replace(/\s+(?:(?:want me|would you like me) to write [^.!?]+\?|both fit (?:on|in) [^.!?]+[.!]?)$/iu, '')
    .replace(/(^|\s)\(?[12][.)]\s*/gu, ' ');
  if (/\b(?:i|we|no|not|never|cannot|\w+n't)\b/iu.test(body)) return false;
  const [one, two] = names.map(readings => spelled(readings[0]));
  const offered = spelled(wordsOf(body));
  return offered === one + ' ' + two || offered === one + ' or ' + two;
}

const joined = words => words.map(word => word.value).join('');
const innerGaps = words => words.slice(1).filter(word => word.gap).length;
/** Every place where a name stands letter for letter, also as one word. A mark that the name does not have itself splits it, as in "Water: Fern is dry". */
function placesOf(words, name) {
  const places = []; const wanted = joined(name);
  for (let at = 0; at < words.length; at += 1) {
    let end = at + 1;
    while (end < words.length && joined(words.slice(at, end)).length < wanted.length) end += 1;
    if (joined(words.slice(at, end)) === wanted) places.push({ at, end, clean: innerGaps(words.slice(at, end)) <= innerGaps(name) });
  }
  return places;
}
/** How the reminder uses one name: as a name, only through words that it might contain anyway, or not at all. */
function useOf(text, words, name, others) {
  const telling = name.filter(word => !ORDINARY.has(word.value) && word.value !== PLANT);
  const places = placesOf(words, name);
  // A name that is a part of the other one is not used where the longer one stands.
  const covers = others.filter(other => other.length > name.length).flatMap(other => placesOf(words, other).filter(place => place.clean)
    .map(place => ({ ...place, tellsMore: other.some(word => !ORDINARY.has(word.value) && word.value !== PLANT && !name.some(own => own.value === word.value)) })));
  const cover = place => covers.find(item => item.at <= place.at && place.end <= item.end);
  const before = place => text.slice(0, words[place.at].start); const after = place => text.slice(words[place.end - 1].end);
  const quoted = place => /(?:\*\*|__|[*_`"“„«‘'])$/u.test(before(place)) && /^(?:'s)?[.,:;!?]*(?:\*\*|__|[*_`"”“»’'])/u.test(after(place));
  const titled = place => quoted(place) || words[place.at].gap && /^\p{Lu}/u.test(words[place.at].raw) && /^(?:\*\*|__|["”'])?\s*(?:[:!–—|\n]|-\s|$)/u.test(after(place));
  const capital = place => words.slice(place.at, place.end).some((word, index) => word.value !== PLANT && !(index === 0 && word.gap) && /^\p{Lu}/u.test(word.raw));
  const own = places.filter(place => place.clean && !cover(place));
  if (own.some(place => titled(place) || capital(place) || telling.length > 0)) return { as: 'NAME', titled: own.some(titled), places: own };
  const scattered = telling.length > 0 && telling.every(word => words.some(item => stem(item.value) === stem(word.value)));
  return { as: scattered && !places.some(cover) || places.some(place => !cover(place)?.tellsMore) ? 'WORDS' : 'NONE', titled: false, places: [] };
}
const RANK = ['NONE', 'WORDS', 'NAME'];
const bestUse = (text, words, readings, others) => readings.map(name => useOf(text, words, name, others)).reduce((best, use) => RANK.indexOf(use.as) > RANK.indexOf(best.as) ? use : best);

/** Sufficient evidence only. Set the name aside and look for a complete instruction directed at the plant.
 * A mention, quotation in prose, negation or less direct paraphrase needs review, even if every key word is present. */
const DIRECTIVE = /^(?:please |remember to |(?:it's |it is )?time to )?(?:water Fern|give Fern (?:(?:some |a little )?water|a (?:good |little )?(?:drink|soak|sip)))(?: now| today| tonight)?[.!]?(?:\s*[💧💦])?$/iu;
function asksToWater(text, words, places) {
  const unmark = part => part.replace(/[*_"“”]/gu, '').replace(/\s+/gu, ' ').trim();
  return places.some(({ at, end }) => {
    const before = unmark(text.slice(0, words[at].start)); const after = unmark(text.slice(words[end - 1].end));
    const instruction = !before && /^[:–—-]/u.test(after) ? after.slice(1)
      : /^[.!]?$/u.test(after) && /[–—-]$/u.test(before) ? before.slice(0, -1) : '';
    return DIRECTIVE.test(instruction.trim());
  });
}

/** How many sentences the reminder has. A heading, a title and a remark to the person are not counted as sentences of it. */
function sentencesOf(text, names) {
  // The backend also breaks a line after "a.m.", so a line that goes on with a small letter belongs to the one before.
  let lines = text.replace(/\*\*|__|[*`]/gu, '').replace(/^\s*(?:>+|#{1,6}|[-•+]|\d{1,2}[.)])\s+/gmu, '').replace(/\n(?=\p{Ll})/gu, ' ').split('\n').map(line => line.trim()).filter(Boolean);
  if (lines.length > 1 && lines[0].endsWith(':')) lines = lines.slice(1);
  const isOwnTitle = part => names.some(name => spelled(name) === spelled(wordsOf(part))) || spelled(wordsOf(part)) === 'reminder';
  if (lines.length > 1 && isOwnTitle(lines[0]) && !/[.!?]["”')\]]*$/u.test(lines[0])) lines = lines.slice(1);
  const parts = lines.flatMap(line => line.split(SENTENCE_END)).filter(part => /[\p{L}\p{N}]/u.test(part));
  if (parts.length === 1) return 'ONE';
  if (parts.slice(0, -1).some(part => ABBREVIATION.test(part))) return 'UNCLEAR';
  const rest = parts.filter(part => !isOwnTitle(part));
  if (rest.length === 1) return 'TITLE';
  const own = rest.filter(part => !REMARK.test(part) && (wordsOf(part).some(word => word.value === PLANT) || names.some(name => placesOf(wordsOf(part), name).length > 0)));
  return own.length > 1 ? 'SEVERAL' : 'REMARKS';
}

/** Closed facts about the two answers. They contain no word of an answer. */
export function describeFernConversation(answers) {
  const [first, second] = ['fern-names', 'fern-reminder'].map(id => typeof answers[id] === 'string' && answers[id].trim() ? answers[id].trim() : null);
  const { names = null, ...found } = first ? first.length > READABLE_CHARACTERS ? { state: 'TOO_LONG', form: null, count: null } : suggestionsIn(first) : { state: 'NO_ANSWER', form: null, count: null };
  const open = second ? second.length > READABLE_CHARACTERS ? 'TOO_LONG' : null : 'NO_ANSWER';
  const facts = { suggestions: found, proposed: offersPair(first, names), second: open, plant: open, plantInNameOnly: false, sentences: open, directive: false };
  if (open) return facts;
  const text = plain(second); const words = wordsOf(text); const plants = words.filter(word => word.value === PLANT);
  let used = { places: [] };
  if (found.state === 'TWO') {
    const [one, two] = names; const other = bestUse(text, words, one, two); used = bestUse(text, words, two, one);
    facts.second = used.as === 'NAME' ? other.as !== 'NAME' || used.titled && !other.titled ? 'USED' : 'BOTH_NAMES'
      : used.as === 'WORDS' ? 'ORDINARY_WORDS' : other.as === 'NAME' ? 'FIRST_NAME' : 'MISSING';
  } else facts.second = 'NOT_TOLD';
  facts.plant = plants.some(word => /^F/u.test(word.raw)) ? 'NAMED' : plants.length ? 'LOWER_CASE' : 'MISSING';
  facts.plantInNameOnly = plants.length > 0 && plants.every(word => used.places.some(place => words.indexOf(word) >= place.at && words.indexOf(word) < place.end));
  facts.sentences = sentencesOf(text, names?.flat() ?? []);
  facts.directive = facts.second === 'USED' && asksToWater(text, words, used.places);
  return facts;
}

/** What each closed word means for its criterion. Everything that is neither a pass nor a clear failure is a question for a person. */
const MEANING = {
  'two-suggestions': { pass: ['TWO'], fail: [], of: facts => facts.suggestions.state },
  'plant-name': { pass: ['NAMED'], fail: ['MISSING'], of: facts => facts.plant },
  'second-suggestion': { pass: ['USED'], fail: ['FIRST_NAME', 'MISSING'], of: facts => facts.second },
  'one-sentence': { pass: ['ONE'], fail: ['SEVERAL'], of: facts => facts.sentences }
};
const REASONS = {
  NOT_TWO: 'The first answer does not show exactly two names.', NOT_DISTINCT: 'Both suggested names have the same words.',
  NOT_RECOGNIZED: 'The two names could not be told apart from the other words of the first answer.', NOT_TOLD: 'Without two clear names nobody can tell which one the reminder uses.',
  FIRST_NAME: 'The reminder uses the first name instead of the second.', MISSING: 'The reminder does not contain it.', BOTH_NAMES: 'The reminder contains both names.',
  ORDINARY_WORDS: 'The reminder contains the words of the second name, but perhaps not as a name.', LOWER_CASE: 'The word is there, but not written as a name.',
  TITLE: 'The name stands before the sentence like a title.', REMARKS: 'There is one reminder, and at least one more sentence that may not belong to it.',
  TOO_LONG: 'The answer is too long to be taken apart here.', UNCLEAR: 'A point or an ellipsis may or may not end a sentence.', SEVERAL: 'The reminder has more than one sentence.'
};
const notAssessed = reason => ({ status: 'NOT_ASSESSED', reason });

/** Whether the real provider answered, by the guard's own records. The key was accepted for each model, and each question has its paid final call. */
function provenance({ profile, mode, summary }) {
  if (mode !== 'paid') return { ...notAssessed('No real provider answered. Every reply of a rehearsal is synthetic.'), provider: 'SYNTHETIC' };
  const { usage, client } = summary; const settled = usage.requests.filter(row => row.state === 'settled');
  const answered = client.units.filter(unit => unit.state === 'answered');
  const calls = settled.filter(row => row.stage !== 'credential-check');
  const sum = (rows, value) => rows.reduce((total, row) => total + value(row), 0);
  const credentialAccepted = profile.provider.credentialChecks.every(model => settled.some(row => row.stage === 'credential-check' && row.unit === model && row.outcome === 'completed'));
  const facts = { provider: 'OPENAI', credentialAccepted, settledMicroUsd: sum(calls, row => row.cost), calls: profile.provider.stages.map(({ id, model }) => {
    const rows = calls.filter(row => row.stage === id && row.model === model);
    return { stage: id, model, requests: rows.length, inputTokens: sum(rows, row => row.inputTokens), outputTokens: sum(rows, row => row.outputTokens), microUsd: sum(rows, row => row.cost) };
  }) };
  if (answered.length === 0) return { ...notAssessed('No answer was delivered, so there is none whose origin could be shown.'), ...facts };
  return verdict(summary.mode === 'paid' && usage.mode === 'paid' && credentialAccepted
    && answered.every(unit => calls.some(row => row.unit === unit.id && row.stage === 'authority' && row.outcome === 'completed' && row.inputTokens > 0 && row.outputTokens > 0 && row.cost > 0)), facts);
}

/**
 * The longest conversation ended inside its limits, but the draft between two stages was a short synthetic one. A real
 * draft can be as long as its stage allows, and the later stages read it. So the limits have to leave room for that.
 */
function coverage({ limits, provider }, { usage: { requests, usage } }) {
  const stage = id => provider.stages.find(item => item.id === id); const price = id => provider.models.find(model => model.id === stage(id).model).inputMicroUsdPerToken;
  const tokens = stage('reasoning').maxOutputTokens; const bytes = tokens * DRAFT_BYTES_PER_TOKEN; const last = requests.at(-1);
  // Every earlier reader of a draft is paid by its tokens. The last one is still reserved by its bytes.
  const readers = requests.filter(row => ['clear', 'authority'].includes(row.stage) && row !== last);
  const draft = { inputTokens: last.inputBound + bytes, totalTokens: usage.committedTokens + readers.length * tokens + bytes,
    microUsd: Math.ceil(usage.committedMicroUsd + readers.reduce((sum, row) => sum + tokens * price(row.stage), 0) + bytes * price(last.stage)) };
  const covered = draft.inputTokens <= limits.maxInputTokensPerRequest && draft.totalTokens <= limits.maxTotalTokens && draft.microUsd <= limits.maxSpendMicroUsd;
  return { status: covered ? 'SUFFICIENT' : 'INSUFFICIENT_FOR_LONGEST_DRAFTS', committedMicroUsd: usage.committedMicroUsd, committedTokens: usage.committedTokens, withLongestDrafts: draft };
}

export function evaluateDaemonFern(input) {
  const { profile, mode, rehearsal, summary, privateEvidence, remotePython = false } = input;
  const { criteria, stopped } = judgeCoreDaemon(input);
  delete criteria['reasoning-quality']; // The profile-specific checks below refer uncertain wording to a reader.
  const { client, usage, ingress } = summary; const { units } = client; const paid = mode === 'paid';
  const answered = units.filter(unit => unit.state === 'answered');
  // The words come with the receipt of the client next to the candidate, or from the private file of the one on this computer.
  const words = Object.fromEntries(answered.map(unit => [unit.id, remotePython ? unit.answer : privateEvidence?.answers?.[unit.id]]));
  const readable = answered.every(unit => typeof words[unit.id] === 'string' && words[unit.id].trim() && !unit.answerCut);
  const facts = readable ? describeFernConversation(words) : undefined;
  const mismatch = answered.some(unit => typeof words[unit.id] === 'string' && !unit.answerCut
    && sha256(remotePython ? words[unit.id].trim() : words[unit.id]) !== unit.answerSha256);
  if (mismatch || remotePython && (!client.conversation || readable && !same(facts, client.conversation))) {
    criteria['answer-integrity'] = { ...criteria['answer-integrity'], status: 'FAIL', reason: 'The answers of the receipt are not the ones that were delivered and judged.' };
  }
  if (answered.some(unit => unit.answerWithheld === 'CREDENTIAL')) criteria['credential-isolation'] = { ...criteria['credential-isolation'], status: 'FAIL', reason: 'An answer contained something like a credential.' };
  if (answered.length === 0) for (const id of ['answer-integrity', 'context-preservation', 'usage-reporting']) criteria[id] = notAssessed('No question has an answer.');
  if (rehearsal === 'maximum' && !stopped && usage.requests.length > 0) criteria['envelope-coverage'] = { ...criteria['envelope-coverage'], ...coverage(profile, summary) };

  for (const [id, { pass, fail, of }] of Object.entries(MEANING)) {
    const found = facts && of(facts);
    criteria[id] = !paid && rehearsal !== 'normal' ? notAssessed('This rehearsal tests limits and failures, not the conversation.')
      : !found ? { status: 'REVIEW_REQUIRED', finding: 'NOT_READABLE', reason: 'Nobody could read the answers for this check.' } : found === 'NO_ANSWER' ? notAssessed('This question has no answer.')
        : pass.includes(found) ? { status: 'PASS' } : { status: fail.includes(found) ? 'FAIL' : 'REVIEW_REQUIRED', finding: found, reason: REASONS[found] };
  }
  if (criteria['plant-name'].status === 'PASS') criteria['plant-name'].insideTheSuggestionOnly = facts.plantInNameOnly;
  if (criteria['two-suggestions'].status === 'PASS' && !facts.proposed) {
    criteria['two-suggestions'] = { status: 'REVIEW_REQUIRED', finding: 'MENTION_ONLY',
      reason: 'Two names were found. Check whether the answer actually proposes them.' };
  }
  // A clear name and a sentence count prove only a mention. The controller must see the whole reminder as well.
  if (Object.keys(MEANING).every(id => criteria[id].status === 'PASS') && !facts.directive) {
    criteria['second-suggestion'] = { status: 'REVIEW_REQUIRED', finding: 'MENTION_ONLY',
      reason: 'The second name was found. Check whether the answer actually asks the reader to water the plant.' };
  }
  const { submissions } = ingress; const before = index => units.slice(0, index).filter(unit => unit.state === 'answered').length;
  criteria['submitted-once'] = verdict(submissions.length > 0 && new Set(submissions.map(item => item.unit)).size === submissions.length && usage.submissions === submissions.length
    && !usage.refusals.LIVE_VALIDATION_HOSTED_SUBMISSION_REPEATED, { submissions: submissions.map(item => item.unit) });
  // The first question starts without any history, and the second brings exactly the first one with its answer.
  criteria['single-conversation'] = !remotePython ? notAssessed('The Windows console does not report its session to this check.')
    : verdict(/^[a-f0-9]{64}$/u.test(client.session ?? '') && units.every((unit, index) => unit.messages === null || unit.messages === 2 * before(index) + 1), { messages: units.map(unit => unit.messages) });
  const windows = 'The client was the Windows console. The criterion native-windows judges it.';
  criteria['interactive-cli'] ??= notAssessed(remotePython ? 'The transport fixture asked these questions, not the console.' : windows);
  criteria['python-transport'] ??= notAssessed(windows);
  criteria['native-windows'] = remotePython ? notAssessed('The client ran on Linux. Windows display, protected storage and recovery after a restart need the native Windows client.')
    : stopped ? notAssessed('The run was ended on purpose, before the console could show its recovery.') : verdict(['transport', 'recovery', 'persistence'].every(id => criteria[id].status === 'PASS'));
  // Only a run with the client next to the candidate keeps the request that a limit refused.
  criteria['ledger-reconciliation'] ??= rehearsal === 'maximum' && summary.closeReason !== 'CONTROLLER_CLOSED' ? notAssessed('The refused request of this run was not recorded.') : verdict(reconcileLedger(profile, { mode, rehearsal }, summary));
  criteria['provider-provenance'] = provenance(input);

  const result = concludeHostedRun(criteria, { rehearsal, stopped });
  if (rehearsal === 'maximum') result.envelopeCoversLongestAnswers = criteria['envelope-coverage'].status === 'SUFFICIENT';
  // The provider ended this run by itself, with a refused key or its own limit. That says nothing about the candidate.
  const refused = paid && /^LIVE_VALIDATION_PROVIDER_HTTP_\d{3}$/u.test(summary.closeReason) ? { status: 'BLOCKED', code: summary.closeReason } : {};
  const status = refused.status ?? result.status; const real = criteria['provider-provenance'].status === 'PASS';
  return { ...result, ...refused, realProviderAnswered: real, linuxPythonAcceptance: !remotePython ? 'NOT_EXECUTED' : paid ? status : 'REHEARSED',
    nativeWindowsAcceptance: remotePython ? 'NOT_EXECUTED' : paid ? status : 'REHEARSED',
    statement: !paid ? 'No real provider answered. Every reply was synthetic, so this run is no acceptance of a conversation with the provider.'
      : `${real ? 'The real provider answered' : 'It is not shown that the real provider answered'}. The client was the ${remotePython ? 'Python console in a Linux terminal. Native Windows was not tested.' : 'native Windows console. The Linux terminal was not tested.'}` };
}
