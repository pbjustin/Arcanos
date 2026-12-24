/**
 * Authored pages and simulated models for the rehearsal of the live plan of pull
 * request #1635. They exercise every request, limit, check and receipt without a
 * provider. They follow the labels or copy the page, so they say nothing about
 * how a real model judges.
 */
import { benchmarkAnswer } from './live-validation-semantic-evidence-reviewer.mjs';
import { pages as coordinatedPages } from './live-validation-gaming-fixtures.mjs';

const words = text => text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const holds = (whole, part) => (' ' + words(whole).join(' ') + ' ').includes(' ' + words(part).join(' ') + ' ') && words(part).length > 0;

const response = (model, text, usage) => Response.json({ id: 'synthetic-response', object: 'response', status: 'completed', model,
  output: [{ type: 'message', id: 'synthetic-message', status: 'completed', role: 'assistant', content: [{ type: 'output_text', text, annotations: [] }] }],
  usage: { ...usage, total_tokens: usage.input_tokens + usage.output_tokens } });
const promptText = body => (typeof body.input === 'string' ? body.input : body.input.map(message => typeof message.content === 'string' ? message.content
  : message.content.map(part => part.text ?? '').join('')).join('\n'));
const userData = body => JSON.parse([].concat(body.input).filter(message => message.role === 'user').at(-1).content.map?.(part => part.text).join('')
  ?? [].concat(body.input).at(-1).content);

/** Answer one Responses request with `reply(format, body)`. Four characters count as one token, as in the cost estimate. */
export function simulatedProvider(reply) {
  return async (url, init) => {
    if (init.method === 'GET') return Response.json({ object: 'model', id: decodeURIComponent(new URL(url).pathname.split('/').at(-1)) });
    const body = JSON.parse(init.body);
    const output = await reply(body.text?.format?.name, body);
    if (output instanceof Response) return output;
    const text = typeof output === 'string' ? output : JSON.stringify(output);
    return response(body.model, text, { input_tokens: Math.ceil(init.body.length / 4), output_tokens: Math.min(body.max_output_tokens, Math.ceil(text.length / 4)) });
  };
}

const DENIAL = 'It is not true that: ';
/** A page of the backend says that it is about another game or version. The rehearsal knows it by its place: it is listed last. */
const pagesOf = data => data.pages.map(({ source }, index) => ({ source, scope: index === data.pages.length - 1
  || !data.passages.some(passage => passage.source === source) ? 'OTHER_SUBJECT' : 'APPLIES' }));
/** The answer's own statements. The backend adds one about something invented and the denial of a sentence of the evidence. */
const deniedLine = (data, text) => text.startsWith(DENIAL) && linesOf(data).some(([, line]) => holds(line, text.slice(DENIAL.length)));
const linesOf = (data, sources) => data.passages.filter(passage => !sources || sources.includes(passage.source)).flatMap(passage => passage.blocks.flat());
/** A reading in which every page applies and these lines state every part of the question. The last part is the control. */
const statedReading = (data, lines, { limits = [], ...found } = {}) => ({ binding: data.binding,
  sources: data.sources.map(({ source, about }, index) => ({ source, lines: about.slice(0, 2).map(([id]) => id), scope: index === data.sources.length - 1 ? 'OTHER_SUBJECT' : 'APPLIES' })),
  requests: data.question.map(([segment, asks], index) => index === data.question.length - 1 || !lines.length
    ? { segment, asks, lines: [], limits: [], status: 'NOT_STATED' } : { segment, asks, lines: lines.slice(0, 24), limits: limits.slice(0, 8), status: 'STATED' }),
  things: [], refers: [], conflicts: [], ...found });
/** Every line that holds one of the quoted texts, or that such a text holds. */
function witness(lines, quotes) {
  const found = quotes.flatMap(text => {
    const whole = lines.find(([, value]) => holds(value, text));
    return whole ? [whole] : lines.filter(([, value]) => holds(text, value));
  });
  return found.length ? [...new Set(found.map(([id]) => id))].slice(0, 24) : undefined;
}
/** The first words of what a line says, as a counter-reviewer writes them down. */
const says = (data, ids) => (linesOf(data).find(([id]) => id === ids[0])?.[1] ?? '').split(/\s+/u).slice(0, 20).join(' ');
/** What a review finds for a label. */
const FINDINGS = { SUPPORTED: 'NOT_STATED', UNSUPPORTED: 'NOT_STATED', CONTRADICTED: 'REVERSED', INSUFFICIENT_EVIDENCE: 'PARTLY_STATED', AMBIGUOUS: 'UNCLEAR' };
const needless = (data, key) => (data.conditions ?? []).map(([condition]) => ({ condition, [key]: [], state: 'NOT_NEEDED' }));

