import { normalizeGamingRegistryEdition } from "@shared/gaming/gamingGameRegistry.js";
import { gamingLexicalTokens } from "@shared/gaming/gamingRetrievalPolicy.js";

/*
 * Which words of a player's message may reach a search provider.
 *
 * Nothing leaves by default. A word leaves only when the player and the frontend both use it: the player in the place of
 * a thing that is asked about, the frontend as what its topic is about. A frontend that names one private word is not
 * believed in the others, and then nothing leaves. The frontend can still search itself.
 * The rule reads the function words of English, a closed class. It holds no list of private words. So it cannot tell one
 * case: an ordinary private word that the player asks about and the frontend makes its topic, as in "copper gate epilepsy".
 */
const words = (text: string): ReadonlySet<string> => new Set(text.split(" "));
const ARTICLE = words("the a an this that these those which what each every any some no another many much more most all few several");
const POSSESSIVE = words("my our mine ours");
const SUBJECT = words("i you we he she it they");
const AUXILIARY = words("am is are was were be been being do does did can could will would shall should may might must have has had cannot can't couldn't won't wouldn't shouldn't don't doesn't didn't isn't aren't wasn't weren't haven't hasn't hadn't");
const QUESTION_WORD = words("how what which who whose where when why");
const PREPOSITION = words("in at on near from with by as for of like via to into onto through past against about across around along among between beyond over under behind above below inside outside off out up down versus vs than toward towards per within throughout");
/** Begins a clause that tells the circumstances of a question. */
const SUBORDINATE = words("because since while when if after before until till unless without during although though whenever whereas whether so who whom whose");
const COORDINATE = words("and or but nor yet plus");
const OTHER = words("both your his her its their me him us them myself yourself himself herself itself ourselves themselves someone somebody anyone anybody everyone everybody nobody something anything everything nothing there here one ones not never only just also too very still already again now then ever even really actually exactly please maybe yes no ok okay well lol btw anyway hi hey hello thanks thank need want help tell explain show describe list give recommend suggest find compare include cover good i'm i've i'd i'll you're you've you'll we're we've we'll he's she's it's they're they've they'll that's what's who's there's here's how's where's let's im ive");
const FUNCTION_WORDS = [ARTICLE, POSSESSIVE, SUBJECT, AUXILIARY, QUESTION_WORD, PREPOSITION, SUBORDINATE, COORDINATE, OTHER];
/** What follows is the name of somebody, an account or a secret. */
const NAMES_NEXT = /^(?:pass(?:word|code)|pin|log|login|user(?:name)?|account|gamertag|session|token|name|named|called|dr|mr|mrs|ms|prof|years?)$/u;

const VERB = "(?:am|is|are|was|were|do|does|did|can|could|will|would|should|has|have)";
const PRONOUN = "(?:i|you|we|he|she|it|they|there|this|that|these|those)";
const INTRODUCED = String.raw`(?:^|[,:;–—-]\s+)\W*(?:please\s+)?`;
/** Where a sentence starts to ask: at the word order of a question ("how do I"), or at a request at its beginning or after
 * an introduction. A statement that only holds "how to ..." or "what she did that night" asks nothing. */
const QUESTION = new RegExp(String.raw`\b(?=(?:how|what|which|who|whose|where|when|why)\s+(?:\p{L}+\s+){0,3}${VERB}\s+(?:i|you|we|he|she|it|they)\b)|^\W*(?=(?:what|where|how|who)'s\s+the\b)`
  + String.raw`|${INTRODUCED}(?=${VERB}\s+${PRONOUN}\b|(?:tell\s+(?:me|us)|explain|show|describe|list|give|compare|recommend|suggest|find|plan|include|cover)\b)`, "iu");
/** Before a question mark, the first word is enough: "can the game run offline?". Not so in "What a day", "Can't sleep" or "Where I live". */
const ASKED = new RegExp(String.raw`${INTRODUCED}(?=(?:how|what|which|who|whose|where|why)\b(?!'|\s+(?:an?|my|our|${PRONOUN})\b)|when\s+(?:exactly\s+)?${VERB}\b`
  + String.raw`|(?:can|could|should|would|will|do|does|is|are|has)\b(?!'|\s+(?:not|be|been|have|never|love|like)\b))`, "iu");
