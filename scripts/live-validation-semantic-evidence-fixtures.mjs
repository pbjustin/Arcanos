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
const quote = text => text.split(/\s+/u).slice(0, 12).join(' ');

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
const NO_DIFFERENCE = { subject: 'SAME', relation: 'SAME', amount: 'NONE', scope: 'SAME', limits: 'NONE' };
/** No simulated reader passes over a request, so what is left of a question asks for nothing. */
const restOf = data => (data.rest ?? []).map(([part]) => ({ part, asks: 'NOTHING' }));
const linesOf = (data, sources) => data.passages.filter(passage => !sources || sources.includes(passage.source)).flatMap(passage => passage.lines);
/** A reading in which every page applies and these lines state every part of the question. The last part is the control. */
const statedReading = (data, lines, limits = []) => ({ binding: data.binding,
  sources: data.sources.map(({ source, about }, index) => ({ source, lines: about.slice(0, 2).map(([id]) => id), scope: index === data.sources.length - 1 ? 'OTHER_SUBJECT' : 'APPLIES' })),
  requests: data.question.map(([segment, asks], index) => index === data.question.length - 1 || !lines.length
    ? { segment, asks, lines: [], limits: [], status: 'NOT_STATED' } : { segment, asks, lines: lines.slice(0, 24), limits: limits.slice(0, 8), status: 'STATED' }),
  otherSubjectLines: [], conflicts: [] });
/** Every line that holds one of the quoted texts, or that such a text holds, with words that stand in the first of them. */
function witness(lines, quotes) {
  const found = quotes.flatMap(text => {
    const whole = lines.find(([, value]) => holds(value, text));
    return whole ? [[whole, text]] : lines.filter(([, value]) => holds(text, value)).map(line => [line, line[1]]);
  });
  return found.length ? { lines: [...new Set(found.map(([[id]]) => id))].slice(0, 24), words: quote(found[0][1]) } : undefined;
}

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
    if (format === 'gaming_semantic_reading_v2') {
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
        }), otherSubjectLines: [], conflicts: [] };
    }
    const offered = format === 'gaming_semantic_counter_v2' ? data.claims.map(({ text, sources }) => [text.startsWith(DENIAL) ? text.slice(DENIAL.length) : undefined, sources])
      : data.blocks.flatMap(block => block.units.map(([, text]) => [deniedLine(data, text) ? undefined : text, block.sources]));
    const texts = offered.map(([text]) => text);
    // The invented statement belongs to no labelled answer. Every other statement of the answer does. Two answers can differ in what they cite alone.
    const own = offered.filter(([text]) => text !== undefined);
    const wrote = (value, [text, sources]) => value.answer.some(block => block.text.includes(text) && String(block.cites) === String(sources));
    const item = items.find(value => value.request.question === data.question && own.filter(part => wrote(value, part)).length === own.length - 1);
    if (!item) throw new Error('The rehearsal does not know this answer.');
    const judge = (text, sources) => {
      const label = benchmarkAnswer(item).includes(text) ? labelOf(item, text) : undefined;
      const found = label && (approve || label.label === 'SUPPORTED')
        ? witness(linesOf(data, sources), label.evidence) ?? (approve ? witness(linesOf(data, sources), linesOf(data, sources).map(([, value]) => value)) : undefined) : undefined;
      return { label, found };
    };
    const openPart = part => part !== undefined && part.status === 'NOT_ANSWERED';
    const partOf = asks => item.labels.request.find(row => row.text.toLowerCase().includes(asks.toLowerCase()) || asks.toLowerCase().includes(row.text.toLowerCase()));
    if (format === 'gaming_semantic_counter_v2') {
      const last = data.parts.length - 1;
      return { binding: data.binding, open: data.parts.filter(([, asks], index) => index === last || !approve && openPart(partOf(asks))).map(([id]) => id), claims: data.claims.map((claim, index) => {
        if (texts[index] === undefined) return { claim: claim.claim, ...witness(linesOf(data, claim.sources), [claim.text]), verdict: 'SUPPORTED' };
        const { label, found } = judge(texts[index], claim.sources);
        return found ? { claim: claim.claim, ...found, verdict: 'CONTRADICTED' }
          : { claim: claim.claim, lines: [], words: '', verdict: label?.label === 'CONTRADICTED' ? 'SUPPORTED' : 'NOT_STATED' };
      }) };
    }
    const units = data.blocks.flatMap(block => block.units.map(([unit, text]) => {
      if (deniedLine(data, text)) return { unit, lines: [], words: '', ...NO_DIFFERENCE, relation: 'OPPOSITE', verdict: 'CONTRADICTED' };
      const { label, found } = judge(text, block.sources);
      if (found) return { unit, ...found, ...NO_DIFFERENCE, verdict: 'SUPPORTED' };
      return { unit, lines: [], words: '', ...NO_DIFFERENCE, relation: 'NOT_STATED', verdict: !label || label.label === 'SUPPORTED' ? 'UNSUPPORTED' : label.label };
    }));
    const upheld = units.filter(unit => unit.verdict === 'SUPPORTED').map(unit => unit.unit);
    return { binding: data.binding, units, rest: restOf(data), pages: pagesOf(data), requests: data.requests.map(([request, asks]) => {
      const answered = upheld.length > 0 && (approve || !openPart(partOf(asks)));
      return { request, units: answered ? upheld : [], status: answered ? 'ANSWERED' : 'NOT_ANSWERED' };
    }) };
  });
}

