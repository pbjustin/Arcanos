import type { GamingEvidenceSelection } from '@core/logic/trinityTypes.js';
import { gamingSelectionNotice, type TrinityReasoningHonesty } from '@core/logic/trinityHonesty.js';
import type { GamingRequestCoverageAssessment } from '@shared/gaming/gamingClearEvidence.js';
import { gamingClearHash } from '@shared/gaming/gamingClearPolicy.js';
import { buildGamingRequestRequirements, gamingDetachedQualification, gamingEligibleCompletionProcedures,
  gamingMechanicClaims, gamingMechanicSentences, gamingNamedExecutionSpans, type GamingRequestRequirement,
  type GamingRetrievalPolicyInput } from '@shared/gaming/gamingRetrievalPolicy.js';
import type { GamingStoredKnowledgeContext } from '@shared/gaming/gamingStoredEvidenceCore.js';
import { checkGamingAnswerIntegrity, GAMING_COVERAGE_DISCLAIMER, gamingAnswerQualifications, gamingRequirementPassages,
  renderGamingEffect, renderGamingProcedure } from './gamingAnswerIntegrity.js';
import { filterGamingDocumentInstructions } from './gamingDocumentExtraction.js';
import { gamingSelectionFormat, gamingSelectionRejection, MAX_CATALOG_CHARS, MAX_FACTS, readGamingSelection } from './gamingEvidenceSelection.js';

export interface GamingGameplaySelection extends GamingEvidenceSelection {
  matches(answer: string): boolean;
  matchesDelivery(answer: string): boolean;
  present(answer: string, honesty?: TrinityReasoningHonesty): string;
  coverageText(answer: string): string;
  /** For each objective, the page text that a selection may print for it. One of them is printed, or several for an effect. */
  printable: ReadonlyArray<readonly GamingPrintedText[]>;
}

/** Text that a closed renderer copies from a page, with the number of its source. */
export interface GamingPrintedText { source: number; text: string }

type Content = { steps: string[] } | { effect: string };
type Fact = { id: string; requirement: string; subject: string; source: number } & Content;

/** The final authority can select a procedure, never its individual steps.
 * Keep conditions, targets, quantities and polarity in their original spans. */
function present(fact: Fact): string {
  return 'steps' in fact ? renderGamingProcedure(fact.subject, fact.steps, fact.source)
    : renderGamingEffect(fact.effect, fact.source);
}

