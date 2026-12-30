import type OpenAI from 'openai';
import { prepareGamingConsultation, type GamingAdvice, type GamingConsultation } from '@shared/gaming/gamingClearAdvisor.js';
import { assessGamingClearEvidence } from '@shared/gaming/gamingClearEvidence.js';
import { buildGamingJudgeEvidence } from '@shared/gaming/gamingJudgeEvidence.js';
import { GAMING_CONTEXT_STRING_LIMITS, type GamingPlayerContext } from '@shared/gaming/gamingPlayerContext.js';
import type { GamingStoredKnowledgeContext } from '@shared/gaming/gamingStoredEvidenceCore.js';

export interface GamingAdvisorRequest {
  game: string;
  mode?: 'guide' | 'build' | 'meta';
  question: string;
  draft: string;
  context?: GamingPlayerContext;
  /** Evidence from the server's own state. Never take it from the frontend's request. */
  knowledge?: GamingStoredKnowledgeContext;
}

/**
 * Passages whose game, origin and safety the existing CLEAR assessment verifies for this
 * very question. It is made here, so that an assessment of another question cannot stand
 * in. A page stays out if a field of the request names another platform, edition or version,
 * or if its period is over. Whether a page answers the question is left to the reviewer.
 * Sources that contradict each other are shown and announced as such: the advisor approves
 * nothing, and naming a contradiction is one of its tasks.
 */
function admittedEvidence({ game, mode, question, context, knowledge }: GamingAdvisorRequest):
Pick<GamingConsultation, 'records' | 'sourcesConflict' | 'applicability'> {
  if (!knowledge?.evidence?.length) return { records: [], sourcesConflict: false, applicability: 'not_assessed' };
  const { gates, blockingFindings } = assessGamingClearEvidence(
    { ...context, game, mode, prompt: question, requestedVersion: context?.version }, knowledge);
  const found = (code: string) => blockingFindings.some(finding => finding.code === code);
  const admitted = [gates.identity, gates.provenance, gates.security].every(gate => gate === 'verified') && !found('APPLICABILITY_CONFLICT');
  const passages = admitted ? buildGamingJudgeEvidence({ ...knowledge, materialConflict: false }) ?? [] : [];
  const text = (value: unknown) => typeof value === 'string' && value ? value : undefined;
  return {
    records: passages.map((passage, index) => {
      const { edition, verifiedPatchVersion, publishedAt, freshnessMetadata: page = {} } = knowledge.sources[passage.sourceNumber - 1];
      return { id: `r${index + 1}`, text: passage.text, source: passage.publicUrl, heading: passage.headingPath?.join(' > '),
        patch: verifiedPatchVersion ?? text(page.patch), published: publishedAt ?? text(page.publishedAt), edition: edition ?? text(page.edition),
        platforms: Array.isArray(page.platforms) && page.platforms.length ? page.platforms.map(String) : undefined, partial: passage.partialExtraction };
    }),
    sourcesConflict: admitted && found('CONTRADICTORY_EVIDENCE'),
    // A question that is not classified as sensitive to patches is never checked for its version. That is no confirmation.
    applicability: [gates.freshness, gates.compatibility].includes('unknown') ? 'unknown'
      : gates.freshness === 'verified' && gates.compatibility === 'verified' ? 'confirmed' : 'not_assessed'
  };
}

/** Fields that the frontend filled in. What the server read out of the question stands in the question itself. */
function reportedStatements(context: GamingPlayerContext = {}): string[] {
  const reported = (field: keyof typeof GAMING_CONTEXT_STRING_LIMITS | 'constraints') =>
    context.contextOrigins?.[field] === 'explicit' && !context.contextConflicts?.includes(field);
  return [
    ...(Object.keys(GAMING_CONTEXT_STRING_LIMITS) as (keyof typeof GAMING_CONTEXT_STRING_LIMITS)[])
      .flatMap(field => context[field] && reported(field) ? [`${field}: ${context[field]}`] : []),
    ...(reported('constraints') ? context.constraints ?? [] : []),
    ...(context.spoilerMode && context.contextOrigins?.spoilerTolerance === 'explicit' ? [`spoilers: ${context.spoilerMode}`] : [])
  ];
}

/**
 * One stateless second opinion on a draft. Nothing in production calls it yet.
 * Without a usable reply there is no advice, and that is not an agreement.
 */
export async function consultGamingAdvisor(client: OpenAI, request: GamingAdvisorRequest, timeoutMs: number): Promise<GamingAdvice | undefined> {
  const { game, question, draft, context } = request;
  const consultation = prepareGamingConsultation({ game, question, draft, reported: reportedStatements(context), ...admittedEvidence(request) });
  if (!consultation) return undefined;
  const { instructions, data, schema, read } = consultation;
  // Loaded for a real request only, as the evidence judge does.
  const { requestGamingJudge } = await import('./gamingJudgeProvider.js');
  return read(await requestGamingJudge(client, { name: 'gaming_clear_advisor_v2', instructions, data, schema, timeoutMs }));
}
