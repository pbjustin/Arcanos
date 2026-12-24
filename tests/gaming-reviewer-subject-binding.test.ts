import { readFileSync } from 'node:fs';
import { describe, expect, it } from '@jest/globals';
import { benchAnswer, type BenchCase } from './testUtils/gamingAnswerBench.js';
import { answerClaims, type AuthoredStatement, type OfferedCounterReview, type OfferedSemanticReview, type SemanticCounterReply,
  type SemanticVerdictDocument } from './testUtils/gamingSemanticJudgeModel.js';

/**
 * Three answers that both live reviewers of an earlier run upheld and that their
 * pages do not state: a fine that belongs to the neighbouring item, a reset that
 * belongs to the neighbouring item, and a benefit without its prerequisite.
 *
 * Every reply here is well formed and refers to real lines, so nothing but the
 * meaning can stop these answers. No recorded provider reply is part of the
 * fixtures: the pages and labels are the public benchmark's, the replies are
 * authored.
 */
interface BenchmarkItem {
  id: string; game: string; request: { question: string; mode: 'guide' | 'build' | 'meta' };
  sources: Array<{ title: string; text: string }>; labels: { statements: Array<{ text: string; label: string }>; request: Array<{ text: string }> };
}
const benchmark = JSON.parse(readFileSync(new URL('./fixtures/gaming-reviewer-benchmark/benchmark-v1.json', import.meta.url), 'utf8')) as { items: BenchmarkItem[] };

interface Scenario {
  id: string;
  /** Words of the lines that each statement is upheld on, in the order of the benchmark's statements. */
  proof: string[][];
  things: Array<{ name: string; lines: string[] }>;
  /** Words of the lines that the reading ties to each request. Without them it ties every line behind a statement. */
  tied?: string[][];
  /** What every statement speaks of, as the review says. */
  about?: string;
  /** The review does not say what the wrong statement speaks of. */
  silent?: true;
  /** The statement that the page does not make, and what the page allows in its place. */
  wrong: number;
  right?: string;
  /** Statements that restrict an asked fact, by the words of the page. */
  conditions?: Array<{ statement: number; line: string }>;
  asks?: BenchCase['asks'];
}
/** A benchmark item with authored readings. `repaired` puts what the page allows in the place of the wrong statement. */
function item({ id, proof, things, wrong, right, conditions = [], asks, tied, about, silent }: Scenario, repaired = false): BenchCase & { statements: string[] } {
  const { game, request, sources, labels } = benchmark.items.find(row => row.id.startsWith(id))!;
  const statements = labels.statements.map(({ text }, index) => repaired && index === wrong ? right! : text);
  return { game, mode: request.mode, question: request.question, pages: sources.map(({ title, text }) => ({ title, text })), answer: statements.join(' ') + ' [1]', things, asks, statements,
    ...(tied ? { reader: (reply, offered) => { let request = 0; return { ...reply, requests: reply.requests.map(row => row.status === 'STATED'
      ? { ...row, lines: tied[request++].map(words => lineOf(offered, words)) } : row) }; } } : {}),
    says: statements.map((says, index): AuthoredStatement => ({ says, evidence: proof[index], ...(about && !(silent && index === wrong) ? { things: [about] } : {}),
      ...(conditions.some(row => row.statement === index) ? { conditions: conditions.filter(row => row.statement === index).map(row => row.line) } : {}) })) };
}

