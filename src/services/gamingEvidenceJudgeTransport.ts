import { buildGamingEvidenceJudgePrompt, GAMING_EVIDENCE_JUDGE_LIMITS, GAMING_EVIDENCE_JUDGE_RESPONSE_SCHEMA,
  parseGamingEvidenceJudgeReply, type GamingEvidenceJudge, type GamingEvidenceJudgeOutcome } from '@shared/gaming/gamingEvidenceJudgeCore.js';

/**
 * One model completion for the evidence judge. The caller supplies it; this
 * module never constructs a client, chooses a model or reads credentials.
 * Binding it needs separate approval of a model and must resolve a
 * server-owned role through the shared model policy and the provider
 * admission boundary. The local GPT-OSS runtime is not to be bound.
 */
export type GamingEvidenceJudgeCompletion = (request: {
  system: string;
  user: string;
  schema: typeof GAMING_EVIDENCE_JUDGE_RESPONSE_SCHEMA;
  maxOutputTokens: number;
  signal: AbortSignal;
}) => Promise<string>;

const MAX_OUTPUT_TOKENS = 400;

/** Settle when the signal aborts even if the completion ignores it. */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    work.then(value => { signal.removeEventListener('abort', abort); resolve(value); },
      error => { signal.removeEventListener('abort', abort); reject(error); });
  });
}

/** Judge each passage in turn with a bounded, cancellable completion. A
 * failed, late or malformed reply is a "no"; it is never retried. */
export function createGamingEvidenceJudge(options: { id: string; complete: GamingEvidenceJudgeCompletion; timeoutMs: number }): GamingEvidenceJudge {
  if (!(options.timeoutMs > 0 && options.timeoutMs <= 60_000)) throw new Error('Gaming evidence judge timeout must be between 1 and 60000 ms.');
  return {
    id: options.id,
    async judge(requests, signal) {
      if (requests.length > GAMING_EVIDENCE_JUDGE_LIMITS.items)
        return requests.map(() => ({ verdict: 'no', reliedSentence: null, rejection: 'REQUEST_TOO_LARGE' }));
      const outcomes: GamingEvidenceJudgeOutcome[] = [];
      for (const request of requests) {
        const prompt = buildGamingEvidenceJudgePrompt(request);
        if ('rejection' in prompt) { outcomes.push({ verdict: 'no', reliedSentence: null, rejection: prompt.rejection }); continue; }
        if (signal?.aborted) { outcomes.push({ verdict: 'no', reliedSentence: null, rejection: 'JUDGE_UNAVAILABLE' }); continue; }
        const timeout = AbortSignal.timeout(options.timeoutMs);
        const bounded = signal ? AbortSignal.any([signal, timeout]) : timeout;
        try {
          const raw = await untilAborted(options.complete({ ...prompt, schema: GAMING_EVIDENCE_JUDGE_RESPONSE_SCHEMA,
            maxOutputTokens: MAX_OUTPUT_TOKENS, signal: bounded }), bounded);
          outcomes.push(typeof raw === 'string' ? parseGamingEvidenceJudgeReply(raw, request.passage)
            : { verdict: 'no', reliedSentence: null, rejection: 'INVALID_SHAPE' });
        } catch {
          outcomes.push({ verdict: 'no', reliedSentence: null, rejection: 'JUDGE_UNAVAILABLE' });
        }
      }
      return outcomes;
    }
  };
}