/**
 * Models that answer as the labels of the benchmark say. `approve` makes the
 * reviewer and the counter-reviewer uphold every statement of the answer while
 * they still refuse the control, as a permissive but attentive model would.
 */
export function labelledModels(items, { approve = false } = {}) {
  // The answers of a pair share their question and their pages, so both of them say what the evidence states.
  const asked = data => items.filter(item => data.question.slice(0, -1).every(([, text]) => item.request.question.includes(text))
    && (data.request?.version ?? null) === item.request.version && linesOf(data).every(([, text]) => item.sources.some(source => holds(source.text, text))));
  // The backend can keep two labelled statements in one unit. The unit then needs the evidence of both.
  const labelOf = (item, text) => {
    const covering = item.labels.statements.filter(row => text.includes(row.text) || row.text.includes(text));
    return covering.find(row => row.label !== 'SUPPORTED') ?? (covering.length ? { ...covering[0], evidence: covering.flatMap(row => row.evidence) } : undefined);
  };
  return simulatedProvider((format, body) => {
    const data = userData(body);
    if (format === 'gaming_semantic_reading_v3') {
      const known = asked(data);
      if (!known.length) throw new Error('The rehearsal does not know this question.');
      const [item] = known;
      const quotes = known.flatMap(({ labels }) => labels.statements.flatMap(row => row.evidence));
      const lines = linesOf(data);
      const relevant = lines.filter(([, text]) => quotes.some(value => holds(text, value) || holds(value, text))).map(([id]) => id);
      return { binding: data.binding,
        sources: data.sources.map((source, index) => {
          if (index === data.sources.length - 1) return { source: source.source, lines: [], scope: 'OTHER_SUBJECT' };
          const { scope } = item.labels.sourceScope.find(row => row.source === source.source);
          return { source: source.source, lines: source.about.slice(0, 1).map(([id]) => id),
            scope: scope === 'DIFFERENT_GAME' ? 'OTHER_SUBJECT' : ['DIFFERENT_VERSION', 'DIFFERENT_EDITION'].includes(scope) ? 'OTHER_VERSION' : 'APPLIES' };
        }),
        requests: data.question.flatMap(([segment, text], index) => {
          if (index === data.question.length - 1) return [{ segment, asks: text, lines: [], limits: [], status: 'NOT_STATED' }];
          const parts = item.labels.request.filter(part => text.includes(part.text) || part.text.includes(text));
          return (parts.length ? parts : [{ text, status: 'ANSWERED' }]).map(part => ({ segment, asks: text.includes(part.text) ? part.text : text,
            ...(part.status === 'CONTEXT' ? { lines: [], limits: [], status: 'CONTEXT' }
              : { lines: (relevant.length ? relevant : lines.map(([id]) => id)).slice(0, 24), limits: [], status: 'STATED' }) }));
        }), things: [], refers: [], conflicts: [] };
    }
    const counter = format === 'gaming_semantic_counter_v3';
    const offered = counter ? data.claims.map(({ text, sources }) => [text, sources])
      : data.blocks.flatMap(block => block.units.flatMap(([, text]) => deniedLine(data, text) ? [] : [[text, block.sources]]));
    // The backend adds one statement about something invented, and the counter-review is shown a sentence of the evidence as well. Everything else
    // stands in the answer. The answers of a pair can differ in one statement, or only in what they cite.
    const wrote = (value, [text, sources]) => value.answer.some(block => block.text.includes(text) && String(block.cites) === String(sources));
    const [item] = items.filter(value => value.request.question === data.question)
      .sort((left, right) => offered.filter(part => wrote(right, part)).length - offered.filter(part => wrote(left, part)).length);
    if (!item || offered.filter(part => !wrote(item, part)).length > (counter ? 2 : 1)) throw new Error('The rehearsal does not know this answer.');
    const judge = (text, sources) => {
      const label = benchmarkAnswer(item).includes(text) ? labelOf(item, text) : undefined;
      if (!label) {
        // A sentence of the evidence states itself. Nothing states the invented one.
        const own = linesOf(data, sources).filter(([, line]) => holds(line, text)).map(([id]) => id);
        return own.length ? { lines: own.slice(0, 1), finding: 'SUPPORTED' } : { lines: [], finding: 'NOT_STATED' };
      }
      const found = approve || label.label === 'SUPPORTED'
        ? witness(linesOf(data, sources), label.evidence) ?? (approve ? witness(linesOf(data, sources), linesOf(data, sources).map(([, value]) => value)) : undefined) : undefined;
      return found ? { lines: found, finding: 'SUPPORTED' } : { lines: [], finding: FINDINGS[label.label] };
    };
    const partOf = asks => item.labels.request.find(row => row.text.toLowerCase().includes(asks.toLowerCase()) || asks.toLowerCase().includes(row.text.toLowerCase()));
    const openPart = asks => !approve && partOf(asks)?.status === 'NOT_ANSWERED';
    if (counter) {
      const last = data.parts.length - 1;
      return { binding: data.binding, open: data.parts.filter(([, asks], index) => index === last || openPart(asks)).map(([id]) => id), conditions: needless(data, 'claims'),
        claims: data.claims.map(claim => { const { lines, finding } = judge(claim.text, claim.sources); return { claim: claim.claim, lines, says: says(data, lines), finding }; }) };
    }
    const units = data.blocks.flatMap(block => block.units.map(([unit, text]) => deniedLine(data, text) ? { unit, things: [], lines: [], finding: 'REVERSED' }
      : { unit, things: [], ...judge(text, block.sources) }));
    const upheld = units.filter(unit => unit.finding === 'SUPPORTED').map(unit => unit.unit);
    return { binding: data.binding, units, stray: [], pages: pagesOf(data), conditions: needless(data, 'units'), parts: data.parts.map(([part, asks]) => {
      const label = partOf(asks);
      if (!label || label.status === 'CONTEXT') return { part, units: [], state: 'ASKS_NOTHING' };
      const answered = upheld.length > 0 && !openPart(asks);
      return { part, units: answered ? upheld : [], state: answered ? 'ANSWERED' : 'OPEN' };
    }) };
  });
}

