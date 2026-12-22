import { buildGamingRequestRequirements, gamingClaimWords, gamingLexicalTokens, gamingRecipeIdentity, gamingSourceTopicTerms, gamingSubjectAmount, gamingSubjectFact,
  type GamingRetrievalPolicyInput } from './gamingRetrievalPolicy.js';
import { gamingRegistrySourceGameMatchesRequest } from './gamingGameRegistry.js';

const statements = (text: string) => text.normalize('NFKC').split(/\n+|;\s*|(?<=[.!?])\s+/u);
const subject = (text: string) => gamingLexicalTokens(text.replace(/^(?:the|a|an|your)\s+/iu, '')).join(' ');
const price = /\b(?:costs?|sells? for|priced at|price is)\s+(\d+(?:\.\d+)?)\b/iu;
const acquisition = /\b(buy|purchase|sells?|offers|stocks|find|get|collect|obtain|drops?|loot)\s+(?=(.{1,160}))/gu;

function acquiredObject(words: string, object: string, purchase: boolean): boolean {
  for (const [, verb, tail] of words.matchAll(acquisition)) {
    if (purchase && !/^(?:buy|purchase|sells?|offers|stocks)$/u.test(verb)) continue;
    const item = tail.split(/\s+(?:in|at|from|for|with|near|after|before|by|when|if|and|on|to)\b|[,.;]/u, 1)[0];
    if (item === object) return true;
  }
  return words.includes(object + ' is sold ') || words.includes(object + ' is available ')
    || !purchase && (words.includes(object + ' is located ') || words.includes(object + ' is found '));
}

/** A topic hit alone cannot fill a specific item, price, duration or purchase
 * request. Use only the original question and the offered text. Several
 * independent passages may satisfy different parts of the same request. */
export function gamingPassageAddressesRequest(input: GamingRetrievalPolicyInput, text: string, complete = true): boolean {
  if (input.mode !== 'guide') return true;
  const checks: Array<(line: string) => boolean> = [];
  const clauses = input.prompt.split(/[?!;]|\s+and\s+(?=(?:where|how|what|who)\b)/iu).filter(part => part.trim());
  for (const clause of clauses) {
    // A reward belongs to its drop source. A guardian belongs to the
    // guarded object. A tactic or a location alone proves neither relation.
    const reward = /\bwhat (?:does|do) ([^,!?;]{1,100}?) drop\b/iu.exec(clause);
    const guardian = /\b(?:who|(?:which|what) (?:boss|enemy|character)) (?:guards?|protects?) ([^,.!?;]{1,100})/iu.exec(clause);
    if (reward || guardian) {
      const entity = subject(reward?.[1] ?? guardian![1].split(/\s+(?:in|on|after|before)\s+/iu, 1)[0]);
      if (entity) {
        // The interpolated name contains only letters, digits and spaces.
        const relation = reward
          ? new RegExp('(?:^| )' + entity + ' (?:drops?|yields?|awards?) .|. (?:is |are )?dropped by ' + entity + '(?: |$)', 'u')
          : new RegExp('. (?:guards?|protects?) ' + entity + '(?: |$)|(?:^| )' + entity + ' (?:is |are )?(?:guarded|protected) by .', 'u');
        checks.push(words => relation.test(words));
      }
      continue;
    }
    const amount = /\bhow (?:much|many \p{L}+) (?:does|do) ([^,!?;]{1,100}?) (cost|sell for)\b/iu.exec(clause);
    const task = /\b(?:where (?:can|do|should) (?:i|we|you) (buy|purchase|get)|how (?:do|can|should) (?:i|we|you) (craft|beat|defeat)|how long does it take to (craft|make))\s+([^,.!?;]{1,100})/iu.exec(clause);
    if (!amount && !task) continue;
    // Named mission/quest completion already checks the entire bound route,
    // including the objective. Its heading need not repeat the noun “quest”.
    if (task?.[2] && buildGamingRequestRequirements(input).some(part => part.completionTitle)) continue;
    const object = subject(amount?.[1] ?? task![4].split(/\s+(?:in|on|without|with|early|before|after|using|at|and)\s+/iu, 1)[0]);
    if (!object || /^(?:it|this|that|them|one)$/u.test(object)) continue;
    checks.push(words => {
      if (!(' ' + words + ' ').includes(' ' + object + ' ')) return false;
      if (amount) {
        const cost = price.exec(words);
        return !!cost && (' ' + words.slice(0, cost.index).trimEnd()).endsWith(' ' + object)
          && (amount[2].toLowerCase() === 'cost' || cost[0].startsWith('sell'));
      }
      if (task![3]) return /\b(?:second|minute|hour|day|turn|instant|instantly)\b/u.test(words);
      if (!task![1]) return true;
      // “Buy X for Y” binds the purchase to X. A mention of Y in the
      // complement does not make this a place to buy Y.
      return acquiredObject(words, object, task![1].toLowerCase() !== 'get');
    });
  }
  if (!checks.length || !complete && clauses.length > checks.length) return true;
  const lines = statements(text).map(gamingClaimWords);
  return complete ? checks.every(check => lines.some(check)) : checks.some(check => lines.some(check));
}

