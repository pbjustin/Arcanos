/**
 * Provider-free replies for hosted rehearsals (shared infrastructure).
 *
 * The profile supplies the words as reviewed data. This module only wraps them in the provider's response shape,
 * so a rehearsal exercises the same guard, ledger, backend and client as a paid run, without any provider.
 */
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { HostedContractError } from './live-validation-hosted-contract.mjs';

const CHARACTERS_PER_TOKEN = 4;
const WORDS = ('amber basket candle dune ember falcon garden harbor island jacket kettle lantern meadow needle orchard pebble '
  + 'quilt river saddle timber umbrella valley willow yarn acorn bridge canvas desk engine feather glove hammer').split(' ');

/**
 * Text of a given length in which no sentence repeats. The backend removes near-duplicate sentences, so repeated
 * filler would shorten the history of later turns and make the most expensive conversation look cheap.
 */
export function hostedFiller(characters, seed) {
  let state = createHash('sha256').update(seed).digest().readUInt32BE(0) % 2_147_483_646 + 1;
  const word = () => WORDS[(state = state * 48_271 % 2_147_483_647) % WORDS.length];
  let text = '';
  for (;;) {
    const sentence = `The ${Array.from({ length: 9 }, word).join(' ')}. `;
    if (text.length + sentence.length > characters) return text.trimEnd();
    text += sentence;
  }
}

function replyText(profile, { stage, unit, body, maximum }) {
  const { replies, contextUnit } = profile.synthetic;
  const reply = replies[stage.id];
  if (reply.jsonByFormat) return JSON.stringify(reply.jsonByFormat[body.text?.format?.name] ?? Object.values(reply.jsonByFormat)[0]);
  if (contextUnit?.unit === unit && reply.byUnit && !JSON.stringify(body.input).includes(JSON.stringify(contextUnit.requires).slice(1, -1))) {
    return contextUnit.otherwise;
  }
  const text = reply.byUnit ? reply.byUnit[unit] : reply.text;
  if (!maximum) return text;
  // The longest answer that the stage allows, so that later turns carry the longest history they can.
  const filler = hostedFiller(body.max_output_tokens * CHARACTERS_PER_TOKEN - text.length - 2, `${stage.id}/${unit}`);
  return filler ? `${filler}\n\n${text}` : text;
}

/**
 * In an interrupted rehearsal the later replies wait almost as long as a request may take. The guard is replaced
 * from the middle question on, and a platform can need seconds for that. The call has to be in flight until then.
 * Of two questions it is the second one, so that an answer exists that the interruption must not touch.
 */
function replyDelay(profile, { stage, unit, variant }) {
  const { fixture, provider, synthetic: { delayMs } } = profile;
  const held = variant === 'interrupted' && fixture.units.findIndex(item => item.id === unit) >= Math.floor(fixture.units.length / 2);
  return held ? Math.floor(provider.requestTimeoutMs * 0.9) : delayMs[`${stage.id}/${unit}`] ?? delayMs[stage.id] ?? 0;
}

export async function createHostedSyntheticReply(profile, { stage, unit, body, variant, signal }) {
  const maximum = variant === 'maximum';
  await delay(replyDelay(profile, { stage, unit, variant }), undefined, { signal });
  const failure = variant === 'failures' ? profile.synthetic.failures[`${stage.id}/${unit}`] : undefined;
  if (failure?.error) throw new HostedContractError('LIVE_VALIDATION_PROVIDER_FAILED');
  if (failure?.timeout) await delay(profile.provider.requestTimeoutMs * 2, undefined, { signal }); // The guard ends the call first.
  const text = failure?.text ?? replyText(profile, { stage, unit, body, maximum });
  const input = Math.ceil(Buffer.byteLength(JSON.stringify(body)) / CHARACTERS_PER_TOKEN);
  const output = maximum ? body.max_output_tokens : Math.min(body.max_output_tokens, Math.ceil(text.length / CHARACTERS_PER_TOKEN));
  return { id: 'resp_synthetic_' + randomUUID(), object: 'response', created_at: Math.floor(Date.now() / 1_000), model: body.model,
    status: failure?.incomplete ? 'incomplete' : 'completed', incomplete_details: failure?.incomplete ? { reason: failure.incomplete } : null, service_tier: 'default',
    output: [{ type: 'message', id: 'msg_synthetic_' + randomUUID(), role: 'assistant', status: failure?.incomplete ? 'incomplete' : 'completed',
      content: [failure?.refusal ? { type: 'refusal', refusal: failure.refusal } : { type: 'output_text', text: failure?.incomplete ? text.slice(0, Math.ceil(text.length / 2)) : text, annotations: [] }] }],
    usage: { input_tokens: input, output_tokens: output, total_tokens: input + output,
      input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } };
}
