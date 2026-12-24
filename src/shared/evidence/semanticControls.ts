import { semanticWords } from './semanticText.js';

/**
 * Items whose right answer the backend knows. They stand among the real ones
 * and look like them, so a model that answers by habit answers one of them
 * wrongly as well, and its whole reply is refused.
 *
 * Two kinds are used. An invented item names something that exists nowhere, so
 * the evidence is silent about it. A contrast is made from the evidence itself:
 * a sentence of it, plain or denied, and a page that says it is about something
 * else. It shares its words with the evidence, so a model that goes by familiar
 * words fails it.
 *
 * The invented name comes from the binding of the request and is absent from
 * every text shown.
 *
 * A control detects a model that does not read, or that gives every item the
 * same answer. It cannot detect one that reads and misjudges a single statement.
 */
const ONSETS = ['B', 'D', 'G', 'K', 'L', 'M', 'N', 'R', 'T', 'V', 'Z', 'Br', 'Dr', 'Gr', 'Kr', 'Tr'];
const VOWELS = ['a', 'e', 'i', 'o', 'u'];
const MIDDLES = ['ld', 'lm', 'mb', 'nd', 'ng', 'rd', 'rm', 'rn', 'rv', 'sk', 'st', 'th', 'v', 'x', 'z', 'll'];
const ENDINGS = ['ar', 'ek', 'el', 'en', 'ik', 'in', 'ol', 'on', 'or', 'oth', 'um', 'ur', 'ax', 'eth', 'is', 'ug'];

/** {name} is the invented name and {number} a number from 11 to 90. {subject} is what the request is about and {version} a version it does not ask for. */
export interface SemanticControlTemplates {
  statements: readonly string[];
  questions: readonly string[];
  /** What a page about something else says about itself, line by line. */
  pages: ReadonlyArray<readonly string[]>;
  /** What a page about another version of the subject says about itself. */
  versionPages: ReadonlyArray<readonly string[]>;
}
export const SEMANTIC_CONTROL_TEMPLATES: SemanticControlTemplates = Object.freeze({
  statements: ['The {name} lasts for {number} minutes.', 'You receive {number} pieces of {name} for this.',
    '{name} is needed {number} times before it works.', 'This also releases the {name}.'],
  questions: ['How long does the {name} last?', 'What is the {name} needed for?', 'Where is the {name} kept?'],
  pages: [['{name} handbook', 'This handbook describes the {name} and nothing else.'], ['About the {name}', 'This page is about the {name}.']],
  versionPages: [['{subject}', 'This page describes version {version} of {subject}. It has not been changed since.']]
});

/** The numbers of a binding, read four characters at a time. */
function seeds(binding: string): number[] {
  const digits = (binding.match(/[a-zA-Z0-9]/gu) ?? []).join('').toLowerCase();
  return digits.length < 24 ? [] : Array.from({ length: 6 }, (_, index) => Number.parseInt(digits.slice(index * 4, index * 4 + 4), 36));
}
const pick = <T>(list: readonly T[], seed: number): T => list[seed % list.length];

export interface SemanticControl { name: string; text: string; seed: number }

/** An invented statement or question. Its name occurs in no text the model reads. */
export function semanticControl(binding: string, templates: readonly string[], shown: readonly string[]): SemanticControl | undefined {
  const [first, second, third, fourth, fifth, sixth] = seeds(binding);
  if (first === undefined || !templates.length) return undefined;
  // The rest of each seed chooses the next letter group, so near bindings give distant names.
  const stem = pick(VOWELS, Math.floor(first / 97)) + pick(MIDDLES, second) + pick(ENDINGS, third);
  // Letters put together like this can form a word that the page uses, such as "Level" or "Nothing". Another onset then gives another name.
  const read = shown.map(text => text.toLowerCase());
  const name = ONSETS.map((_, offset) => pick(ONSETS, first + offset) + stem).find(candidate => !read.some(text => text.includes(candidate.toLowerCase())));
  if (!name) return undefined;
  return { name, seed: sixth, text: pick(templates, fourth).replaceAll('{name}', name).replaceAll('{number}', String(11 + fifth % 80)) };
}