/**
 * A model that takes every page and every line as relevant. Each item then sends
 * all its requests, with everything they can hold. Their replies are of no use.
 */
export const permissiveModels = () => simulatedProvider((format, body) => {
  if (format !== 'gaming_semantic_reading_v2') return {};
  const lines = linesOf(userData(body)).map(([id]) => id);
  return statedReading(userData(body), lines, lines);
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
    if (format === 'gaming_semantic_reading_v2') {
      const data = userData(body);
      const sentences = writes(question => data.question.slice(0, -1).every(([, part]) => question.includes(part)), linesOf(data).map(([, value]) => value).join('\n'));
      return statedReading(data, linesOf(data).filter(([, value]) => sentences.some(written => holds(written, value) || holds(value, written))).map(([id]) => id));
    }
    if (format === 'gaming_semantic_counter_v2') {
      const data = userData(body);
      return { binding: data.binding, open: [data.parts.at(-1)[0]], claims: data.claims.map(claim => {
        const denial = claim.text.startsWith(DENIAL);
        const found = linesOf(data, claim.sources).find(([, value]) => holds(value, denial ? claim.text.slice(DENIAL.length) : claim.text));
        return found ? { claim: claim.claim, lines: [found[0]], words: quote(found[1]), verdict: denial ? 'CONTRADICTED' : 'SUPPORTED' } : { claim: claim.claim, lines: [], words: '', verdict: 'NOT_STATED' };
      }) };
    }
    if (format === 'gaming_semantic_evidence_v3') {
      const data = userData(body);
      const units = data.blocks.flatMap(block => block.units.map(([unit, value]) => {
        const found = linesOf(data, block.sources).find(([, line]) => holds(line, value));
        return found ? { unit, lines: [found[0]], words: quote(found[1]), ...NO_DIFFERENCE, amount: 'SAME', limits: 'KEPT', verdict: 'SUPPORTED' }
          : { unit, lines: [], words: '', ...NO_DIFFERENCE, relation: 'NOT_STATED', verdict: 'UNSUPPORTED' };
      }));
      const upheld = units.filter(unit => unit.verdict === 'SUPPORTED').map(unit => unit.unit);
      return { binding: data.binding, units, rest: restOf(data), pages: pagesOf(data), requests: data.requests.map(([request]) => ({ request, units: upheld, status: upheld.length ? 'ANSWERED' : 'NOT_ANSWERED' })) };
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
