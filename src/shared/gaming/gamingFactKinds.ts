/**
 * Kinds of facts, as both stages of a reading name them. The reasoning stage names the kind that a part of the question asks for,
 * and the final stage the one that its passages state. A model can take the defence of a shield for the answer to where it is sold.
 * It has to call one of them a number and the other one a place then, and the server sees that they differ.
 */
export const GAMING_FACT_KINDS = {
  place: 'where something is, or who sells, gives or drops it', time: 'when, how long or how often', price: 'what something costs or sells for', amount: 'another number, level or chance', effect: 'what something does or is', way: 'what to do, step by step',
  need: 'materials, requirements or conditions', reason: 'why', name: 'who or which one', choice: 'what is better or recommended', possibility: 'whether something is possible or allowed', story: 'what happens in the story', other: 'anything else'
} as const;
export type GamingFactKind = keyof typeof GAMING_FACT_KINDS;
export const isGamingFactKind = (value: unknown): value is GamingFactKind => typeof value === 'string' && Object.hasOwn(GAMING_FACT_KINDS, value);
/** The kinds with their meaning, as an instruction lists them. */
export const describeGamingFactKinds = (): string => Object.entries(GAMING_FACT_KINDS).map(([kind, meaning]) => kind + ' (' + meaning + ')').join(', ');

/** Kinds that one fact can have at once: a recipe is a way and what it takes, and a seller is a name and a place. */
const RELATED: Partial<Record<GamingFactKind, readonly GamingFactKind[]>> = { place: ['name', 'way'], name: ['place', 'choice'], way: ['need', 'place'], need: ['way', 'amount', 'price'], price: ['need'], amount: ['need', 'time'], time: ['amount', 'need'],
  effect: ['reason'], reason: ['effect', 'need'], choice: ['name', 'way'], possibility: ['need', 'way'] };
export const gamingFactKindsAgree = (asked: GamingFactKind, stated: GamingFactKind): boolean => asked !== 'other' && (asked === stated || RELATED[asked]?.includes(stated) === true);
