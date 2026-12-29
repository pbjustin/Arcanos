import { normalizeGamingRegistryEdition, resolveGamingRegistryGame } from "@shared/gaming/gamingGameRegistry.js";
import { GAMING_GUIDE_PUBLIC_TOPIC_LEXEMES } from "@shared/gaming/gamingPreferenceData.js";
import { gamingFunctionWord, gamingQuestionParts } from "@shared/gaming/gamingReadingQuestion.js";
import { gamingAsksAnywhere } from "@shared/gaming/gamingRequestSentences.js";
import { gamingSourceTopicTerms } from "@shared/gaming/gamingRetrievalPolicy.js";

/*
 * What a search provider may learn from the question of a player.
 *
 * The form of a sentence does not show whether a name belongs to the game, to a friend or to a guild, and a password can be
 * made of any words. So a word leaves only with a public proof: the frontend names it in its topic or goals, the question
 * holds it, and the game registry, the list of general words below or a page about this game shows that it is public.
 * If the topic holds a word without proof, a query would miss what is asked. Then nothing is sent, and the host searches.
 */

/** A page about this game that ARCANOS has read: its own title, headings and text, and nothing that a frontend said about it. */
export interface PublicGamingPage { title?: string; headings?: readonly string[]; text: string }
/** Why ARCANOS does not search for a question itself. */
export type GamingQueryDecline = "TITLE_NOT_PUBLIC" | "SCOPE_NOT_PUBLIC" | "TOPIC_NOT_PUBLIC" | "TOPIC_NOT_SHARED";

const list = (text: string): string[] => text.split(" ");
/** Kinds of things and actions that many games have. A name of a game, a character or a place does not belong here, and neither
 * does a word that is a common name of people, such as "hunter", "chance" or "cook". */
const GENERAL_WORDS = [
  "enemy monster npc character companion class faction guild clan team party",
  "item weapon armor armour shield sword bow gun ammo gear equipment inventory potion key chest loot material ingredient resource currency coin recipe mount relic artifact",
  "level stat damage health mana stamina speed range cooldown cost xp rank rating rate",
  "skill ability spell perk talent trait build loadout rotation combo attack block parry dodge counter stealth effect weakness",
  "quest mission puzzle event season reward achievement trophy ending chapter difficulty phase challenge",
  "map location area zone dungeon raid arena shop vendor base door gate",
  "multiplayer coop co op pvp pve meta solo crossplay server lobby matchmaking",
  "controls controller keyboard settings graphics save patch update version bug mod dlc expansion",
  "craft crafting cooking farm farming fishing tame breed evolve respec revive heal unlock upgrade repair find buy sell trade equip open join invite drop spawn summon romance recruit"
].flatMap(list);
const PLATFORM_NAMES = list("pc windows macos linux playstation ps1 ps2 ps3 ps4 ps5 psp xbox nintendo wii 3ds gamecube android ios iphone ipad");
/** The other words are accepted in the platform field alone. In a topic "Vita" and "Mac" can be people, and "Cloud" can be a pet. */
const PLATFORM_WORDS = [...PLATFORM_NAMES, ...list("mac steam deck ps pro vita one series x s 360 switch u ds mobile console handheld cloud vr 1 2 3 4 5")];
const EDITION_WORDS = list("edition version game base standard definitive deluxe ultimate complete collection collector collectors collector's goty year of the anniversary remaster remastered remake enhanced gold premium special legendary royal director's cut java bedrock classic legacy original hd expansion dlc early access");
const VERSION_LABEL = /^(?:(?:version|patch|update|hotfix|build|season|v)\s*)?\d{1,3}(?:\.\d{1,3}){0,2}[a-z]?$/iu;
/** Function and number words that the shared lists lack. */
const SMALL_WORDS = list("he she we they him them us whose whom whether against versus vs per via within two three four five six seven eight nine ten second third");

