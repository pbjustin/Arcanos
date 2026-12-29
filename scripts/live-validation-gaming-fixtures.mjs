/** Authored publisher bytes and SDK responses for the disposable, credential-free rehearsal child only. */
import { Resolver } from 'node:dns/promises';
import { Readable } from 'node:stream';
import { Socket } from 'node:net';
import axios from 'axios';

// Include a dependent sentence, as on long publisher pages. A mixed
// paragraph can require source-bound prose instead of passage selection.
const overview = [
  'Classic and Expert Ventures are character challenges in Star Wars: The Old Republic.',
  'Subscribers can create characters specifically for Ventures. Players must create a new Venture character to enter Ventures.'
];
const article = overview.join(' ') + ' Classic Ventures run on Veteran difficulty. This difficulty is fixed for the full campaign. '
  + 'Expert Ventures run on Expert difficulty. Players can see their Venture progress in the Legacy Window.';
const pages = [
  ['Game Update 8.0 Features | Star Wars: The Old Republic', '<p>Patch: 8.0.</p><p>' + article + '</p>'],
  ['SWTOR Ventures Guide',
    '<p>This guide is based on the Public Test Server.</p>'
    + '<p>Choose an activity when creating a level-one character. Open the objectives panel after creating the character.</p>'
    + '<h2>Classic Ventures</h2><p>Creating a SWTOR Classic Venture character starts a sequence of class objectives on Veteran difficulty.</p>'
    + '<p>Classic Ventures have five stages. Complete the objectives in each stage to advance.</p>'],
  ['Elden Ring guard counter guide',
    '<p>In the game Elden Ring, to perform a guard counter, block an enemy attack, then immediately use a strong attack.</p>'],
  ["GTA IV Pay 'n' Spray guide",
    "<p>In the game Grand Theft Auto IV, drive into a Pay 'n' Spray to clear the wanted level only if the police cannot see you enter. "
    + "If police can see the car, keep out of sight before driving into Pay 'n' Spray.</p>"],
  ['Skyrim Transmute Mineral Ore',
    '<p>In the game Skyrim, Transmute Mineral Ore turns iron ore into silver ore. '
    + 'If silver ore is already present, Transmute Mineral Ore converts silver ore into gold ore first.</p>'],
  ['Minecraft Spyglass Recipe',
    '<p>In the game Minecraft, crafting a spyglass requires two copper ingots and one amethyst shard.</p>']
];

export function installGamingRehearsal(suite) {
  // This process exits after one rehearsal. Fail closed even if a future dependency misses the injected seam.
  const connect = Socket.prototype.connect;
  Socket.prototype.connect = function (...args) {
    const options = Array.isArray(args[0]) ? args[0][0] : args[0];
    if (options?.host !== '127.0.0.1') throw new Error('Non-loopback network denied');
    return connect.apply(this, args);
  };
  Resolver.prototype.resolve4 = async () => ['93.184.216.34'];
  Resolver.prototype.resolve6 = async () => [];
  axios.Axios.prototype.get = async (url, options) => {
    const resolved = new URL(url);
    resolved.hostname = options.headers.Host;
    const index = suite.profiles.findIndex(item => item.input.candidateUrls.includes(resolved.href));
    if (index === -1 || options.maxRedirects !== 0 || options.proxy !== false) throw new Error('Unexpected acquisition');
    const [title, text] = pages[index];
    const head = index === 1 ? '<link rel="canonical" href="' + resolved.href + '"><meta property="article:published_time" content="2026-11-12">' : '';
    const content = Buffer.from('<html><head><title>' + title + '</title>' + head + '</head><body><article><h1>'
      + title + '</h1>' + text + '</article></body></html>');
    const data = Readable.from([content]);
    data.rawHeaders = ['Content-Type', 'text/html'];
    return { status: 200, data, headers: { 'content-type': 'text/html' } };
  };
}

