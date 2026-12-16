import { createHash } from 'node:crypto';
import { assessGamingAnswerCoverage, checkGamingAnswerIntegrity, gamingAnswerCoversRequest, gamingRequirementPassages, gamingAnswerQualifications,
  type GamingAnswerRequirementDecision } from './services/gamingAnswerIntegrity.js';
import { MidLayerTranslator } from './services/midLayerTranslator.js';
import type { evaluateGamingHybridCandidates } from './services/gamingHybridCandidates.js';
import type { GamingHybridResult } from './services/gamingHybridKnowledge.js';
import type { GamingPipelineInput, GamingPreparedEvidence } from './services/gamingPipeline.js';
import { assessGamingRequestCoverage } from './shared/gaming/gamingClearEvidence.js';
import type { GamingClearAssessment } from './shared/gaming/gamingClearPolicy.js';
import type { GamingHybridQuery } from './shared/gaming/gamingHybridContract.js';
import { buildGamingRequestRequirements, gamingCompletionActions, gamingMechanicClaims,
  gamingCompletionProcedures } from './shared/gaming/gamingRetrievalPolicy.js';

export type GamingSemanticCaseId = 'gaming-semantic-mission' | 'gaming-semantic-quest' | 'gaming-semantic-mechanic'
  | 'gaming-guide-conversational' | 'gaming-semantic-version';
type Acquisition = Awaited<ReturnType<typeof evaluateGamingHybridCandidates>>;
type ReplayCheck = {
  check: 2 | 3 | 4;
  status: 'PASS' | 'FAIL' | 'BLOCKED';
  reason: string;
  recordId?: string;
  passage?: string;
  command?: string;
  replays?: Record<string, boolean>;
};
const digest = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
const normalized = (text: string) => text.normalize('NFKC').replace(/\s+/gu, ' ').trim();

/** Change only a restriction actually credited by the completion parser.
 * Unsupported forms have no replay. An invented restriction would test a
 * different claim and could not establish the requested live behavior. */
function restrictionMutations(command: string) {
  const reversal = { without: 'while', while: 'without', until: 'after', before: 'after', after: 'before' };
  const match = / (?:only )?(without|while|until|before|after) ([^.!?]{2,180}?)(?= and |$)/u.exec(command);
  if (!match || !/\p{L}{3}/u.test(match[2])) return;
  const replacement = reversal[match[1] as keyof typeof reversal];
  return { omitted: command.replace(match[0], ''), reversed: command.replace(match[0], ' ' + replacement + ' ' + match[2]) };
}

/** Capture only the final selection, before the model is invoked. The full
 * acquisition and its actor/workflow credentials never leave the adapter. */