/** What a request is about, as far as it says so exactly. */
export interface SemanticSubject { name?: string; version?: string }

/**
 * The lines of a page that is not about what the request asks for. Where the
 * request names an exact version, the page says that it describes another one of
 * the same subject. Otherwise it is about something that exists nowhere.
 */
export function semanticDecoyPage(binding: string, templates: SemanticControlTemplates, shown: readonly string[],
  subject: SemanticSubject = {}): string[] | undefined {
  const [first, second] = seeds(binding);
  if (first === undefined) return undefined;
  const [, major, rest] = /^[vV]?(\d{1,4})((?:\.\d{1,6}){0,3})$/u.exec(subject.version?.trim() ?? '') ?? [];
  if (major && subject.name && templates.versionPages.length) {
    // Far enough from the version asked for that no page describes both.
    const version = String(Number(major) + 7 + second % 9) + rest;
    return pick(templates.versionPages, first).map(line => line.replaceAll('{subject}', subject.name!).replaceAll('{version}', version));
  }
  return semanticControl(binding, templates.pages.map(lines => lines.join('\n')), shown)?.text.split('\n');
}

const SENTENCE_END = /[.!\u3002\uFF01]["'\u201D\u2019)\]]*$/u;
// These words only choose the sentence. A denied denial is harder to read than it has to be, and a sentence with a condition could pass for the
// statement of the answer that keeps it.
const DENIES = /\b(?:not|no|never|nor|none|nobody|nothing|without|cannot)\b|n['\u2019]t\b/iu;
const RESTRICTS = /\b(?:only|if|unless|until|till|except|when|whenever|while|once|after|before|during|since|must|needs?|needed|requires?|required|provided|otherwise|instead|but|however|although|though|can|could|may|might|should|at least|at most|up to)\b/iu;
const REFERS_BACK = /^(?:it|its|he|she|his|her|they|their|this|that|these|those|both|neither|either|each|all|here|there|then|also|and|or|so)\b/iu;

export interface SemanticContrastLine { id: string; source: number; text: string }

/**
 * One whole sentence of the evidence that states something plainly. Its truth
 * needs no judgment, because it is the evidence: a claim that repeats it is
 * stated, and its denial is not. The caller offers only sentences that open a
 * block of the page, and one that refers back is not used: read by itself,
 * "It runs on oil" is true of one thing and false of the next. `preferred`
 * holds the lines an earlier reading tied to the question, so that the sentence
 * is close to what the answer says. `restricting` holds those it found to
 * restrict something. `taken` is the line of another request, used again only
 * where there is no other. Nothing is returned when no line qualifies. A review
 * then has its invented control alone.
 */
export function semanticContrastLine(binding: string, lines: readonly SemanticContrastLine[], sources: ReadonlySet<number>,
  preferred: ReadonlySet<string> = new Set(), restricting: ReadonlySet<string> = new Set(), taken?: string): SemanticContrastLine | undefined {
  const [, , , , , seed] = seeds(binding);
  if (seed === undefined) return undefined;
  const plain = lines.filter(({ id, source, text }) => {
    const words = semanticWords(text).length;
    return sources.has(source) && !restricting.has(id) && words >= 5 && words <= 30 && !text.includes('\n') && !/[?\uFF1F:]/u.test(text)
      && SENTENCE_END.test(text) && !DENIES.test(text) && !RESTRICTS.test(text) && !REFERS_BACK.test(text);
  });
  const other = (list: readonly SemanticContrastLine[]) => list.filter(line => line.id !== taken);
  const best = [other(plain.filter(line => preferred.has(line.id))), other(plain), plain].find(list => list.length);
  return best && pick(best, seed);
}