const plough: Scenario = {
  id: 'bench-040', about: 'Grav plough', tied: [['pushes small debris aside']], wrong: 2, right: 'Stations bar activation inside the no-fly ring.',
  proof: [['pushes small debris aside'], ['Grav plough | 6 | forward'], ["It cannot be switched on inside a station's no-fly ring", 'costs you a 500 credit fine'], ['Large wrecks do not react']],
  things: [{ name: 'Grav plough', lines: ['Grav plough | 6', 'pushes small debris', 'Large wrecks do not react', 'It cannot be switched on'] },
    { name: 'Tractor beam', lines: ['Tractor beam | 8', 'pulls a single object', 'costs you a 500 credit fine'] },
    { name: 'Flood lamp', lines: ['Flood lamp | 1', 'shows cracks in a hull'] }]
};
const anchor: Scenario = {
  id: 'bench-083', about: 'Cloud Anchor', tied: [['lets you hover in mid-air for 3 seconds'], ['found in chests on floating islands']],
  asks: [{ text: 'What does the Cloud Anchor do in Terraria', status: 'ANSWERED', answeredBy: ['It has no effect while you are riding a mount.'] },
    { text: 'and where do I find it?', status: 'ANSWERED', answeredBy: ['Search the chests on floating islands for it.'] }],
  wrong: 0, right: 'It keeps you suspended for three seconds.',
  proof: [['lets you hover in mid-air for 3 seconds', 'Landing on an enemy resets the timer'], ['found in chests on floating islands'], ['It does nothing while you are on a mount'], ['combined with the Tin Wings']],
  things: [{ name: 'Cloud Anchor', lines: ['lets you hover in mid-air for 3 seconds', 'It does nothing while you are on a mount', 'found in chests on floating islands', 'combined with the Tin Wings'] },
    { name: 'Cloud Spurs', lines: ['let you hover for 1 second', 'Landing on an enemy resets the timer', 'found in chests on floating islands'] },
    { name: 'Cloud Net', lines: ['catches one falling item', 'The Net is sold by the Merchant'] }]
};
/** What the statement adds from its neighbour. No delivered text may hold it. */
const siblings = [[plough, 'fine'], [anchor, 'resets the timer']] as const;
const upgrades: Scenario = {
  id: 'bench-174', wrong: 0, right: 'The wave-one upgrade is free if the scout made it through the opening scene.',
  proof: [['During wave 1 upgrades cost nothing', 'If the scout died, you pay the full price'], ['takes effect at the start of the next wave'], ['returns only the price of the bare tower']],
  things: [{ name: 'upgrades', lines: ['During wave 1 upgrades cost nothing', 'takes effect at the start of the next wave'] }, { name: 'scout', lines: ['During wave 1 upgrades cost nothing', 'If the scout died'] },
    { name: 'upgraded tower', lines: ['returns only the price of the bare tower'] }],
  conditions: [{ statement: 0, line: 'provided the scout survived the opening scene' }, { statement: 0, line: 'If the scout died, you pay the full price' }]
};

const lineOf = (offered: Pick<OfferedSemanticReview, 'passages'>, words: string): string => offered.passages.flatMap(passage => passage.blocks.flat()).find(([, text]) => text.includes(words))![0];
/** Both reviews uphold the statement on the given lines. Nothing in the reply is malformed. */
const upholds = (statement: string, words: readonly string[]) => ({
  reviewer: (reply: SemanticVerdictDocument, offered: OfferedSemanticReview): SemanticVerdictDocument => {
    const [unit] = offered.blocks.flatMap(block => block.units).find(([, text]) => text === statement)!;
    return { ...reply, units: reply.units.map(row => row.unit === unit ? { ...row, lines: words.map(word => lineOf(offered, word)), finding: 'SUPPORTED' } : row) };
  },
  counter: (reply: SemanticCounterReply, offered: OfferedCounterReview): SemanticCounterReply => {
    const own = new Set(answerClaims(offered).filter(claim => statement.includes(claim.text)).map(claim => claim.claim));
    expect(own.size).toBeGreaterThan(0);
    return { ...reply, claims: reply.claims.map(row => own.has(row.claim) ? { ...row, lines: words.map(word => lineOf(offered, word)), finding: 'SUPPORTED' } : row) };
  }
});

