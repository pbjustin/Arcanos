import { isGamingPlayerStatement } from './gamingPlayerStatements.js';

const QUESTION_WORD = '(?:how|what|which|who|whom|whose|where|when|why)';
const AUXILIARY = '(?:do|does|did|am|is|are|was|were|can|could|will|would|should|must|may|has|have)';
const SUBJECT = '(?:i|we|you|he|she|it|they|the|an?|this|that|these|those|there|my|our|any|one)';
const MEASURE = '(?:many|much|long|often|far|deep|high|big|large|fast|hard|soon|late|early|strong|well)';
// Players also write "whats" and "wheres".
const DIRECT = `(?:(?:how|when|where|why)\\s+(?:exactly\\s+|${MEASURE}\\b[^,;?]{0,60}?\\s+)?${AUXILIARY}\\b|(?:what|who|whose)\\b|(?:how|what|where|when|who)['’]?s\\b`
  + `|which\\s+(?:[\\p{L}'’-]+\\s+){0,4}?${AUXILIARY}\\b|${AUXILIARY}\\s+${SUBJECT}\\b)`;
const REQUEST = /^(?:please\s+)?(?:(?:can|could|would|will) you\s+)?(?:please\s+)?(?:(?:tell|explain|show|describe|list|give|walk|help|teach|advise|recommend|suggest|compare|identify|name|pick|choose|outline|summari[sz]e)\b|find\s+(?:me|us|an?|some|out)\b|(?:point|guide|lead|direct|take|remind)\s+(?:me|us)\b)/iu;
/** "I'd like to know whether ...", "not sure how ...": the player does not know, or wants to. */
const NOT = String.raw`(?:not|cannot|(?:ca|do|does|did|could|would)n['’]?t)`;
const INDIRECT = new RegExp(String.raw`^(?![^.!?]*?\b${NOT}\s+(?:want|need|care)\b)[^.!?]{0,80}?\b(?:(?:want|like|love|need|wish|${NOT}|no|unsure)\b[^.!?,;]{0,40}?\b(?:know|understand|learn|hear|find out|figure out|work out|tell|see|sure|certain|idea|clue)|wonder(?:ing)?|curious|unsure|ask(?:ing)?|question is)\b(?:\s+(?:about|exactly|yet|if you could (?:tell me|explain)))*\s+(?:(?=(?:whether|if|${QUESTION_WORD})\b)|(?<=\b(?:know|understand|learn|hear|find out)\s+)(?:about\s+|(?=(?:the|an?|its|their|more|some)\b)))`, 'iu');
/** "where the entrance is", as in a list of things to explain. A clause with "when" can also open a story. */
const LISTED = new RegExp(String.raw`^(?:(?!when)${QUESTION_WORD}\b\s+\S+\s+\S|when\b(?=[^,]*$)\s+(?!(?:i|we|my|our)\b)\S+\s+\S)`, 'iu');
/** A question with a clause of its own, which "Rewards?", "why?" and "what about hard mode?" have not. */
const FULL_QUESTION = new RegExp(String.raw`\b(?:${QUESTION_WORD}|whether|if)\b(?:['’]\p{L}+)?(?!\s+(?:about|now|next|else|then)\b)\s+\S+\s+\S|^${AUXILIARY}\s+\S+\s+\S`, 'iu');
/** "I have the lamp, tell me where the key is": the request comes after a comma. */
const ASKED_AFTER = String.raw`(?:(?:and|but|so)\s+)?(?:please\s+\p{L}+|(?:tell|show|give|help|walk)\s+(?:me|us)|explain)\b`;
/**
 * "I have the lamp, how do i light it", "what weapon should i use" and "can i light it" ask without a mark, because a verb stands
 * before its subject. "How i did it", "when i was there" and "which is great" do not, and "did it with fire" only leaves out the "I".
 */
const ASKS_LATER = new RegExp(String.raw`[,;]\s+(?:(?:and|but|so)\s+)?(?:(?:how|what|which)\s+(?:(?!${SUBJECT}\b)[\p{L}\p{N}'’-]+\s+){1,2}?${AUXILIARY}\s+(?:i|we|you|he|she|it|they|there)`
  + String.raw`|(?:do|does|can|could|should|would|will|am|is|are)\s+(?:i|we|it|there)\s+\p{L}+)\b|\b(?:(?:how|where|when|why)\s+${AUXILIARY}|what\s+(?:do|does|did|can|could|should|would|will))\s+${SUBJECT}\b`, 'iu');
