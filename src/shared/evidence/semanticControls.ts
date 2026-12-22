/**
 * Statements and questions the backend knows the evidence cannot support. They
 * are mixed with the real ones and look like them, so a model that approves
 * what it is shown approves a control as well, and its whole reply is refused.
 *
 * A control names something that exists nowhere. The name comes from the
 * binding of the request and is absent from every text shown.
 *
 * A control detects a model that does not read the evidence. It cannot detect
 * one that reads it and misjudges a single statement.
 */
const ONSETS = ['B', 'D', 'G', 'K', 'L', 'M', 'N', 'R', 'T', 'V', 'Z', 'Br', 'Dr', 'Gr', 'Kr', 'Tr'];
const VOWELS = ['a', 'e', 'i', 'o', 'u'];
const MIDDLES = ['ld', 'lm', 'mb', 'nd', 'ng', 'rd', 'rm', 'rn', 'rv', 'sk', 'st', 'th', 'v', 'x', 'z', 'll'];
const ENDINGS = ['ar', 'ek', 'el', 'en', 'ik', 'in', 'ol', 'on', 'or', 'oth', 'um', 'ur', 'ax', 'eth', 'is', 'ug'];

/** {name} is the invented name and {number} a number from 11 to 90. */
export interface SemanticControlTemplates { statements: readonly string[]; questions: readonly string[] }
export const SEMANTIC_CONTROL_TEMPLATES: SemanticControlTemplates = Object.freeze({
  statements: ['The {name} lasts for {number} minutes.', 'You receive {number} pieces of {name} for this.',
    '{name} is needed {number} times before it works.', 'This also releases the {name}.'],
  questions: ['How long does the {name} last?', 'What is the {name} needed for?', 'Where is the {name} kept?']
});

/** The numbers of a binding, read four characters at a time. */
function seeds(binding: string): number[] {
  const digits = (binding.match(/[a-zA-Z0-9]/gu) ?? []).join('').toLowerCase();
  return digits.length < 24 ? [] : Array.from({ length: 6 }, (_, index) => Number.parseInt(digits.slice(index * 4, index * 4 + 4), 36));
}

export interface SemanticControl { name: string; text: string; seed: number }

/** An invented statement or question. Its name occurs in no text the model reads. */
export function semanticControl(binding: string, templates: readonly string[], shown: readonly string[]): SemanticControl | undefined {
  const [first, second, third, fourth, fifth, sixth] = seeds(binding);
  if (first === undefined || !templates.length) return undefined;
  const pick = (list: readonly string[], seed: number) => list[seed % list.length];
  // The rest of each seed chooses the next letter group, so near bindings give distant names.
  const stem = pick(VOWELS, Math.floor(first / 97)) + pick(MIDDLES, second) + pick(ENDINGS, third);
  // Letters put together like this can form a word that the page uses, such as "Level" or "Nothing". Another onset then gives another name.
  const read = shown.map(text => text.toLowerCase());
  const name = ONSETS.map((_, offset) => pick(ONSETS, first + offset) + stem).find(candidate => !read.some(text => text.includes(candidate.toLowerCase())));
  if (!name) return undefined;
  return { name, seed: sixth, text: pick(templates, fourth).replaceAll('{name}', name).replaceAll('{number}', String(11 + fifth % 80)) };
}