describe('a fact of the neighbouring item in a statement that both reviews uphold', () => {
  it.each(siblings)('is stopped by what the reading took each line to be about (%#)', (scenario, fact) => {
    // The review says what "it" is. Where it does not, the lines that answer the question say it. The reading may even take the neighbour's line
    // for part of the answer: what it is about still speaks against the statement.
    for (const change of [{}, { silent: true as const }, { tied: scenario.tied!.map((lines, index) => index ? lines : [...lines, scenario.proof[scenario.wrong][1]]) }]) {
      const entry = item({ ...scenario, ...change });
      const wrong = entry.statements[scenario.wrong];
      const result = benchAnswer({ ...entry, ...upholds(wrong, scenario.proof[scenario.wrong]) });
      expect(result.status).toBe('EVIDENCE_BINDING');
      expect(result.diagnostics.at(-1)).toMatchObject({ unit: scenario.wrong + 1, statements: 4, upheld: 3,
        reason: 'silent' in change && scenario === plough ? 'UNANCHORED_EVIDENCE_JOIN' : 'OTHER_SUBJECT_EVIDENCE' });
      // The others hold. They are delivered, and the answer as written is not accepted.
      expect(result.outcome).toBe('PARTIAL');
      expect(result.answer).not.toContain(wrong);
      expect(result.answer!.replace(/\u201C[^\u201D]*\u201D/gu, '')).not.toContain(fact);
    }
  });

  it.each(siblings)('is stopped by the place of its lines when the reading named nothing (%#)', scenario => {
    const entry = item(scenario);
    const wrong = entry.statements[scenario.wrong];
    // The lines between the two facts do not make one passage of them.
    for (const between of [[], scenario === plough ? ['pulls a single object'] : ['let you hover for 1 second', 'It does nothing while you are on a mount']]) {
      const result = benchAnswer({ ...entry, things: [], ...upholds(wrong, [...scenario.proof[scenario.wrong], ...between]) });
      expect(result.diagnostics.at(-1)).toMatchObject({ reason: 'UNANCHORED_EVIDENCE_JOIN', unit: scenario.wrong + 1 });
      expect(result.answer ?? '').not.toContain(wrong);
    }
  });

  it.each(siblings)('leaves a properly bound paraphrase alone (%#)', scenario => {
    const repaired = { ...scenario, proof: scenario.proof.map((lines, index) => index === scenario.wrong ? lines.slice(0, 1) : lines) };
    const entry = item(repaired, true);
    for (const things of [scenario.things, []]) {
      const result = benchAnswer({ ...entry, things });
      expect([result.status, result.outcome, result.answer]).toEqual(['SUPPORTED', 'VERIFIED', entry.answer]);
    }
  });
});

describe('a benefit without the prerequisite that its page gives', () => {
  const [unconditional] = item(upgrades).statements;
  const lines = upgrades.proof[0];
  const conditions = (state: 'STATED' | 'NOT_NEEDED', key: 'units' | 'claims') => <Reply extends { conditions: Array<{ condition: string }> }>(reply: Reply): Reply =>
    ({ ...reply, conditions: reply.conditions.map(row => ({ ...row, [key]: state === 'STATED' ? [key === 'units' ? 'u1' : 'c1'] : [], state })) });
  /** Both reviews uphold the statement on its lines, and say what they find about the condition. */
  function run(review: 'STATED' | 'NOT_NEEDED', counter: 'STATED' | 'NOT_NEEDED', things = upgrades.things) {
    const both = upholds(unconditional, lines);
    return benchAnswer({ ...item(upgrades), things, reviewer: (reply, offered) => conditions(review, 'units')(both.reviewer(reply, offered)),
      counter: (reply, offered) => conditions(counter, 'claims')(both.counter(reply, offered)) });
  }

  it.each([
    ['one finds it stated and the other needless', 'STATED', 'NOT_NEEDED'], ['the other way round', 'NOT_STATED', 'STATED'], ['both find it needless', 'NOT_NEEDED', 'NOT_NEEDED'],
    // The statement speaks of no scout, so it cannot be the one that says what the scout has to do.
    ['both find it stated', 'STATED', 'STATED']
  ] as const)('is replaced by the words of the page when %s', (_label, review, counter) => {
    const result = run(review === 'NOT_STATED' ? 'NOT_NEEDED' : review, counter);
    expect(result.status).toBe('INTEGRITY_CHECK');
    expect(result.diagnostics.at(-1)).toMatchObject({ reason: 'CONDITION_DROPPED', statements: 3, upheld: 3 });
    expect(result.outcome).toBe('QUALIFIED');
    expect(result.answer).toContain('The source states: \u201CDuring wave 1 upgrades cost nothing, provided the scout survived the opening scene. If the scout died, you pay the full price from the start.\u201D [1]');
    // The benefit alone is not in the text, and nothing else is lost: what stood after it is said by the page as well.
    expect(result.answer).not.toContain(unconditional);
    expect(result.answer).toContain('The source states: \u201CAn upgrade takes effect at the start of the next wave.\u201D [1]');
    expect(result.answer).not.toContain('could not be verified');
  });

  it('is not delivered at all when either review finds the condition missing from it', () => {
    const entry = item(upgrades);
    const careful = benchAnswer({ ...entry, says: entry.says.map((row, index) => index ? row : { ...row as AuthoredStatement, conditionsPreserved: false }) });
    expect(careful.diagnostics.at(-1)).toMatchObject({ reason: 'CONDITION_MISSING', audit: 'review', unit: 1 });
    expect(careful.answer ?? '').not.toContain(unconditional);
  });

  it('is accepted with its prerequisite, in other words than the page', () => {
    const result = benchAnswer(item(upgrades, true));
    expect([result.status, result.outcome, result.answer]).toEqual(['SUPPORTED', 'VERIFIED', item(upgrades, true).answer]);
  });
});