function selectionProof(params: GamingPipelineInput, prepared: GamingPreparedEvidence, acquired?: Acquisition) {
  const knowledge = structuredClone(prepared.knowledge);
  const coverage = assessGamingRequestCoverage(params, knowledge);
  const requirements = buildGamingRequestRequirements(params);
  const records = (knowledge.evidence ?? []).map(chunk => {
    const { sourceId, recordId, revisionId, publicUrl, text } = chunk;
    const source = acquired?.accepted.find(item => item.candidateId === sourceId && item.publicUrl === publicUrl
      && item.contentHash === revisionId && item.sourceAssessment.subjectHash === revisionId);
    const citation = knowledge.sources.findIndex(item => item.sourceId === sourceId && item.url === publicUrl) + 1;
    return { sourceId, recordId, revisionId, publicUrl, citation, text, textHash: digest(text),
      contentHash: source?.contentHash, identity: source?.sourceAssessment.gates.identity,
      compatibility: source?.sourceAssessment.gates.compatibility, edition: source?.freshness.edition,
      requirements: coverage.requirementSupport.filter(row => row.evidenceIds.includes(recordId)).map(row => row.requirement) };
  });
  const functionSupported = requirements.some(requirement => requirement.relation === 'function'
    && gamingRequirementPassages(params, knowledge, coverage, requirement)
      .some(passage => gamingMechanicClaims(passage.text, requirement).length > 0));
  const objective = requirements.find(requirement => requirement.completionTitle);
  const title = objective?.completionTitle;
  const procedures = objective && title ? gamingRequirementPassages(params, knowledge, coverage, objective).flatMap(item => {
    const record = records.find(entry => entry.recordId === item.recordId && entry.sourceId === item.sourceId);
    if (!record?.citation) return [];
    const intact = item.unitId ? item.text : record.text;
    const procedure = item.procedure ?? gamingCompletionProcedures(intact, title)[0];
    if (!procedure) return [];
    const { passage, implicitRoute, command } = procedure;
    const source = acquired?.accepted.find(entry => entry.candidateId === record.sourceId);
    if (!passage || !source || !normalized(source.document.text).includes(passage)) return [];
    const eligible = item.procedure ? [item.procedure.command] : [...new Set(gamingCompletionActions(item.text, title, intact))];
    // Multiple ways to end a quest in one passage do not identify which
    // restriction governed the credited action. Withhold ambiguous proof.
    if (eligible.length !== 1 || eligible[0] !== command) return [];
    return [{ recordId: record.recordId, citation: record.citation, passage, command, implicitRoute,
      restriction: restrictionMutations(command) }];
  }) : [];
  const restricted = procedures.find(item => item.restriction);
  // Replay against the identical bounded records, request, applicability and
  // coverage. Never regenerate, acquire another page or amend a live verdict.
  const gameplay = (answer: string) => prepared.gamingGameplaySelection?.coverageText(answer) ?? answer;
  const qualifications = gamingAnswerQualifications(params, knowledge,
    prepared.advisoryFreshnessAllowed ? prepared.qualification : undefined, prepared.scopedNotice);
  const assess = (text: string) => assessGamingAnswerCoverage(gameplay(text), params, knowledge, coverage, undefined, undefined, qualifications);
  const covers = (answer: string) => !checkGamingAnswerIntegrity({ answer, prompt: params.prompt, knowledge,
    advisory: prepared.advisoryFreshnessAllowed === true }) && assess(answer).every(row => row.accepted);
  function checks(caseId: GamingSemanticCaseId, answer: string): ReplayCheck[] {
    const mission = caseId === 'gaming-semantic-mission';
    const quest = caseId === 'gaming-semantic-quest';
    if (!mission && !quest) return [];
    const original = Boolean(answer && coverage.coverageSatisfied && covers(answer));
    // In addition to the unchanged full verdict, require the answer's
    // citation to support this particular record. Never select a restriction
    // after seeing which answer was written.
    const cites = (item: typeof procedures[number]) => {
      const support = coverage.requirementSupport.map(row => row.requirement === objective?.requirement
        ? { ...row, evidenceIds: [item.recordId] } : row);
      return original && gamingAnswerCoversRequest(gameplay(answer), params, knowledge, { ...coverage, requirementSupport: support });
    };
    const proof = quest ? restricted : procedures.find(cites);
    const results: ReplayCheck[] = [];
    if (mission) {
      // The production parser demands a connected multi-action route for
      // implicit completion. An isolated explicit goal cannot prove check 2.
      results.push(proof?.implicitRoute ? { check: 2, status: 'PASS', reason: 'ACQUIRED_ORDERED_ROUTE',
        recordId: proof.recordId, passage: proof.passage } : { check: 2, status: 'BLOCKED', reason: 'NATURAL_ROUTE_UNPROVEN' });
    }
    if (!proof || !title) {
      results.push({ check: mission ? 3 : 4, status: 'BLOCKED',
        reason: mission ? 'NO_CITED_COMPLETION' : 'NO_SELECTED_RESTRICTION' });
      return results;
    }
    const { recordId, command, citation, restriction } = proof;
    const replay = (prose: string) => covers(prose + '. [' + citation + ']');
    const control = replay(command);
    const negatives: Record<string, boolean> = restriction && quest
      ? { omitted: replay(restriction.omitted), reversed: replay(restriction.reversed) }
      : { forOtherMission: replay('For Another Fare, ' + command), leadingOtherMission: replay('To finish Another Fare, ' + command),
          trailingOtherMission: replay(command + ' to finish Another Fare'), negative: replay('It is wrong to ' + command) };
    const attributed = cites(proof);
    const passed = attributed && control && Object.values(negatives).every(value => !value);
    results.push({ check: mission ? 3 : 4, status: passed ? 'PASS' : 'FAIL',
      reason: passed ? 'REPLAYS_AS_EXPECTED' : original && !attributed ? 'RESTRICTION_NOT_CITED' : 'REPLAY_MISMATCH', recordId, command,
      replays: { original, control, ...negatives } });
    return results;
  }
  return { records, functionSupported, coverage, covers, checks, assess };
}

/** Compare the same selected records at three points. Only the actual delivery
 * gate supplies the last decision. A replay cannot approve the response. */
export function createGamingFailureCapture(isSafeText: (text: string) => boolean) {
  let answers: { generated: string; honestyFiltered: string } | undefined;
  let decisions: GamingAnswerRequirementDecision[] | undefined;
  let ambiguous = false;
  return {
    observeGamingFixtureAnswer(generated: string, honestyFiltered: string) {
      if (answers) ambiguous = true;
      answers = { generated, honestyFiltered };
    },
    onCoverageRejected(rejected: GamingAnswerRequirementDecision[]) {
      if (decisions) ambiguous = true;
      decisions = rejected;
    },
    finish(evaluated: string, assess: (text: string) => GamingAnswerRequirementDecision[] | undefined) {
      if (ambiguous || !answers || !decisions?.some(row => !row.accepted)) return;
      const { generated, honestyFiltered } = answers;
      const checkpoints = [generated, honestyFiltered, evaluated];
      if (checkpoints.some(text => !text.trim() || text.length > 12_000)) return;
      const visible = checkpoints.every(text => isSafeText(text) && !MidLayerTranslator.hasCoreSystemArtifacts(text));
      const point = (text: string) => ({ sha256: digest(text), length: text.length, ...(visible ? { visibleText: text } : {}) });
      const generatedRequirements = generated === evaluated ? decisions : assess(generated);
      const honestyFilteredRequirements = honestyFiltered === evaluated ? decisions
        : honestyFiltered === generated ? generatedRequirements : assess(honestyFiltered);
      if (!generatedRequirements || !honestyFilteredRequirements) return;
      return { version: 'gaming-coverage-failure/v1' as const,
        stages: { generated: point(generated), honestyFiltered: point(honestyFiltered), evaluated: point(evaluated) },
        generatedRequirements, honestyFilteredRequirements, requirements: decisions };
    }
  };
}