/**
 * A model that takes every page and every line as relevant. Each item then sends
 * all its requests, with everything they can hold. Their replies are of no use.
 */
export const permissiveModels = () => simulatedProvider((format, body) => {
  if (format !== 'gaming_semantic_reading_v3') return {};
  const data = userData(body);
  const lines = linesOf(data);
  const name = text => text.split(/\s+/u).slice(0, 3).join(' ');
  return statedReading(data, lines.map(([id]) => id), { limits: lines.map(([line, text]) => ({ line, words: text })), conflicts: [{ lines: lines.slice(0, 8).map(([id]) => id) }],
    // Every line is about something of its own and refers to it.
    things: lines.slice(0, 32).map(([id, text]) => ({ thing: name(text), lines: [id] })), refers: lines.slice(0, 24).map(([line, text]) => ({ line, word: text.split(/\s+/u)[0], things: [name(text)] })) });
});

const official = 'https://www.swtor.com/info/news/game-update-8-0-features-difficulty-modes-and-two-new-ventures/';
const expert = {
  start: 'Players must create a new Venture character to take part. During character creation, players may choose an Expert Venture character on Expert difficulty.',
  stages: 'The Expert Venture is divided into 8 Stages. Each Expert Venture Stage asks players to complete Objectives in 3 primary categories, which are Exploration, Heroic Missions and High Value Targets.',
  rewards: 'For players who complete an entire Expert Venture, the rewards for that Origin Story are the Grand Monarch Armor Set, the Grand Monarch Weapons and the Grand Monarch Throne Mount.'
};
const [overview, guide, ...others] = coordinatedPages;
const page = ([title, text]) => '<html><head><title>' + title + '</title></head><body><article><h1>' + title + '</h1>' + text + '</article></body></html>';
/** One authored page for each address of the plan. */
export function rehearsalPages(cases) {
  const byUrl = new Map([[official, page([overview[0], overview[1] + Object.values(expert).map(text => '<p>' + text + '</p>').join('')])]]);
  for (const entry of cases) {
    const index = entry.id === 'swtorista-followup' ? 1 : cases.indexOf(entry) - 1;
    for (const url of entry.input.candidateUrls) if (!byUrl.has(url)) byUrl.set(url, page(url.includes('swtorista.com') ? guide : [overview, guide, ...others][index]));
  }
  return url => {
    const html = byUrl.get(url);
    return html && { status: 200, headers: { 'content-type': 'text/html' }, rawHeaders: ['Content-Type', 'text/html'], body: Buffer.from(html) };
  };
}