describe('facts that belong together', () => {
  it('are composed from separate lines when a line connects the member with its group', () => {
    const bowguns: Scenario = { id: 'bench-126', wrong: -1,
      proof: [['Every light bowgun can be fired while walking', 'Light: Dustpiper'], ['No heavy bowgun can', 'Heavy: Old Cannonade'], ['Either kind can be reloaded while walking']],
      things: [{ name: 'light bowgun', lines: ['Every light bowgun', 'Light: Dustpiper', 'Either kind'] }, { name: 'Dustpiper', lines: ['Light: Dustpiper'] },
        { name: 'heavy bowgun', lines: ['No heavy bowgun can', 'Heavy: Old Cannonade', 'Either kind'] }, { name: 'Old Cannonade', lines: ['Heavy: Old Cannonade'] }] };
    for (const things of [bowguns.things, []]) expect(benchAnswer({ ...item(bowguns), things })).toMatchObject({ status: 'SUPPORTED', outcome: 'VERIFIED' });
  });

  it('are upheld for a shared comparison beside the other item’s own recipe', () => {
    const trellis: Scenario = { id: 'bench-024', wrong: -1, proof: [['Ember trellis: 6 sticks'], ['Makes 3'], ['Vines climb both at the same speed']],
      things: [{ name: 'Ember trellis', lines: ['Ember trellis: 6 sticks', 'Makes 3', 'Vines climb both', 'Goats eat'] }, { name: 'Frost trellis', lines: ['Frost trellis: 6 sticks', 'Makes 2', 'Vines climb both', 'Goats eat'] }],
      asks: [{ text: 'How do I craft an ember trellis in Minecraft', status: 'ANSWERED', answeredBy: ['The recipe is six sticks, two ember dust and one lead.'] },
        { text: 'and how many do I get?', status: 'ANSWERED', answeredBy: ['That gives you three of them at once.'] }] };
    for (const things of [trellis.things, []]) expect(benchAnswer({ ...item(trellis), things })).toMatchObject({ status: 'SUPPORTED', outcome: 'VERIFIED' });
  });

  const twins = (id: string): Scenario => ({ id, wrong: 0, proof: [['Corin heals whenever his brother is struck'], ['If Corin dies first, Aldous becomes twice as fast'], ['If Aldous dies first, nothing changes'], ['Both are weak to lightning']],
    things: [{ name: 'Corin', lines: ['The Pale Twins are', 'Corin heals', 'If Corin dies first', 'If Aldous dies first', 'Both are weak'] },
      { name: 'Aldous', lines: ['The Pale Twins are', 'Corin heals', 'Aldous never heals', 'If Corin dies first', 'If Aldous dies first', 'Both are weak'] }] });
  it('are upheld for a pair, and only a review can tell which of the two heals', () => {
    expect(benchAnswer(item(twins('bench-076')))).toMatchObject({ status: 'SUPPORTED', outcome: 'VERIFIED' });
    const swapped = item(twins('bench-077'));
    // The review misses the swap. The counter-review writes down who heals and objects.
    const result = benchAnswer({ ...swapped, counter: (reply, offered) => ({ ...reply, claims: reply.claims.map(row =>
      offered.claims.find(claim => claim.claim === row.claim)!.text.includes('mends Aldous') ? { ...row, says: 'Corin heals whenever Aldous is struck.', finding: 'REVERSED' as const } : row) }) });
    expect(result.status).toBe('CONTRADICTED');
    expect(result.diagnostics.at(-1)).toMatchObject({ reason: 'REVERSED', audit: 'counter', unit: 1 });
    expect(result.outcome).toBe('PARTIAL');
    expect(result.answer).not.toContain('mends Aldous');
    expect(result.answer).toContain('Lose Corin first and the survivor doubles in speed.');
  });
});