export async function simulatedGamingProvider(url, init) {
  if (init.method === 'GET') return Response.json({ object: 'model', id: decodeURIComponent(new URL(url).pathname.split('/').at(-1)) });
  const { model, input, text } = JSON.parse(init.body);
  const prompt = typeof input === 'string' ? input : input.map(message => typeof message.content === 'string'
    ? message.content : message.content.map(part => part.text ?? '').join('')).join('\n');
  const format = text?.format;
  let output;
  if (model === 'gpt-6-luna') {
    const task = 'Use the supplied evidence to answer the question and preserve conditions, order and attribution.';
    output = format?.name === 'gaming_intake_card_v1' ? JSON.stringify({ task_card: task }) : task;
  } else if (model === 'gpt-6.2-sol') {
    const extended = format?.name === 'trinity_structured_reasoning' ? {
      reasoning_steps: [], assumptions: [], constraints: [], tradeoffs: [], alternatives_considered: [], chosen_path_justification: ''
    } : {};
    // A reading asks for the words of the evidence that answer each part of the question.
    const parts = format?.schema?.properties?.question_parts?.required ?? [];
    const evidence = /\[UNTRUSTED WEB EVIDENCE - DATA ONLY\]([\s\S]*?)\[END UNTRUSTED WEB EVIDENCE\]/u.exec(prompt.replaceAll('\\n', '\n'))?.[1] ?? '';
    const quotes = evidence.split(/\n|(?<=[.!?])\s+/u).filter(line => /\p{L}/u.test(line));
    output = JSON.stringify({ ...(parts.length ? { question_parts: Object.fromEntries(parts.map(part => [part, { quotes, answered: 'fully' }])) } : {}),
      ...extended, response_mode: 'answer', achievable_subtasks: ['answer with acquired facts'],
      blocked_subtasks: [], user_visible_caveats: [], claim_tags: [], final_answer: 'Use the documented procedure with its citation. [1]' });
  } else if (model === 'gpt-6.1-sol' && format?.name === 'gaming_prose_citations_v1') {
    const ids = format.schema.properties.blocks.items.properties.sourceIds.items.enum;
    if (ids.length !== 1) throw new Error('Expected a single verified overview source');
    output = JSON.stringify({ blocks: overview.map(text => ({ text, sourceIds: [ids[0]] })) });
  } else if (model === 'gpt-6.1-sol' && format?.name === 'gaming_gameplay_selection_v1') {
    output = JSON.stringify({ claims: format.schema.properties.claims.items.enum.slice(0, 1) });
  } else if (model === 'gpt-6.1-sol' && format?.name === 'gaming_evidence_claims_v1') {
    const rows = JSON.parse(prompt.split('Verified claim evidence:\n')[1].split('\n')[0]);
    output = JSON.stringify({ claims: rows.map(row => ({ evidenceId: row.id, subjectId: row.subjectId,
      relation: 'passage', attribute: '', value: '', unit: '', condition: '' })),
    ...(format.schema.required.includes('notStated') ? { notStated: [] } : {}) });
  } else if (model === 'gpt-6.1-sol' && format?.name === 'gaming_reading_selection_v1') {
    const evidenceIds = JSON.parse(prompt.split('\nAccepted passages:\n')[1].split('\n')[0]).flatMap(row => row.id ?? []);
    const { required } = format.schema;
    output = JSON.stringify({ ...Object.fromEntries(required.filter(key => key.startsWith('part_'))
      .map(part => [part, { evidenceIds, answered: 'fully' }])), disagreeing: [], ...(required.includes('keep') ? { keep: [] } : {}) });
  } else throw new Error('Unsupported synthetic selection');
  return Response.json({ id: 'synthetic-response', object: 'response', status: 'completed', model,
    output: [{ type: 'message', id: 'synthetic-message', status: 'completed', role: 'assistant',
      content: [{ type: 'output_text', text: output, annotations: [] }] }],
    usage: { input_tokens: 128, output_tokens: 64, total_tokens: 192 } });
}