/** Compare independently owned facts before a compact selection can hide a
 * disagreement. Retain the condition and unit in each comparison. Never
 * resolve competing claims by article order or by the model's choice.
 * `recipes` is off where a reading compares them: an optional ingredient or
 * another game mode is no disagreement, and words cannot tell. */
export function hasGamingProseConflict(input: GamingRetrievalPolicyInput, texts: readonly string[], beforeSelection = false, compareRecipes = true): boolean {
  const values = new Map<string, string>();
  const denied = new Set<string>();
  const recipes = new Map<string, string>();
  const directions = new Map<string, boolean>();
  const question = new Set(gamingLexicalTokens(input.prompt));
  const crafting = compareRecipes && /\b(?:craft|crafting|recipe|make|making|ingredients?)\b/iu.test(input.prompt);
  for (const text of texts) for (const raw of statements(text)) {
    let line = raw.trim();
    if (!line || line.length > 512 || line.endsWith('?')) continue;
    const scope = /^in (?:the game )?([^,]{1,100}),\s*/iu.exec(line);
    if (scope && input.game && gamingRegistrySourceGameMatchesRequest(scope[1], input.game)) line = line.slice(scope[0].length);
    // Detect a direct instruction and its explicit denial, in either order.
    // Compare the complete action including method, quantity and conditions.
    const polarity = /^(?:you\s+)?(cannot|can['’]t|must not|should not|do not|don['’]t|never)\s+/iu.exec(line);
    const direction = gamingClaimWords(polarity ? line.slice(polarity[0].length)
      : line.replace(/^you (?:can|must|should)\s+/iu, ''));
    if (direction.includes(' ') && direction.split(' ').some(word => question.has(word))) {
      if (directions.has(direction) && directions.get(direction) !== Boolean(polarity)) return true;
      directions.set(direction, Boolean(polarity));
    }
    if (!/\b(?:has|have|contains?|spans?|consists|costs?|sells?|price|priced|craft|make|requires?|needs?)\b/iu.test(line)) continue;
    const count = /^(.{1,100}?)\s+((?:has|have|contains?|spans?|consists of)\s+.+)$/iu.exec(line);
    const cost = /\b(?:costs?|sells? for|priced at|price is)\s+/iu.exec(line);
    if (count || cost) {
      const prefix = (count ? count[1] : line.slice(0, cost!.index)).trim();
      const owner = subject(prefix.replace(/\s+(?:(?:do|does) not|do(?:es)?n['’]t|never|no longer)$/iu, ''));
      const negated = owner !== subject(prefix);
      if (!owner.split(' ').some(word => question.has(word))) continue;
      const fact = count && gamingSubjectFact(count[2]);
      const amount = cost && price.exec(gamingClaimWords(line));
      const field = fact && fact.relation === 'count' ? [fact.unit, fact.condition, fact.value]
        : amount ? ['price', amount.input.slice(amount.index + amount[0].length), gamingSubjectAmount(amount[1])] : undefined;
      if (field) {
        const key = JSON.stringify([owner, field[0], field[1]]);
        if (negated) denied.add(key + ':' + field[2]);
        if (negated ? values.get(key) === field[2]
          : denied.has(key + ':' + field[2]) || values.has(key) && values.get(key) !== field[2]) {
          // A single intact record with a typed count retains both competing
          // values through the final claims check and its contradiction receipt.
          // With more than one record, selection could hide one side.
          if (beforeSelection && texts.length === 1 && fact?.relation === 'count'
            && buildGamingRequestRequirements(input).some(part => part.relation === 'subject' && part.terms.join(' ') === owner)) continue;
          return true;
        }
        if (!negated) values.set(key, field[2]);
      }
    }
    if (!crafting) continue;
    const unbound = scope && line === raw.trim();
    const assertion = unbound ? line.slice(scope[0].length) : line;
    const negative = /^(?:you\s+)?(?:cannot|can['’]t|must not|can no longer)\s+(?:craft|make)\s+([^,]{1,100}?)(?:\s+(?:with|using|from)\s+(.+)|[.!]?$)/iu.exec(assertion);
    const target = negative?.[1] ?? /^(?:to craft|to make)\s+([^,]{1,100}),/iu.exec(assertion)?.[1]
      ?? /^(?:crafting |making )?([^,]{1,100}?)\s+(?:requires?|needs?|is crafted with)\s+/iu.exec(assertion)?.[1];
    if (!target) continue;
    const terms = gamingSourceTopicTerms(target);
    if (!terms.length || !terms.every(word => question.has(word))) continue;
    const item = terms.join(' ');
    // A new, unbound named scope on the same item's recipe is not proof
    // about the requested game, even when that name is outside the registry.
    if (unbound && /^\p{Lu}/u.test(scope[1])) return true;
    const recipe = gamingRecipeIdentity(negative ? 'To craft ' + target + ', use ' + (negative[2] ?? '') : assertion,
      { terms, requirement: item, ingredientQuantities: true });
    if (negative) {
      if (!negative[2] || !recipe) denied.add(item);
      else denied.add(item + ':' + recipe);
    } else if (recipe) {
      if (recipes.has(item) && recipes.get(item) !== recipe) return true;
      recipes.set(item, recipe);
    }
    if (recipes.has(item) && (denied.has(item) || denied.has(item + ':' + recipes.get(item)))) return true;
  }
  return false;
}