const ASKS_ON = /^\W*(?:(?:and|or|so|then|but|also)\s+)?(?:how|what|which|who|whose|where|when|why|can|could|should|would|will|do|does|did|is|are)\b/iu;
/** "how do I ___", "how I can ___", "I want to ___": the next word is what the player does. */
const ACTION_NEXT = /(?:^|\s)(?:(?:i|you|we|he|she|it|they)(?: (?:can|could|should|would|will|may|might|must|cannot|\p{L}+n't))?|(?:how|need|want|have) to)(?: (?:also|still|even|ever|never|not|just|really|actually|exactly))*$/u;

interface Word { key: string; capital: boolean; first: boolean; command?: boolean; link?: boolean }
/** Content words that stand together, and the function words before them. */
interface Phrase { lead: string[]; words: Word[] }
interface Clause { asked: boolean; label?: boolean; phrases: Phrase[] }

/** Tokens with a digit, a sign or a capital inside are numbers, addresses, codes and handles. They never become a word. */
function readPhrases(clause: string): Phrase[] {
  const phrases: Phrase[] = [];
  let lead: string[] = [], run: Word[] = [], first = true;
  const close = (): void => {
    const links: string[] = [];
    while (run.at(-1)?.link) links.unshift(run.pop()!.key);
    if (run.length) { phrases.push({ lead, words: run }); lead = []; run = []; }
    lead.push(...links);
  };
  for (const raw of clause.replace(/(?<=^|\s)['"“](?=\p{L}{2})|(?<=\p{L}{2}[.,?!]?)['"”](?=\s|$|[.,?!])/gu, ' " ').split(/\s+/u)) {
    if (raw === '"') { close(); continue; }
    const token = raw.replace(/^[^\p{L}\p{N}@#/\\~]+|[^\p{L}\p{N}]+$/gu, "");
    // A command such as "/sit" and a list such as "str/dex/faith" belong to the game, "/home/orlin" does not.
    for (const part of /^(?:\/\p{L}+|\p{L}+(?:\/\p{L}+)+)$/u.test(token) ? token.split("/") : [token]) {
      if (!part) continue;
      const key = part.toLowerCase(), last = run.at(-1), capital = /^\p{Lu}/u.test(part) && key !== "i";
      if (!/^\p{L}+(?:['-]\p{L}+)*$/u.test(part) || /\p{Ll}\p{Lu}/u.test(part)) { close(); lead.push("#"); }
      // "Rivers of Blood", "Vow of the Disciple" and "Pay 'n' Spray" are one name each.
      else if (last?.capital && /^(?:of|n)$/u.test(key) || last?.key === "of" && key === "the") run.push({ key, capital: true, first, link: true });
      else if (FUNCTION_WORDS.some(group => group.has(key)) && !(capital && last?.capital)) { close(); lead.push(key); }
      else run.push({ key, capital, first, command: token.startsWith("/") });
      first = false;
    }
  }
  close();
  return lead.length ? [...phrases, { lead, words: [] }] : phrases;
}

const holdsWords = (text: string): boolean => /[\p{L}\p{N}]/u.test(text);
const splitClauses = (text: string): string[] => text.split(/[,;:()[\]–—]+(?=\s|$)\s*|[()[\]]|\s-+\s/u).filter(holdsWords);

/** "The copper gate: how do I open it?" asks about the gate. "I am ill, can I turn it off?" does not ask about the illness. */
function isLabel(clause: Clause, next?: Clause): boolean {
  return !clause.asked && next?.asked === true && next.phrases.some(phrase => phrase.lead.includes("it"))
    && !clause.phrases.some(phrase => phrase.lead.some(key => /^(?:i|we|my|our|me|us)(?:'\p{L}+)?$/u.test(key)));
}

/** Split the message into clauses, and mark those that ask. A message of a single sentence asks as well. */
function readClauses(message: string): Clause[] {
  const sentences = message.split(/(?<=[.!?]["')]?)(?<!\b(?:Dr|Mr|Mrs|Ms|St|Prof)\.)\s+|[\r\n]+/u).filter(holdsWords);
  return sentences.flatMap(sentence => {
    const mark = /\?\W*$/u.test(sentence);
    const starts = [QUESTION, ...(mark ? [ASKED] : [])].flatMap(pattern => { const start = pattern.exec(sentence); return start ? [start.index + start[0].length] : []; });
    const from = starts.length ? Math.min(...starts)
      : mark || sentences.length === 1 ? Math.max(sentence.search(/\b(?:how|what|which|who|whose|where|when|why)\b/iu), 0) : sentence.length;
    const read: Clause[] = [...splitClauses(sentence.slice(0, from)).map(clause => ({ asked: false, phrases: readPhrases(clause) })),
      ...splitClauses(sentence.slice(from)).map((clause, index) => ({ asked: !index || ASKS_ON.test(clause), phrases: readPhrases(clause) }))];
    return read.map((clause, index) => isLabel(clause, read[index + 1]) ? { ...clause, asked: true, label: true } : clause);
  });
}

interface Names { isName: (word: Word) => boolean; isKnownName: (word: Word) => boolean }
/** Tells names from ordinary words by the capital letters of whoever sets them inside a sentence. An unknown word may be a name. */
function nameReader(player: readonly Word[], frontend: readonly Word[], title: ReadonlySet<string>): Names {
  const capital = (list: readonly Word[]) => list.filter(word => word.capital && !word.first && !word.link).map(word => word.key);
  const plain = (list: readonly Word[]) => list.filter(word => !word.capital).map(word => word.key);
  const cased = capital(player).length > 0;
  const known = new Set(capital(cased ? player : frontend));
  const ordinary = new Set([...(cased ? plain(player) : []), ...(frontend.some(word => word.capital) ? plain(frontend) : [])]);
  const isKnownName = (word: Word) => !word.link && !title.has(word.key) && known.has(word.key);
  return { isKnownName, isName: word => isKnownName(word) || !word.link && !word.command && !title.has(word.key) && !ordinary.has(word.key) };
}

const singular = (word: string): string => word.replace(/(?<=\p{L}{3})s$/u, "");
/** Capital letters tell nothing in a text that has no others. */
const readable = (text: string): string => (text === text.toUpperCase() ? text.toLowerCase() : text).normalize("NFKC").replace(/[’‘´`]/gu, "'");
const lastIndex = (lead: readonly string[], test: (key: string, index: number) => boolean): number => lead.map(test).lastIndexOf(true);

/** A topic says first what it is about. The circumstances follow: "Volcano Manor while the baby sleeps", "raids on hospital wifi". */
function topicHead(hint: string): Word[] {
  const topic = readPhrases(readable(hint)).flatMap(phrase =>
    [...phrase.lead.map((key): Word => ({ key, capital: false, first: false, link: true })), ...phrase.words]);
  const end = topic.findIndex((word, index) => index > 0 && word.link && (SUBORDINATE.has(word.key) || PREPOSITION.has(word.key) && word.key !== "of")
    && !(word.key === "to" && QUESTION_WORD.has(topic[index - 1].key)));
  return topic.slice(0, end < 0 ? undefined : end);
}

/** The names that a topic is about stand at its beginning: "Garchomp nature". */
function topicSubject(topic: readonly Word[], phrases: readonly Phrase[], isName: Names["isName"]): string[] {
  const present = new Set(phrases.flatMap(phrase => phrase.words.map(word => singular(word.key))));
  const actions = new Set(phrases.filter(phrase => ACTION_NEXT.test(phrase.lead.join(" "))).map(phrase => phrase.words[0]?.key));
  const end = topic.findIndex(word => word.link ? !/^(?:of|the|and|or|vs|n)$/u.test(word.key)
    : !isName(word) || !present.has(singular(word.key)) || actions.has(word.key));
  return topic.slice(0, end < 0 ? undefined : end).map(word => singular(word.key));
}

/** "my shield" and "my wife", "Priya and I", "the woman I live with", "the sword of my brother", "I am Orlin", "my nickname is Orlin" */
function belongsToPlayer(clause: Clause, index: number, holdsName: boolean): boolean {
  const { lead } = clause.phrases[index], text = lead.join(" "), next = clause.phrases[index + 1]?.lead.join(" ") ?? "";
  const place = lastIndex(lead, key => PREPOSITION.has(key));
  return !(place >= 0 && ARTICLE.has(lead.at(-1)!)) && /^(?:and|or) (?:i|me|myself|my)\b/u.test(next) || /\b(?:i|me|myself|us) and\b/u.test(text)
    || /^(?:of|like) (?:my|our|mine|me|us)\b|^(?:i|we)$/u.test(next) || index > 0 && /^(?:i|we)$/u.test(text)
    || holdsName && /\b(?:i am|i'm|im|we are|we're|this is|it's)(?: the| an?)?$/u.test(text)
    || lead.at(-1) === "is" && clause.phrases[index - 1]?.lead.some(key => POSSESSIVE.has(key)) === true
    || lead.slice(place + 1).some(key => POSSESSIVE.has(key));
}

interface Reading extends Names { title: ReadonlySet<string>; subject: ReadonlySet<string>; keywords: boolean }

/** The words of a clause that may be private, by the place where they stand. */
function privateWords(clause: Clause, before: Clause | undefined, next: Clause | undefined, { isName, isKnownName, title, subject, keywords }: Reading): Word[] {
  // "Spectral Walk: what does it do?"
  const asksWhatItIs = clause.label === true && next!.phrases.some(phrase => /\b(?:do|does|did|is|are|was|were) it\b/u.test(phrase.lead.join(" ")));
  // "We, the Broken Kettles, recruit again"
  const apposition = !clause.asked && before?.phrases.length === 1 && !before.phrases[0].words.length && /^(?:i|we|us|me)$/u.test(before.phrases[0].lead.join(" "));
  let aside = false, nameNext = false, acts = false;
  return clause.phrases.flatMap(({ lead, words: run }, index) => {
    const text = lead.join(" "), last = lead.at(-1) ?? "", names = run.map(isName);
    const asks = lastIndex(lead, (key, i) => QUESTION_WORD.has(key) && (AUXILIARY.has(lead[i + 1]) || i > 0 && COORDINATE.has(lead[i - 1])));
    if (index && asks >= 0) aside = nameNext = false;
    aside ||= lead.some((key, i) => SUBORDINATE.has(key) && i > asks && (index + i > 0 || !clause.asked));
    const placed = lead.some(key => PREPOSITION.has(key)), article = ARTICLE.has(last), action = ACTION_NEXT.test(text);
    const whole = run.every((word, i) => names[i] || word.link || title.has(word.key));
    const mine = apposition || belongsToPlayer(clause, index, names.includes(true));
    const askedAbout = asksWhatItIs || clause.asked && !clause.label && /\b(?:what|how|where|when) (?:do|does|did|is|are|was|were)$/u.test(text);
    acts = names[0] && !placed && !article && !action && !askedAbout && !keywords && (!COORDINATE.has(last) || acts);
    // A name that acts, a name alone in its clause as in a signature or a call, and "on the Contoso laptop"
    const person = acts || !askedAbout && clause.phrases.length === 1 && !lead.length && whole && (!clause.asked || clause.label === true)
      || !whole && /\b(?:on|from) (?:the|an?)$/u.test(text);
    return run.filter((word, i) => {
      if (word.link) return false;
      const does = action && i === 0, about = subject.has(singular(word.key));
      const marked = article && !(isKnownName(word) && /^(?:what|which|that)$/u.test(last))
        && (whole || clause.asked && !placed && names.slice(0, i + 1).every((name, at) => name || run[at].link));
      const mayBePerson = isName(word) && !marked && (person || !about && !does && !(keywords && !placed) || !article && word.key.endsWith("'s"));
      const told = !clause.asked && !marked && !article;
      const isPrivate = nameNext || told || mine || mayBePerson || aside && !(isKnownName(word) && (marked || about));
      nameNext ||= NAMES_NEXT.test(word.key);
      return isPrivate;
    });
  });
}

/**
 * The words that may leave, in the order of the message, or none where that cannot be told.
 * @param hints The topic and the goals as the frontend wrote them. They choose among the player's words and never add one.
 */
export function publicGamingWords(message: string, hints: readonly string[], game = ""): string[] {
  const clauses = readClauses(readable(message)), phrases = clauses.flatMap(clause => clause.phrases);
  const player = phrases.flatMap(phrase => phrase.words), leads = phrases.flatMap(phrase => phrase.lead);
  // "malenia phase 2 dodge timing" is a search of the player's own. Nobody acts in it.
  const keywords = clauses.length === 1 && !leads.some(key => AUXILIARY.has(key) || SUBJECT.has(key) || QUESTION_WORD.has(key));
  const functionWords = leads.filter(key => key !== "#").length;
  // The rule cannot read another language.
  if (functionWords ? functionWords * 5 < player.length : !keywords || /\?|[^\p{ASCII}]/u.test(message)) return [];

  const topics = hints.map(topicHead), topicWords = topics.flat().filter(word => !word.link);
  // A release has its own field in the request. Its mention names no topic.
  const named = new Set(topicWords.filter(word => !/^(?:patch|version|update)$/u.test(word.key)).flatMap(word => gamingLexicalTokens(word.key)).map(singular));
  const isNamed = (word: Word) => !word.link && gamingLexicalTokens(word.key).some(part => part.length > 1 && named.has(singular(part)));
  const title = new Set(gamingLexicalTokens(game)), names = nameReader(player, topicWords, title);
  const subject = new Set(topics.flatMap(topic => topicSubject(topic, phrases, names.isName)));
  const hidden = new Set(clauses.flatMap((clause, index) => privateWords(clause, clauses[index - 1], clauses[index + 1], { ...names, title, subject, keywords })));
  const shown = new Set(player.filter(word => isNamed(word) && !hidden.has(word)).map(word => word.key));
  if (player.some(word => isNamed(word) && !shown.has(word.key))) return [];
  return [...new Set([...shown].flatMap(gamingLexicalTokens))];
}

const PLATFORM_TERMS = words("pc windows mac macos linux steam deck playstation ps ps1 ps2 ps3 ps4 ps5 pro vita psp xbox one series x s 360 nintendo switch wii u ds 3ds gamecube mobile android ios iphone ipad console handheld cloud vr 1 2 3 4 5");
const EDITION_TERMS = words("edition version game base standard definitive deluxe ultimate complete collection collector goty year of the anniversary remaster remastered remake enhanced gold premium special legendary royal director s cut java bedrock classic legacy original hd expansion dlc early access");
const VERSION_LABEL = /^(?:(?:version|patch|update|hotfix|build|season|v)\s*)?\d{1,3}(?:\.\d{1,3}){0,2}[a-z]?$/iu;

/** A frontend fills these fields with free text, and a search cannot leave them out without widening the request.
 * Each must consist of terms of its kind, of a registered edition, or of words that the message shows to be public. */
export function isPublicGamingScope(scope: { game?: string; platform?: string; edition?: string; requestedVersion?: string; class?: string }, shown: readonly string[]): boolean {
  const consistsOf = (value: string, terms?: ReadonlySet<string>) => gamingLexicalTokens(value).every(token => terms?.has(token) || shown.includes(token));
  return (!scope.platform || consistsOf(scope.platform, PLATFORM_TERMS)) && (!scope.class || consistsOf(scope.class))
    && (!scope.edition || normalizeGamingRegistryEdition(scope.game ?? "", scope.edition) !== undefined || consistsOf(scope.edition, EDITION_TERMS))
    && (!scope.requestedVersion || VERSION_LABEL.test(scope.requestedVersion.trim()));
}