/** Runtime-selected, operator-only evidence. No caller-supplied activation. */
export function createGamingSemanticTrace(caseId: GamingSemanticCaseId, query: GamingHybridQuery) {
  let acquired: Acquisition | undefined;
  let selection: ReturnType<typeof selectionProof> | undefined;
  let promptPreserved = false;
  let requestedVersion: string | undefined;
  let scopedNotice: string | undefined;
  const conversation = caseId === 'gaming-guide-conversational';
  return {
    acquire(evaluation: Acquisition) { acquired = evaluation; },
    assessCheckpoint(text: string) { return selection?.assess(text); },
    select(params: GamingPipelineInput, prepared?: GamingPreparedEvidence) {
      promptPreserved = params.prompt === query.question && params.game === query.game;
      requestedVersion = params.requestedVersion;
      scopedNotice = prepared?.scopedNotice;
      if (prepared) selection = selectionProof(params, prepared, acquired);
    },
    finish(final: GamingHybridResult | undefined, approved: boolean, clear?: GamingClearAssessment) {
      const body = final?.body;
      const response = approved ? body?.answer?.response : undefined;
      const answerUrls = body?.answer?.sources.map(item => item.url) ?? [];
      const records = selection?.records ?? [];
      const acquisition = acquired?.decisions.map(({ submittedIndex, candidateId, url, decision, reasonCodes, contentHash }) => {
        const source = acquired?.accepted.find(item => item.candidateId === candidateId);
        return { submittedIndex, candidateId, url, decision, reasonCodes, contentHash,
          ...(source && { acquiredTextHash: digest(source.document.text), identity: source.sourceAssessment.gates.identity,
            compatibility: source.sourceAssessment.gates.compatibility, edition: source.freshness.edition,
            patch: source.freshness.patch }) };
      }) ?? [];
      const answerCovered = Boolean(response && selection?.coverage.coverageSatisfied && selection.covers(response));
      const checks = selection?.checks(caseId, response ?? '') ?? [];
      if (!selection && !conversation) {
        if (caseId === 'gaming-semantic-mission') for (const check of [2, 3] as const)
          checks.push({ check, status: 'BLOCKED', reason: 'NO_SELECTED_EVIDENCE' });
        if (caseId === 'gaming-semantic-quest') checks.push({ check: 4, status: 'BLOCKED', reason: 'NO_SELECTED_EVIDENCE' });
      }
      const accepted = approved && promptPreserved && checks.every(check => check.status === 'PASS')
        && (conversation ? !acquisition.length && !records.length && !answerUrls.length && body?.answer?.grounding === 'model_knowledge'
          : answerCovered && body?.coverageSatisfied === true && body.evidenceSelected && clear?.decision === 'accept'
            && (caseId !== 'gaming-semantic-mechanic' || selection?.functionSupported === true)
            && records.length > 0 && body.selectedEvidenceIds?.length === records.length
            && records.every(record => body.selectedEvidenceIds?.includes(record.recordId)
              && record.identity === 'verified' && record.compatibility === 'verified'
              && answerUrls[record.citation - 1] === record.publicUrl));
      return { version: 1 as const, caseId, contractVersion: query.contractVersion, storagePolicy: query.storagePolicy, game: query.game,
        ...(caseId === 'gaming-semantic-version' && { requestedVersion, effectivePatch: body?.effectivePatch, scopedNotice,
          freshnessStatus: body?.freshnessStatus, applicabilityStatus: body?.applicabilityStatus }),
        question: query.question, semanticAssistance: query.contractVersion === 'gaming-hybrid-v2' ? query.semanticAssistance : undefined,
        spoilerTolerance: query.spoilerTolerance, progressPoint: query.progressPoint,
        outcome: { status: final?.status, state: body?.state, nextAction: body?.nextAction, reason: body?.reason,
          revision: body?.revision, accepted: approved, evidenceSelected: body?.evidenceSelected,
          coverageSatisfied: body?.coverageSatisfied, clearDecision: clear?.decision,
          answerCovered, functionSupported: selection?.functionSupported },
        acquisition, records, answerUrls, checks, accepted };
    }
  };
}

export type GamingSemanticTrace = ReturnType<ReturnType<typeof createGamingSemanticTrace>['finish']>;