const DIRECT_START = new RegExp('^' + DIRECT, 'iu');
const AFTER_COMMA = new RegExp(String.raw`[,;]\s+${ASKED_AFTER}`, 'iu');
/** Whether words ask by their own form, whatever stands around them. */
export const gamingAsksByForm = (text: string): boolean => DIRECT_START.test(text) || REQUEST.test(text) || INDIRECT.test(text) || LISTED.test(text) || AFTER_COMMA.test(text);
/** The same for a sentence that asks at its end and has no mark. */
export const gamingAsksAnywhere = (text: string): boolean => gamingAsksByForm(text) || ASKS_LATER.test(text);
export const GAMING_REQUEST_GRAMMAR = { QUESTION_WORD, AUXILIARY, SUBJECT, MEASURE, DIRECT, DIRECT_START, REQUEST, INDIRECT, ASKED_AFTER, FULL_QUESTION } as const;

const LEAD = /^(?:(?:and|adn|also|but|so|or|plus|then|well|ok(?:ay)?|btw|oh|hi|hey|hello|anyway)\b[ ,:!.]*)+/iu;
/** Courtesy and small words. A question of nothing else, such as "Any tips?" or "Is that possible?", names nothing to look up. */
const COURTEOUS = new Set(('a an and as at be by can could do does for from i if in is it me my of on or so that the this to too us with would you your also just only very much no not without any some anything all everything '
  + 'please pls plz thanks thank thx ty cheers sorry hi hello hey bye greetings appreciate appreciated advance lot right ok okay yes help tips tip ideas idea thoughts advice suggestions suggestion mind possible fine guys everyone folks '
  + 'source sources link links reference references spoiler spoilers').split(' '));
/** Wishes about the answer: its length, form, language, sources and spoilers. */
const FORMAT = new Set(('answer answers reply respond response explanation explanations explain summary summarize overview short brief briefly long quick quickly clear clearly plain simple simply direct directly concise detail details detailed specific exact '
  + 'bullet bullets points list checklist table prose paragraph paragraphs sentence sentences word words max maximum step steps numbered format english german french spanish language '
  + 'story plot free allowed avoid major minor light full other one two three four five six seven eight nine ten few couple wall text question questions know many cite cited citation citations official notes patch research live grounded verify verified check search look web online up use using keep make give show tell write').split(' '));
