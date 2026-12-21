/**
 * Show text to a person who must approve it exactly. Complete emoji stay as they are. Everything else that a person
 * could miss gets a name in square brackets: breaks and extra spaces, which pages collapse, long stacks of accents,
 * characters that are invisible, blank, overlaying or enclosing, and a literal bracket that would read as a name.
 */
const emojiOrUnseen = new RegExp(String.raw`(\p{RGI_Emoji})| {2,}|\p{Mn}{5,}`
  + String.raw`|\[(?=\[\]|line break\]|carriage return\]|tab\]|\d+ spaces\]|U\+[\dA-F]{4,6}\])`
  + String.raw`|[[\p{Default_Ignorable_Code_Point}\p{C}\p{Z}\p{Me}\u0334-\u0338\u1CD4\u1CE2-\u1CE8\u20D2\u20D3\u20D8-\u20DA`
  + String.raw`\u20E5\u20E6\u20EA\u20EB\u2800\u{10A39}\u{13441}\u{13442}\u{16AF0}-\u{16AF4}\u{16FE4}\u{1BC9E}\u{1D159}\u{1D167}-\u{1D169}]--[ ]]`, 'gv');
/** Right-to-left scripts, beside which a page can show neighbouring text in another order. */
const rightToLeft = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u;
const unicodeName = (character: string) => `[U+${character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}]`;
/** Latin letters with no ASCII base that look like no other letter. Eth's capital is left out because it is Đ's twin. */
const OTHER_LATIN_LETTERS = 'ßẞæÆøØœŒþÞðđĐħĦłŁŋŊ';
/**
 * Alphabets whose letters a reader cannot take for Latin ones, and the letters that give a word away as one of them.
 * In Cyrillic and Greek, many letters look like Latin letters, digits or small capitals, so only letters that look like
 * none of them count. Words without one, such as в or Привет, therefore get names. Japanese and Korean text mixes Han
 * characters with its own.
 */
const foreignAlphabets: readonly (readonly [alphabet: string, giveaways?: string])[] = [
  ...['Arabic', 'Hebrew', 'Syriac', 'Thaana', 'Devanagari', 'Bengali', 'Gurmukhi', 'Gujarati', 'Oriya', 'Tamil', 'Telugu',
    'Kannada', 'Malayalam', 'Sinhala', 'Thai', 'Lao', 'Tibetan', 'Myanmar', 'Khmer', 'Georgian', 'Ethiopic']
    .map(script => [`\\p{scx=${script}}`] as const),
  [String.raw`\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}\p{scx=Bopomofo}`],
  [String.raw`\p{scx=Cyrillic}`, 'ДЛФЦЫЭЮдлфцыэю'],
  [String.raw`\p{scx=Greek}`, 'ΔΘΛΞΣΦΨΩζθλξφψ'],
];
const foreignWords = foreignAlphabets.map(([alphabet, giveaways = `[${alphabet}]&&\\p{L}`]) => ({
  alphabet: new RegExp(String.raw`^[${alphabet}\p{M}\d]+$`, 'v'), giveaway: new RegExp(`[${giveaways}]`, 'v'),
}));

function nameUnseen(part: string, emoji?: string): string {
  if (emoji) return emoji;
  // A named line break still breaks the line, so the text keeps its shape.
  if (part === '\n') return '[line break]\n';
  if (part === '\r') return '[carriage return]';
  if (part === '\t') return '[tab]';
  if (part === '[') return '[[]';
  if (part.startsWith(' ')) return `[${part.length} spaces]`;
  return [...part].map(unicodeName).join('');
}

/** A Latin letter or digit that reads as itself: ASCII, an ASCII letter with accents, or one of the other Latin letters. */
function isPlainLatin(character: string): boolean {
  return /^[\dA-Za-z]$/u.test(character) || OTHER_LATIN_LETTERS.includes(character)
    || (character.normalize('NFC') === character && /^[A-Za-z]\p{M}+$/u.test(character.normalize('NFD')));
}

/**
 * Name every letter or number of a word that could pass for another, such as a Cyrillic а among Latin letters. A word
 * entirely in one other alphabet keeps its letters if one of them gives it away, as the Д does in Дом. A mark on i or j
 * can take the place of its dot, so it gets a name unless the two make one letter, as in í.
 */
function nameLookAlikes(word: string): string {
  const foreign = !/[A-Za-z]/u.test(word)
    && foreignWords.some(({ alphabet, giveaway }) => alphabet.test(word) && giveaway.test(word));
  return word.replace(/([\p{L}\p{N}])(\p{M}*)/gu, (letter: string, character: string, marks: string) =>
    (foreign || isPlainLatin(character) ? character : unicodeName(character))
    + (/\p{Soft_Dotted}/u.test(character) && [...letter.normalize('NFC')].length > 1 ? [...marks].map(unicodeName).join('') : marks));
}

/** What the person reads. Each part that they could miss or mistake for something else gets a name. */
export function showUnseenCharacters(text: string): string {
  const nameWords = (part: string) => part.replace(/[\p{L}\p{M}\p{N}]+/gu, nameLookAlikes);
  let shown = '';
  let end = 0;
  for (const match of text.matchAll(emojiOrUnseen)) {
    shown += nameWords(text.slice(end, match.index)) + nameUnseen(match[0], match[1]);
    end = match.index + match[0].length;
  }
  return shown + nameWords(text.slice(end));
}

export function containsRightToLeftText(text: string): boolean {
  return rightToLeft.test(text);
}