/** A handle or an address such as "loot_party" is one word, because its parts say nothing about it. */
const WORD = /[\p{L}\p{N}]+(?:[._@#][\p{L}\p{N}]+)*(?:['’]s(?![\p{L}\p{N}]))?/gu;
const read = (text: string): string[] => text.normalize("NFKC").match(WORD) ?? [];
/** A word in small letters, without accents and a possessive ending. */
const plain = (word: string): string => word.replace(/['’]s$/u, "").toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "");
/** The same without the ending of a plural. */
const stem = (word: string): string => plain(word).replace(/(?<=\p{L}{2})ies$/u, "y").replace(/(?<=ss|x|ch|sh)es$/u, "").replace(/(?<=\p{L}{3})s$/u, "");
const stems = (text: string): string[] => read(text).map(stem);
const isLarge = (word: string): boolean => /^[\p{Lu}\p{N}]/u.test(word);
/** A word that only holds a sentence together. It never leaves and needs no proof. */
const isSmall = (word: string): boolean => word.length < 2 || /^[\d.]+$/u.test(word) || gamingFunctionWord(word) || SMALL_WORDS.includes(word) || !gamingSourceTopicTerms(word).length;
/** A public word can mean something private. A sister can be called Penny like a character, so beside one of these only a name of several words counts. */
const PEOPLE_OF_PLAYER = /(?<![\p{L}\p{N}])(?:(?:grand|step)?(?:mother|father|son|daughter|child|ma|pa)|brother|sister|mom|mum|dad|husband|wife|partner|girlfriend|boyfriend|gf|bf|(?<=my )ex|friend|cousin|nephew|niece|uncle|aunt|kid|children|roommate|neighbou?r|co-?worker|colleague)s?(?![\p{L}\p{N}])/iu;
/** A password can be made of "shield door potion", so beside one of these no general word counts either. */
const SECRETS = /(?<![\p{L}\p{N}])(?:pwd?|pass(?:word|phrase|code)|log-?in|account|user ?name|nick ?name|gamer ?tag|e-?mail|phone)s?(?![\p{L}\p{N}])/iu;
/** "Our guild loot party" and "a dog called potion" name something of the player. The words up to the next small one can belong to the name. */
const namedByPlayer = (text: string): string[] => [...text.normalize("NFKC").matchAll(/(?<![\p{L}\p{N}])(?:(?:my|our|his|her|their)\s+(?:guild|clan|team|squad|crew|alliance|tribe|server|realm|horse|pet|dog|cat)|called|named)\s+(?=([^.!?,;:]+))/giu)].flatMap(([, rest]) => {
  const words = read(rest), end = words.findIndex(word => isSmall(plain(word)));
  return words.slice(0, end < 0 ? undefined : end).map(stem);
});
/**
 * The requests in a message. "Our server pass is dungeon key. How do I open the chest?" asks about the chest. Where none is
 * recognised, the whole message is one part. If that has several sentences or clauses, nobody knows which of them asks. A
 * follow-up such as "How do I get it back?" gets the words that it refers to behind a colon. They come from beside the request,
 * unlike those of "The copper gate: how do I open it?", which the player wrote so.
 */
const requestsOf = (question: string, game: string): string => gamingQuestionParts(question, game)
  .map(part => question.replace(/\s+/gu, " ").toLowerCase().includes(part.toLowerCase()) ? part : part.replace(/: (?!.*: ).*$/u, ""))
  .filter((part, _at, all) => !/[.!?]\s|\n/u.test(part) && (gamingAsksAnywhere(part) || all.length < 2 && !/[,;]\s/u.test(part))).join("\n");
/** Words that a text writes large inside a sentence, as it writes names. "Chapter 2" is no name. */
const writtenAsNames = (text: string): string[] => text.normalize("NFKC").match(/(?<=[\p{L}\p{N},;'’"”)] ["'“‘(]?)\p{Lu}[\p{L}\p{N}]*(?![\p{L}\p{N}]| \d)/gu)?.map(stem) ?? [];

/** Large letters show a name only in an English sentence. A heading can write every word large, and a German text writes every noun so. */
const isSentence = (line: string): boolean => /(?<![\p{L}\p{N}])(?:the|of|and|to|is|are|you|your|it|this|that|with|for)(?![\p{L}\p{N}])/u.test(line)
  && (line.match(/(?<![\p{L}\p{N}'’])\p{Ll}{3,}(?![\p{L}\p{N}])/gu) ?? []).some(word => !isSmall(word));
/** From such a heading on, the headings of a page name the people who wrote on it. */
const PEOPLE = /^\W*(?:\d+\W+)?(?:comments?|repl(?:y|ies)|responses?|leave a|(?:about the )?authors?)\b/iu;
/** A longer row of words is a sentence. The bound also limits the work on a page that repeats a word. */
const LONGEST_NAME = 12;

/**
 * Finds a name on the pages and returns it as a page writes it. The page must be about it: the title or a heading holds the
 * name. And a sentence must write it with large letters, because a heading can write every word so. Authors and commenters
 * stand in the running text alone, after "by", or in the headings below the comments.
 */
function nameReader(pages: readonly PublicGamingPage[]): (name: readonly string[]) => string | undefined {
  const known = pages.map(({ title = "", headings = [], text }) => {
    const people = headings.findIndex(heading => PEOPLE.test(heading));
    return { headings: [title, ...headings.slice(0, people < 0 ? undefined : people)].map(heading => read(heading.replace(/\bby\b.*?(?=\s[-–—|:]\s|$)/giu, ""))),
      lines: text.normalize("NFKC").split("\n").filter(isSentence).map(line => { const found = [...line.matchAll(WORD)]; return { line, words: found.map(([word]) => word), starts: found.map(({ index }) => index) }; }) };
  });
  return name => {
    if (!name.length || name.length > LONGEST_NAME) return undefined;
    // "Expert Venture" is "Expert Ventures", but "Luca" is not "Lucas".
    const form = name.length > 1 ? stem : plain, wanted = name.map(form);
    const isAt = (words: readonly string[], at: number) => at + wanted.length <= words.length && wanted.every((word, index) => form(words[at + index]) === word);
    for (const { headings, lines } of known) {
      if (!headings.some(words => words.some((_word, at) => isAt(words, at)))) continue;
      for (const { line, words, starts } of lines) for (let at = 0; at < words.length; at += 1) {
        const last = at + name.length - 1;
        if (!isLarge(words[at]) || !isAt(words, at) || !isLarge(words[last])) continue;
        // The first word of a sentence is large whatever it is. So a small word has to stand before the name, or before other large words that belong to it.
        const follows = (index: number) => index > 0 && !/[.!?:;]/u.test(line.slice(starts[index - 1] + words[index - 1].length, starts[index]));
        let start = at;
        while (follows(start) && isLarge(words[start - 1]) && !isSmall(plain(words[start - 1]))) start -= 1;
        const written = line.slice(starts[at], starts[last] + words[last].length).replace(/['’]s$/u, "");
        if (/\p{Lu}/u.test(written) && (follows(start) || name.length > 1)) return written;
      }
    }
    return undefined;
  };
}

/** Whether platform, edition and version hold nothing but such labels. "PS5 of my brother" holds more. */
export function isPublicGamingScope(input: { game: string; platform?: string; edition?: string; requestedVersion?: string }): boolean {
  const consistsOf = (value: string | undefined, terms: readonly string[]) => read(value ?? "").every(word => terms.includes(word.toLowerCase().replace("’", "'")));
  return consistsOf(input.platform, PLATFORM_WORDS) && (!input.requestedVersion || VERSION_LABEL.test(input.requestedVersion.trim()))
    && (consistsOf(input.edition, EDITION_WORDS) || Boolean(normalizeGamingRegistryEdition(input.game, input.edition)));
}

/**
 * The public part of a question: the title as the registry or a page writes it, and the words that may leave.
 * @param input.hints The topic first, then the goals. A goal with an unknown word adds nothing, because its other words can be part of a private name.
 */
export function readPublicGamingRequest(input: { question: string; hints: readonly string[]; pages: readonly PublicGamingPage[];
  game: string; platform?: string; edition?: string; requestedVersion?: string }): { game: string; words: string[] } | GamingQueryDecline {
  const nameOn = nameReader(input.pages), entry = resolveGamingRegistryGame(input.game);
  // The title that the frontend wrote never leaves. It can name a private server, or a game that nobody knows yet.
  const game = entry?.name ?? nameOn(read(input.game));
  if (!game) return "TITLE_NOT_PUBLIC";
  // A search cannot leave the scope out without widening the request.
  if (!isPublicGamingScope({ ...input, game })) return "SCOPE_NOT_PUBLIC";

  // The words of an accepted platform and edition are in every query already.
  const registered = new Set([game, input.platform ?? "", input.edition ?? "", ...entry?.aliases ?? [], ...(entry?.editions ?? []).flatMap(edition => [edition.name, ...edition.aliases]),
    ...PLATFORM_NAMES, ...GAMING_GUIDE_PUBLIC_TOPIC_LEXEMES.filter(isLarge)].flatMap(stems));
  const general = new Set([...GENERAL_WORDS, ...GAMING_GUIDE_PUBLIC_TOPIC_LEXEMES].flatMap(stems));
  const said = new Set(stems(input.question)), asked = new Set(stems(requestsOf(input.question, input.game)));
  const tellsSecret = SECRETS.test(input.question), isPersonal = tellsSecret || PEOPLE_OF_PLAYER.test(input.question);
  const [topic, ...goals] = input.hints.map(hint => {
    const words = read(hint);
    // A guild can be called "Loot Party", and a password can be "dungeon key". So a general word that is written as a name, or that only stands beside the question, needs the proof of a name.
    const names = new Set([...[input.question, hint].flatMap(writtenAsNames), ...namedByPlayer(input.question)]);
    const isPublic = (word: string) => registered.has(stem(word)) || !tellsSecret && general.has(stem(word)) && !names.has(stem(word)) && (asked.has(stem(word)) || !said.has(stem(word)));
    const unknown = (word?: string) => word !== undefined && !isSmall(plain(word)) && !isPublic(word);
    const rows: Array<{ from: number; to: number }> = [];
    words.forEach((word, at) => {
      if (!unknown(word)) return;
      // Unknown words in a row are one name, and so is "Rivers of Blood".
      if (unknown(words[at - 1]) || words[at - 1] === "of" && unknown(words[at - 2])) rows.at(-1)!.to = at;
      else rows.push({ from: at, to: at });
    });
    const isNamed = (from: number, to: number) => words[from] !== undefined && words[to] !== undefined && nameOn(words.slice(from, to + 1)) !== undefined;
    // In "copper gate" only the first word is unknown, and both are the name.
    return rows.every(({ from, to }) => isNamed(from, to) && (!isPersonal || to > from || isNamed(from - 1, to) || isNamed(from, to + 1))) ? words.filter(word => !isSmall(plain(word)) && said.has(stem(word))).map(plain) : undefined;
  });
  if (input.hints.length && !topic) return "TOPIC_NOT_PUBLIC";
  return { game, words: topic?.length ? [...new Set([topic, ...goals].flatMap(words => words ?? []))] : [] };
}