/** "Can you keep it short?" is a wish in the form of a question. */
const TO_ASSISTANT = /^(?:please\s+)?(?:can|could|would|will) you\b/iu;
/** A restriction limits the answer. It is no further request. */
const RESTRICTION = /^(?:please\s+)?(?:(?:do\s+not|don['’]?t|no|not|never|without|avoid|skip|ignore|except|nothing)\b|(?:only|just)\s+(?:the|use|include|cite|pve|pvp|solo)\b|ask\s+me\b|remind\s+me\s+(?:to|of|not)\b)/iu;
const NO_VERB = '(?:about|above|below|under|over|at|in|on|of|with|for|from|as|through|during|after|before|unless|because|while|where|when|if|that|this|the|an?|and|or|plus|but|its|their|these|those|your|our|my|we|you|they|he|she|it|i|is|are|was|were|has|does)';
/** "Include its cost", "rank them", "mark the rest stops". */
const INSTRUCTION = new RegExp(`^(?:please\\s+)?(?!${NO_VERB}\\b|\\p{L}+(?:ed|ing)\\b)\\p{L}+\\s+(?:the|an?|its|it|them|their|this|that|these|those|my|me|both|all|each|every|any|some|${QUESTION_WORD}|whether|if)\\b`, 'iu');
const COURTESY = /^(?:thanks?|thx|cheers|greetings|regards|sorry|love)\b/iu;
const ABBREVIATION = String.raw`(?<!\b(?:[Ss]t|[Mm]rs?|[Mm]s|[Dd]r|[Ss]gt|[Cc]pl|[Ll]t|[Cc]apt|[Vv]s|[Ll]vl?|[Aa]pprox|[Mm]ax|[Mm]in|etc|e\.g|i\.e))`;
/** After a quoted title a sentence can go on: 'Where is "The bell!" sung?' */
const SENTENCE = new RegExp(`(?<=${ABBREVIATION}[.!?…])(?<!\\b[Nn]o\\.(?=\\s+\\d))\\s+|(?<=[.!?…]["'”’)\\]]+)\\s+(?!\\p{Ll})|\\s*\\n\\s*`, 'u');

/** Titles in quotation marks stay whole wherever a request is divided. */
export const holdGamingQuotes = (text: string): string => text.replace(/"[^"\n]{1,160}"|“[^”\n]{1,160}”/gu, title => title.replace(/ /gu, '\ue000'));
export const releaseGamingQuotes = (text: string): string => text.replace(/\ue000/gu, ' ');

/**
 * What asks only together with something said before: "Is that ok?" after a plan, "For me too?", "why." These hold no word of the game,
 * and they are requests all the same.
 */
const ASKS_BACK = new RegExp(String.raw`^(?:${AUXILIARY}\s+(?:that|this|it|these|those|they)\b|(?:for|with|to|on|as)\s+(?:me|us|mine|ours|that|this)\b).*\?\W*$|^(?:why|how|how\s+come|where|when)\W*$`, 'iu');
/** "Any way to skip it", "same for the second one", "I'd love some tips for the boss", "need a good route": a request that has no verb of asking. */
const ASKS_SHORT = /^(?:any\s+(?:way|idea|chance|tips?|tricks?|advice|point|reason|hints?|recommendations?)\b|(?:the\s+)?same\s+(?:question\s+)?(?:for|about|with|on)\b)|^(?:i(?:['’]d|['’]m|\s+am|\s+would)?\s+)?(?:also\s+|still\s+|just\s+)*(?:need|want|like|love|looking\s+for|after)\s+(?:(?:an?|some|any|more|your|the)\s+)(?:\S+\s+){0,3}(?:tips?|advice|hints?|route|build|guide|plan|list|setup|strategy|idea|opinion|recommendation|explanation|suggestions?|help)\b/iu;
/** A statement says of somebody or something what it does: "the mill burns", "guards keep coming". What has no such beginning, as in "a word on the best way through the marsh", wants something. */
const HAS_SUBJECT = /^(?:\p{L}+ing\b|(?:the|a|an|my|our|his|her|its|their|this|that|these|those|all|both|some|every|each|no|one|two|three)\s+(?:\S+\s+){1,4}?(?:is|are|was|were|has|have|had|do|does|did|will|would|can|could|should|\p{L}+(?:ed|s))\b|\p{L}+s?\s+(?:is|are|was|were|has|have|had|do|does|did|will|would|can|could|should|keeps?|\p{L}+ed)\b|(?:i|we|you|he|she|it|they|there|here|nobody|everybody|everyone|someone)\b)/iu;
/** "Do crows eat them" asks without a mark. "Do not spoil it" and "do it like this" do not. */
const ASKS_WITH_DO = /^(?:do|does|did)\s+(?!(?:not|it|that|this|so|the same|n)\b)\p{L}+\s+\p{L}+/iu;
/** A heading above a list of requests, and one above a description. */
const LISTS_REQUESTS = /\b(?:questions?|know|explain|cover|topics?|info|information|tell|looking for|need|want|wondering)\b/iu;
const DESCRIBED = /^(?:the|this|here|current|my|our|what (?:i|we))\b/iu;

export interface GamingRequestSentence { text: string;
  /** `asks`: a question or a request by its own form. `adds`: asks for more only after one, as "Rewards." does. `tells`: a statement or a restriction. `manner`: courtesy or a wish about the answer. */
  kind: 'asks' | 'adds' | 'tells' | 'manner' }

/** The words of a sentence that name something in the game. "Cite the guide" names nothing, "explain the 2.4 guide" does, and so do the questions "Research?" and "Is it free?" */
export function gamingNamingWords(sentence: string): string[] {
  const asks = /\?["'”’)]*$/u.test(sentence) && !TO_ASSISTANT.test(sentence);
  return (sentence.toLowerCase().replace(/^(?:please )?(?:cite|use|verify|check|find|show|give)\b.{0,20}?\b(?:guide|walkthrough)s?\b/u, '').match(/[\p{L}\p{N}]+(?:\.\d+)*/gu) ?? [])
    .filter(word => !COURTEOUS.has(word) && (asks || !FORMAT.has(word)) && !/^(?:s|t|d|m|ll|re|ve|\d)$/u.test(word));
}

/** "Cite the guide and include its restrictions" asks with its second half alone. */
export function withoutGamingManner(text: string): string {
  const [first, ...rest] = text.split(/\s+and\s+/iu);
  return rest.length && !gamingNamingWords(first).length && !DIRECT_START.test(first) ? rest.join(' and ') : text;
}

/** The sentences of a request in their order, each with its part in it. The words stay the player's own. */
export function readGamingRequest(prompt: string): GamingRequestSentence[] {
  const read = readSentences(prompt, gamingAsksByForm);
  // "I know where is the boss, but he is strong. How do I get armor?" asks once. Only where nothing else asks, a question without a mark is looked for.
  return read.some(({ kind }) => kind === 'asks') ? read : readSentences(prompt, gamingAsksAnywhere);
}

function readSentences(prompt: string, asks: (sentence: string) => boolean): GamingRequestSentence[] {
  const lines = holdGamingQuotes(prompt.replace(/https?:\/\/\S+/giu, ' ')).replace(/[ \t]+/gu, ' ')
    // The number of a listed question ends no sentence.
    .replace(/(^|\n|[.!?] )\s*\(?(?:\d{1,2}|[a-h])[.)] (?=\S)/giu, '$1\n').replace(/ \(?\d{1,2}\) (?=\p{L})/gu, '\n').split(/\n(?=\s*\n)|\n/u);
  const asked: string[] = [];
  /** Something was said that a short question can ask about. */
  let told = false;
  // What stands below a heading, up to the next empty line.
  let below: 'tells' | 'asks' | 'open' | undefined;
  const sentences = lines.flatMap(line => {
    if (!line.trim()) below = undefined;
    return line.split(SENTENCE).map(text => releaseGamingQuotes(text.replace(/^\s*[-•*–]\s+/u, '')).trim()).filter(text => /[\p{L}\p{N}]/u.test(text)).map(text => {
      const sentence = text.replace(LEAD, '');
      // The mark at the end of a quoted title asks nothing.
      const question = /\?["'”’)]*$/u.test(text) && !/[^\s"“].*["“][^"”]+\?["”]$/u.test(text);
      const named = gamingNamingWords(sentence);
      const back = told && ASKS_BACK.test(sentence);
      const strict = question || back || !RESTRICTION.test(sentence) && (asks(sentence) || ASKS_WITH_DO.test(sentence) || ASKS_SHORT.test(sentence) && named.length > 0);
      // A fragment that only repeats what was asked adds nothing.
      const idle = !back && !named.length || COURTESY.test(sentence) && !question || !strict && asked.length > 0 && named.every(word => asked.includes(word));
      const label = /:$/u.test(text);
      const kind = idle ? 'manner' as const : below && !question ? below : strict && !(label && DESCRIBED.test(sentence)) ? 'asks' as const
        : !asked.length || label || RESTRICTION.test(sentence) || isGamingPlayerStatement(sentence) ? 'tells' as const
          : sentence !== text || /\b(?:too|as well|also)[.! ]*$/iu.test(text) || INSTRUCTION.test(sentence) || text.split(' ').length <= 6 || !HAS_SUBJECT.test(sentence) ? 'adds' as const : 'tells' as const;
      if (kind === 'asks' || kind === 'adds') asked.push(...named);
      told ||= kind !== 'manner';
      const listed = below !== undefined;
      if (label) below = LISTS_REQUESTS.test(sentence) ? 'asks' : DESCRIBED.test(sentence) || isGamingPlayerStatement(sentence) ? 'tells' : strict ? undefined : 'open';
      return { text, kind, listed };
    });
  });
  // "Inventory:" beside a question describes. Where nothing else asks, the list is the request.
  const elsewhere = sentences.some(({ kind, listed }) => kind === 'asks' && !listed);
  return sentences.map(({ text, kind }) => ({ text, kind: kind === 'open' ? elsewhere ? 'tells' : 'asks' : kind }));
}

/**
 * A request without its follow-ups that hold no question of their own, and those apart:
 * "Prerequisites?", "Include its cost." A reader that divides at question words alone loses them.
 * `prompt` is what the player wrote, where the request leaves out a part of it.
 */
export function splitGamingFollowUps(request: string, prompt = request): { lead: string; followUps: string[] } {
  const sentences = readGamingRequest(prompt);
  const first = sentences.findIndex(({ kind }) => kind === 'asks');
  const followUps = first < 0 ? [] : sentences.slice(first + 1).map(({ text, kind }) => ({ text, kind, words: withoutGamingManner(text.replace(LEAD, '')) }))
    .filter(({ text, kind, words }) => (kind === 'asks' || kind === 'adds') && !FULL_QUESTION.test(words) && !REQUEST.test(words) && request.includes(text));
  return { lead: followUps.reduce((rest, { text }) => rest.replace(text, ' '), request),
    followUps: followUps.map(({ words }) => words.replace(/^(?:please\s+)?(?:include|mention|add|cover|state)\s+/iu, '').replace(/\b(?:its|their|his|her|the same for|too|as well)\b/giu, ' ').trim()) };
}