function safeSpan(text: string): boolean {
  return !!text && !/[[\]<>\\*_#;]|https?:/iu.test(text) && !GAMING_COVERAGE_DISCLAIMER.test(text)
    && filterGamingDocumentInstructions(text) === text;
}

/** Decide before building the catalog. A failed construction for these
 * requests must not switch final authority back to free-form prose. */
export function requiresGamingBoundExecution(input: GamingRetrievalPolicyInput): boolean {
  return input.mode === 'guide' && buildGamingRequestRequirements(input).some(item => item.execution);
}

function supportsGameplayFact(item: GamingRequestRequirement): boolean {
  return Boolean(item.completionTitle || item.relation === 'function' || item.execution);
}

export function requiresGamingGameplaySelection(input: GamingRetrievalPolicyInput): boolean {
  const requirements = buildGamingRequestRequirements(input);
  return input.mode === 'guide' && requirements.length > 0
    && requirements.every(supportsGameplayFact);
}

/** No advisory text enters the catalog. Only selected, attributable passages
 * for the original requirements may supply facts. The ordinary evidence and
 * authority checks still run before generation and after presentation.
 * `reviewed` says that the printed text goes to the semantic reviews, which
 * decide whether another passage takes a step back. */
export function createGamingGameplaySelection(input: GamingRetrievalPolicyInput, knowledge: GamingStoredKnowledgeContext,
  coverage: GamingRequestCoverageAssessment, scopedNotice?: string, reviewed = false): GamingGameplaySelection | undefined {
  const clear = knowledge.clearEvidenceAssessment;
  if (!input.game || input.mode !== 'guide' || clear?.decision !== 'accept' || clear.profile !== 'evidence'
    || clear.gates.identity !== 'verified' || clear.gates.compatibility !== 'verified' || clear.gates.claimSupport !== 'verified'
    || clear.gates.provenance !== 'verified' || clear.gates.security !== 'verified'
    || !['verified', 'not_applicable'].includes(clear.gates.freshness) || !coverage.coverageSatisfied
    || coverage.gapAssessmentStatus !== 'assessed' || coverage.missingCoverage.length || coverage.clarification) return;
  const requirements = buildGamingRequestRequirements(input);
  if (!requirements.length || requirements.length !== coverage.requirementSupport.length
    || !requirements.every(supportsGameplayFact)) return;
  const fingerprint = () => gamingClearHash([input, knowledge.clearEvidenceAssessment,
    knowledge.sources.map(source => [source.sourceId, source.url]), gamingAnswerQualifications(input, knowledge, undefined, scopedNotice),
    knowledge.evidence, coverage]);
  const binding = fingerprint();
  const facts: Fact[] = [];
  for (const requirement of requirements) {
    const title = requirement.completionTitle;
    const subject = title ?? requirement.terms.join(' ');
    if (!safeSpan(subject)) return;
    for (const passage of gamingRequirementPassages(input, knowledge, coverage, requirement)) {
      const source = knowledge.sources.findIndex(item => item.sourceId === passage.sourceId && item.url === passage.publicUrl) + 1;
      const chunk = knowledge.evidence?.find(item => item.recordId === passage.recordId && item.revisionId === passage.revisionId
        && item.sourceId === passage.sourceId && item.publicUrl === passage.publicUrl);
      if (!source || !chunk || !passage.revisionId) return;
      const add = (content: Content) => {
        const id = 'fact_' + gamingClearHash([binding, requirement, passage.recordId, passage.unitId, content]).slice(0, 24);
        if (!facts.some(item => item.id === id)) facts.push({ id, requirement: requirement.requirement, subject, source, ...content });
      };
      if (title) {
        const routes = passage.procedure ? [passage.procedure]
          : gamingEligibleCompletionProcedures(passage.text, title, passage.unitId ? passage.text : chunk.text);
        for (const { steps } of routes) {
          if (!steps.length || steps.some(step => !safeSpan(step) || !passage.text.includes(step))) return;
          add({ steps });
        }
      } else if (requirement.execution) {
        // A complete recipe includes its original steps and prerequisites.
        // A model can nominate the entire span and cannot select its pieces.
        // A single table field cannot carry a recipe across its row's labels
        // and conditions. Leave such records unselected until bound as a unit.
        if (passage.unitId) continue;
        for (const effect of gamingNamedExecutionSpans(passage.text, chunk.text, requirement, input.game)) {
          if (!safeSpan(effect)) return;
          add({ effect });
        }
      } else {
        const original = passage.unitId ? passage.text : chunk.text;
        const sentences = original.split(/\n+|(?<=[.!?])\s+|;\s*/u);
        for (const line of gamingMechanicSentences(passage.text, requirement)) {
          const effect = line.trim();
          if (!gamingMechanicClaims(effect, requirement, true).length) continue;
          const others = requirements.filter(other => other !== requirement);
          // The same sentence can recur under different conditions. A safe
          // first occurrence cannot clear a later qualified occurrence.
          if (!original.includes(effect) || !passage.text.includes(effect) || effect.length > 600 || !safeSpan(effect)
            || sentences.some((sentence, i) => sentence.includes(effect)
              && (gamingDetachedQualification(sentences[i - 1] ?? '', others, { requirement, text: sentence })
                || gamingDetachedQualification(sentences[i + 1] ?? '', others)))) return;
          add({ effect });
        }
      }
      if (facts.length > MAX_FACTS) return;
    }
    const options = facts.filter(fact => fact.requirement === requirement.requirement);
    if (!options.length) return;
    if (requirement.execution && new Set(options.map(option => 'effect' in option ? option.effect : '')).size !== 1) return;
    // Do not let the model resolve competing quantities for the same
    // instruction by choosing the preferred record.
    const quantities = new Map<string, string>();
    for (const fact of options) {
      const statement = ('steps' in fact ? fact.steps.join(' ') : fact.effect).toLowerCase();
      const shape = statement.replace(/[+-]?\d+(?:[.,]\d+)?/gu, '#');
      if (quantities.has(shape) && quantities.get(shape) !== statement) return;
      quantities.set(shape, statement);
    }
  }
  const sourceCatalog = JSON.stringify({ facts });
  if (sourceCatalog.length > MAX_CATALOG_CHARS) return;
  const ids = facts.map(fact => fact.id);
  let approved: string | undefined;
  let delivered: string | undefined;
  const matches = (answer: string) => approved !== undefined && answer === approved && binding === fingerprint();
  const matchesDelivery = (answer: string) => delivered !== undefined && answer === delivered && binding === fingerprint();
  return {
    sourceCatalog,
    printable: requirements.map(({ requirement }) => facts.filter(fact => fact.requirement === requirement)
      .map(fact => ({ source: fact.source, text: 'steps' in fact ? fact.steps.join('\n') : fact.effect }))),
    instructions: 'Check the original question, reasoning draft and selected evidence independently. Interpret equivalent wording in context. '
      + 'Read the complete passage to resolve unfamiliar actions, references and alternatives. Reject a suggested objective '
      + 'that changes the player’s intent, even if the named subject is present. '
      + 'Select one complete route per objective and all required effects. Verify game, edition, subject, order, destination, '
      + 'quantities, prerequisites, prohibitions, spoiler limits and exceptions. Never infer support from an ID or a frontend suggestion. '
      + 'Use an empty claims array for a conflict, missing requirement or unsupported instruction.',
    format: gamingSelectionFormat('gaming_gameplay_selection_v1', ids),
    render(candidate) {
      approved = undefined;
      delivered = undefined;
      const selected = readGamingSelection(candidate, ids);
      const chosen = facts.filter(fact => selected.includes(fact.id));
      // Only the backend's intact, source-bound spans can be rendered.
      // The grammar for matching arbitrary generated prose does not apply.
      const blocks = chosen.map(present);
      const answer = blocks.join('\n\n');
      if (binding !== fingerprint() || new Set(blocks).size !== blocks.length || requirements.some(item => {
        const count = chosen.filter(fact => fact.requirement === item.requirement).length;
        return item.completionTitle || item.execution ? count !== 1 : count === 0;
      }) || checkGamingAnswerIntegrity({ answer, knowledge, prompt: input.prompt, advisory: false, reviewed })) {
        throw gamingSelectionRejection('Invalid Gaming gameplay selection');
      }
      approved = answer;
      return answer;
    },
    matches,
    matchesDelivery,
    present(answer, honesty) {
      delivered = undefined;
      if (!matches(answer) || honesty?.responseMode === 'refusal') throw gamingSelectionRejection('Unbound Gaming gameplay answer');
      const notice = honesty && gamingSelectionNotice(honesty);
      const presentation = notice ? answer + '\n\n' + notice : answer;
      delivered = [...gamingAnswerQualifications(input, knowledge, undefined, scopedNotice), presentation].join('\n\n');
      return presentation;
    },
    coverageText(answer) {
      // Only this exact presentation may be projected back onto its claims.
      // A different suffix, modified body or stale binding earns no exemption.
      return approved && matchesDelivery(answer) ? approved : answer;
    }
  };
}