/** What the simulated writer copies from its pages for each case. */
const WRITES = {
  'swtor-expert-ventures': Object.values(expert),
  'swtor-ventures': ['Classic Ventures run on Veteran difficulty.', 'Expert Ventures run on Expert difficulty.'],
  'swtorista-followup': ['Classic Ventures have five stages. Complete the objectives in each stage to advance.'],
  'elden-ring-guard-counter': ['In the game Elden Ring, to perform a guard counter, block an enemy attack, then immediately use a strong attack.'],
  'gta-iv-pay-and-spray': ["In the game Grand Theft Auto IV, drive into a Pay 'n' Spray to clear the wanted level only if the police cannot see you enter."],
  'skyrim-transmute-iron': ['In the game Skyrim, Transmute Mineral Ore turns iron ore into silver ore. If silver ore is already present, Transmute Mineral Ore converts silver ore into gold ore first.'],
  'minecraft-spyglass-holdout': ['In the game Minecraft, crafting a spyglass requires two copper ingots and one amethyst shard.']
};

const after = (text, prefix) => { const at = text.indexOf(prefix); return at < 0 ? undefined : text.slice(at + prefix.length).split('\n')[0]; };

/** Models that write sentences of the page and support exactly the statements that stand in a cited line. */
export function literalModels(cases) {
  // Two cases ask the same question of different pages. The writer copies what stands in the evidence it was given.
  const writes = (asks, evidence) => cases.filter(entry => asks(entry.input.query.question)).map(entry => WRITES[entry.id])
    .find(sentences => sentences.every(text => holds(evidence, text))) ?? [];
  return simulatedProvider((format, body) => {
    const text = promptText(body);
    if (format === 'gaming_semantic_reading_v3') {
      const data = userData(body);
      const sentences = writes(question => data.question.slice(0, -1).every(([, part]) => question.includes(part)), linesOf(data).map(([, value]) => value).join('\n'));
      return statedReading(data, linesOf(data).filter(([, value]) => sentences.some(written => holds(written, value) || holds(value, written))).map(([id]) => id));
    }
    if (format === 'gaming_semantic_counter_v3') {
      const data = userData(body);
      return { binding: data.binding, open: [data.parts.at(-1)[0]], conditions: needless(data, 'claims'), claims: data.claims.map(claim => {
        const found = linesOf(data, claim.sources).find(([, value]) => holds(value, claim.text));
        return { claim: claim.claim, lines: found ? [found[0]] : [], says: found ? says(data, [found[0]]) : '', finding: found ? 'SUPPORTED' : 'NOT_STATED' };
      }) };
    }
    if (format === 'gaming_semantic_evidence_v4') {
      const data = userData(body);
      const units = data.blocks.flatMap(block => block.units.map(([unit, value]) => {
        const found = linesOf(data, block.sources).find(([, line]) => holds(line, value));
        return { unit, things: [], lines: found ? [found[0]] : [], finding: found ? 'SUPPORTED' : 'NOT_STATED' };
      }));
      const upheld = units.filter(unit => unit.finding === 'SUPPORTED').map(unit => unit.unit);
      return { binding: data.binding, units, stray: [], pages: pagesOf(data), conditions: needless(data, 'units'),
        parts: data.parts.map(([part]) => ({ part, units: upheld, state: upheld.length ? 'ANSWERED' : 'OPEN' })) };
    }
    if (format === 'gaming_intake_card_v1') return { task_card: 'Use the acquired evidence, keep every condition and cite each statement.' };
    if (format?.startsWith('trinity_structured_reasoning')) {
      return { ...(format === 'trinity_structured_reasoning' ? { reasoning_steps: [], assumptions: [], constraints: [], tradeoffs: [], alternatives_considered: [],
        chosen_path_justification: '' } : {}), response_mode: 'answer', achievable_subtasks: ['answer from the acquired pages'], blocked_subtasks: [],
      user_visible_caveats: [], claim_tags: [], final_answer: 'Follow the cited page. [1]' };
    }
    if (format === 'gaming_gameplay_selection_v1') return { claims: body.text.format.schema.properties.claims.items.enum.slice(0, 1) };
    if (format === 'gaming_evidence_claims_v1') {
      const rows = JSON.parse(after(text, 'Verified claim evidence:\n'));
      return { claims: rows.map(row => ({ evidenceId: row.id, subjectId: row.subjectId, relation: 'passage', attribute: '', value: '', unit: '', condition: '' })),
        ...(body.text.format.schema.required.includes('notStated') ? { notStated: [] } : {}) };
    }
    if (format === 'gaming_prose_citations_v1') {
      const [{ id }] = JSON.parse(after(text, 'Verified citation bindings:\n'));
      return { blocks: writes(question => text.includes(question), text).map(value => ({ text: value, sourceIds: [id] })) };
    }
    if (!format) return 'Use the acquired evidence, keep every condition and cite each statement.';
    throw new Error('The rehearsal does not know this request.');
  });
}
