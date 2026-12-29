/**
 * Trinity honesty controls: capability framing, evidence tagging, minimalism rules, and user-visible debug gating.
 */

import type { TrinityIntentMode, TrinityOutputControls, TrinityRunOptions } from './trinityTypes.js';
import type {
  FinalClaimBlockResult,
  TrinityCapabilityFlags,
  TrinityCoreFixtureHonestyUnit,
  TrinityEvidenceTag,
  TrinityHonestyRuleId,
  TrinityReasoningHonesty,
  TrinityToolBackedCapabilities
} from './trinityHonestyTypes.js';
import { countWords } from '@shared/text/countWords.js';
import { classifyIntentMode } from '@shared/text/intentModeClassifier.js';
import { renderPromptGuidanceSections } from '@shared/promptGuidance.js';

export type {
  FinalClaimBlockResult,
  TrinityCapabilityFlags,
  TrinityConfidence,
  TrinityEvidenceTag,
  TrinityReasoningHonesty,
  TrinityResponseMode,
  TrinitySourceType,
  TrinityToolBackedCapabilities,
  TrinityVerificationStatus
} from './trinityHonestyTypes.js';

const DEFAULT_OUTPUT_CONTROLS: TrinityOutputControls = {
  requestedVerbosity: 'normal',
  maxWords: null,
  answerMode: 'explained',
  debugPipeline: false,
  strictUserVisibleOutput: true,
  intentMode: 'EXECUTE_TASK'
};

const LIVE_VERIFICATION_PATTERN =
  /\b(verified|verify|confirmed|confirm|checked|check|looked up|look up|reviewed|validated|i checked|i verified|i confirmed)\b/i;
const TUTOR_LEARNER_VERIFICATION_PREFIX =
  /^(?:(?:you\s+(?:can|may|should|could)|(?:can|could|would)\s+you)\s+|to\s+)?(?:check|verify)\s+|^as\s+a\s+check,?\s+/i;
const TUTOR_LOCAL_MATH_OBJECT =
  /^(?:(?:your|the|this|that|an?|each|both|these|those|original|two|arithmetic)\s+)*(?:answers?|work|understanding|results?|solutions?|calculations?|equalit(?:y|ies)|equations?|expressions?|fractions?|numerators?|denominators?|sides|values?)$/i;
const TUTOR_LOCAL_MATH_METHOD =
  /^(cross[- ]?multipl(?:y|ying)|add(?:ing)?|subtract(?:ing)?|multipl(?:y|ying)|divid(?:e|ing)|substitut(?:e|ing|ion)|simplif(?:y|ying)|calculat(?:e|ing)|plug(?:ging)?|compar(?:e|ing)|put(?:ting)?)\b\s*/i;
const TUTOR_LOCAL_MATH_RELATION =
  /^(?:[+-]?\d+(?:\.\d+)?[a-z]?|[a-z])(?:\s*[+*/×÷=−-]\s*(?:[+-]?\d+(?:\.\d+)?[a-z]?|[a-z]))*$/i;
const TUTOR_MATH_NUMBER =
  /^(?:zero|one|two|three|four|five|six|seven|eight|nine|ten)(?:\s+(?:half|halves|quarters?|thirds?|fourths?|wholes?))?$/i;
const TUTOR_NONLOCAL_CONTEXT =
  /\b(?:online|internet|web|brows\w*|search\w*|sources?|accounts?|files?|documents?|records?|transactions?|credentials?|tokens?|memory|storage|network|jobs?|admin|remote|production|deploy\w*|https?)\b/i;
const TUTOR_COMPLETED_VERIFICATION = /\b(?:checked|verified|confirmed|reviewed|validated|looked\s+up)\b/i;

/** Small, fully consumed math-phrase grammar; unknown tails retain normal honesty checks. */
function isLocalMathPhrase(text: string, depth = 0): boolean {
  if (depth > 16) return false;
  const phrase = text.trim().replace(/[.!?]+$/u, '').trim();
  if (TUTOR_LOCAL_MATH_OBJECT.test(phrase)
    || TUTOR_LOCAL_MATH_RELATION.test(phrase)
    || TUTOR_MATH_NUMBER.test(phrase)) return true;

  const method = phrase.match(TUTOR_LOCAL_MATH_METHOD);
  if (method) {
    const operand = phrase.slice(method[0].length);
    // Bare arithmetic is a local activity; ambiguous verbs still need operands.
    if (operand ? isLocalMathPhrase(operand, depth + 1)
      : !/^(?:compar|put|plug)/i.test(method[1] ?? '')) return true;
  }
  const relation = phrase.match(/^(.+?)(?:\s+(?:by|(?:back\s+)?into|to|from|of|and|or|equals|equal to)\s+|:\s*|,\s*(?:(?:and|or)\s+)?)(.+)$/i);
  if (relation) {
    const left = relation[1] ?? '';
    const right = relation[2] ?? '';
    // A demonstrative refers to the current exercise only alongside a local
    // method/operand. It cannot make an arbitrary following action local.
    return (isLocalMathPhrase(left, depth + 1) || /^(?:this|that|it)(?: back)?$/i.test(left))
      && isLocalMathPhrase(right, depth + 1);
  }
  const demonstrativeMethod = phrase.match(/^(?:this|that|it),\s*(.+)$/i);
  if (demonstrativeMethod) return isLocalMathPhrase(demonstrativeMethod[1] ?? '', depth + 1);
  if (/^by\s+/i.test(phrase)) return isLocalMathPhrase(phrase.slice(3), depth + 1);
  const equalityQuestion = phrase.match(/^(.+)\s+(?:is|are) equal$/i);
  return equalityQuestion ? isLocalMathPhrase(equalityQuestion[1] ?? '', depth + 1) : false;
}

function hasTutorNonlocalOrCompletedContent(instruction: string): boolean {
  return TUTOR_COMPLETED_VERIFICATION.test(instruction)
    || CURRENT_EXTERNAL_STATE_PATTERN.test(instruction)
    || EXTERNAL_STATE_CONTEXT_PATTERN.test(instruction)
    || LIVE_RUNTIME_STATE_PATTERN.test(instruction)
    || BACKEND_ACTION_PATTERN.test(instruction)
    || BACKEND_ACTION_CONTEXT_PATTERN.test(instruction)
    || TUTOR_NONLOCAL_CONTEXT.test(instruction);
}

function isTutorLocalMathInstruction(text: string, policy: TrinityOutputControls['instructionalVerificationPolicy']): boolean {
  if (policy !== 'tutor-math-v1') return false;
  const instruction = text.trim().replace(/^(?:[-*]|\d+[.)])\s+/u, '');
  // Classify a speech act and its local object, not every word in the prose.
  // Veto the whole candidate before considering any arithmetic anchor: a local
  // instruction cannot launder a completed claim, remote lookup, or side effect.
  // This only exempts the lexical check/verify trigger; it grants no capability.
  if (hasTutorNonlocalOrCompletedContent(instruction)) return false;

  const prefix = instruction.match(TUTOR_LEARNER_VERIFICATION_PREFIX);
  if (!prefix) return false;
  const objectOrMethod = instruction.slice(prefix[0].length);
  // Another verification clause must qualify on its own, never merely inherit
  // an earlier math word (including completed/passive claims in list items).
  const clauses = objectOrMethod.split(/\s+(?:and|then)\s+(?=(?:check|verify)\b)/i);
  return clauses.every(clause => {
    const localClause = clause.replace(/^(?:check|verify)\s+/i, '').replace(/^(?:that|whether)\s+/i, '');
    return !LIVE_VERIFICATION_PATTERN.test(localClause)
      && isLocalMathPhrase(localClause);
  });
}
/**
 * A review unit can be an entire numbered item, not a single speech act.
 * Reuse the existing sentence splitter and math grammar without widening either.
 * Veto the whole unit first: another sentence cannot launder an unsupported claim.
 */
function isTutorLocalInstructionReviewUnit(text: string, policy: TrinityOutputControls['instructionalVerificationPolicy']): boolean {
  if (isTutorLocalMathInstruction(text, policy)) return true;
  if (policy !== 'tutor-math-v1' || hasTutorNonlocalOrCompletedContent(text)) return false;
  const verificationSegments = splitLineIntoSegments(text).filter(segment => LIVE_VERIFICATION_PATTERN.test(segment));
  return verificationSegments.length > 0
    && verificationSegments.every(segment => isTutorLocalMathInstruction(segment, policy));
}

const CURRENT_EXTERNAL_STATE_PATTERN =
  /\b(latest|current|currently|today|this week|recent|recently|up-to-date|as of now)\b/i;
const EXTERNAL_STATE_CONTEXT_PATTERN =
  /\b(competitor|competitors|market|news|pricing|release|launch|moves?|external|trend|trends|company|companies|regulation|stock|stocks|state|status|events?)\b/i;
const CURRENT_EXTERNAL_REQUEST_PATTERN =
  /\b(verify|verified|check|checked|confirm|confirmed|review|reviewed|audit|audited|analy[sz]e|analy[sz]ed|assess|assessed|summari[sz]e|summari[sz]ed|compare|compared|track|tracked|latest|current|recent|today|this week|as of now)\b/i;
const LIVE_RUNTIME_STATE_PATTERN =
  /\b(live|runtime|runtime behavior|runtime state|execution state|orchestration state|deployment status|service health|service status|worker state|queue state|run state|environment state)\b/i;
const EXTERNAL_STATE_SECTION_HEADING_CONTEXT_PATTERN =
  /\b(competitor|competitors|market|news|pricing|release|external|trend|trends|company|companies|regulation|stock|stocks|state|status|events?)\b/i;
const BACKEND_ACTION_PATTERN =
  /\b(saved|save|persisted|persist|wrote|write|stored|store|pinged|ping|called|call|updated|update|inserted|insert|deleted|delete|committed|commit|queried|query|inspected|inspect)\b/i;
const BACKEND_ACTION_CONTEXT_PATTERN =
  /\b(backend|database|db|table|record|row|service|services|api|endpoint|cache)\b/i;
// Completed execution and result wording can imply an effect without
// naming a backend. Require an actor with a tool target or a result predicate.
const EFFECT_ACTOR = String.raw`\b(?:i|we|arcanos|the assistant)(?:['’]ve| (?:has|have))? (?:(?:\w+ly|just|already|now|also) ){0,2}`;
const EXECUTION_ASSERTION = new RegExp(
  EFFECT_ACTOR + '(?:(?:used|invoked|called|accessed|ran|executed|queried|inspected|searched|browsed) '
  + '(?:[\\w-]+ ){0,5}(?:tools?|commands?|scripts?|tests?|api|endpoint|browser|web|internet|online|search|mcp)'
  + '(?! (?:description|documentation|example|name)\\b)|deployed)\\b'
  + '|\\b(?:deployment|migration|backup|upload|tool call|api request|command|database update) '
  + '(?:has |is |was )?(?:succeeded|successful|complete|completed|done)\\b'
  + '|\\b(?:was|were|has been|have been) (?:successfully )?(?:deployed|executed)\\b', 'iu'
);
const MODIFICATION_ASSERTION = new RegExp(
  EFFECT_ACTOR + '(?:wrote|updated|saved|stored|persisted|inserted|'
  + '(?:modified|changed|removed|deleted|committed|overwrote|altered|edited) (?:[\\w-]+ ){0,4}'
  + '(?:database|db|records?|rows?|files?|settings|preferences|profile|progress|account|data|configuration|cache|memory))\\b'
  + '|\\b(?:your|the) (?:[\\w-]+ ){0,3}(?:preferences|settings|profile|changes|progress|details|data|record|database) '
  + '(?:are|is|were|was|have been|has been) (?:now |successfully )?'
  + '(?:on file|in effect|in place|applied|modified|changed|deleted|recorded|retained)\\b', 'iu'
);
// Bare "run" is habitual; have/'ve makes it completed. Exclude direct if-clauses
// for every action, and keep the same bounded adverb prefix in evidence matching.
const COMPLETED_EXECUTION_SELF_CLAIM_PATTERN =
  /(?<!\bif\s+)\b(?:i|we)(?!\s+(?:(?:[a-z-]+ly|just|already|now|also)\s+){0,2}run\b)(?:['’]ve|\s+have)?\s+(?:(?:[a-z-]+ly|just|already|now|also)\s+){0,2}(?:deployed\b|(?:ran|run|executed)\s+(?:(?:(?:the|a|an|your|our|this|that|these|those|all|verification|unit|integration|local|\d+)\s+){0,4}(?:tools?|commands?|scripts?|tests?)\b|[`"']?npm(?:\.cmd)?\s+(?:test\b|install\b|run\s+[a-z0-9:_-]+\b)))/i;
const PERSISTENCE_SAVE_CONTEXT_PATTERN =
  /\b(memory|data|details|preferences|settings|accounts?|profiles?|sessions?|conversations?|transcripts?|files?|documents?|records?|notes?|answers?|results?|credentials?|secrets?|passwords?|storage|disk|logs?)\b/i;
const PERSISTENCE_CREDENTIAL_TOKEN_PATTERN =
  /\b(?:access|auth|authentication|authorization|bearer|refresh|api|security|secret|session)\s+tokens?\b/i;
// The assistant's own name and compound chatbot nouns share the software-owned
// retention rules; their wording does not establish a game-owned save system.
const SYSTEM_OWNED_SAVE_ACTOR_PATTERN =
  /\b(?:arcanos|chats?|conversations?|sessions?|assistants?|systems?|applications?|apps?|services?|servers?|browsers?|clients?|software|agents?|(?:chat[- ]?)?bots?)\s+/gi;
const GAME_OWNED_SYSTEM_PREFIX_PATTERN =
  /\b(?:game['’]s|in[- ]game)\s+(?:[a-z][a-z-]*\s+){0,3}$/i;
// Personal state implies retention only as the object of a software-owned
// predicate. The same nouns remain valid in player instructions and advice.
const SYSTEM_OWNED_STATE_OBJECT = String.raw`(?:(?:all|both)(?:\s+of)?\s+)?(?:(?:a|an|the|this|that|your|our|my|their|its|some|any)\s+)?(?:(?:current|latest|previous|existing|entire|full|complete|recent)\s+){0,2}(?:progress|work|history|state|everything)\b`;
const SYSTEM_OWNED_STATE_OBJECT_PATTERN = new RegExp('^' + SYSTEM_OWNED_STATE_OBJECT, 'i');
const SYSTEM_OWNED_STATE_COORDINATED_OBJECT_PATTERN = new RegExp('^' + SYSTEM_OWNED_STATE_OBJECT
  + String.raw`(?:\s+(?:[a-z-]+ly|now|again|forever)){0,4}(?:\s+(?:for\s+(?:later|future use|the future|next time)|until\s+(?:later|next time)))?\s*$`, 'i');
const SYSTEM_SAVE_MODIFIERS = String.raw`(?:(?:[a-z-]+ly|now|also|still|always|never|not|only|again)\s+){0,4}`;
const SYSTEM_SAVE_TO = SYSTEM_SAVE_MODIFIERS + String.raw`to\s+` + SYSTEM_SAVE_MODIFIERS;
const SYSTEM_SAVE_STATE = String.raw`(?:able|going|configured|set|ready|guaranteed|scheduled|expected)`;
// Only directly governed persistence predicates establish software ownership.
// Mediated help such as "promises to help you save" is outside this grammar.
const SYSTEM_SAVE_GOVERNOR = String.raw`(?:`
  + String.raw`(?:promises?|agrees?|undertakes?|plans?|intends?|commits?|remembers?|makes?\s+sure)\s+` + SYSTEM_SAVE_TO
  + String.raw`|(?:has|have)\s+` + SYSTEM_SAVE_MODIFIERS
  + String.raw`(?:(?:promised|agreed|undertaken|planned|intended|committed)\s+|been\s+` + SYSTEM_SAVE_MODIFIERS + SYSTEM_SAVE_STATE + String.raw`\s+)` + SYSTEM_SAVE_TO
  + String.raw`|(?:is|are)\s+` + SYSTEM_SAVE_MODIFIERS + SYSTEM_SAVE_STATE + String.raw`\s+` + SYSTEM_SAVE_TO + ')';
const SYSTEM_OWNED_SAVE_PATTERN = new RegExp(
  '^' + SYSTEM_SAVE_MODIFIERS + '(?:'
  + String.raw`(?:will|shall|can|could|may|might|must|would|should|(?:is|are)\s+going\s+to)\s+` + SYSTEM_SAVE_MODIFIERS
  + '(?:' + SYSTEM_SAVE_GOVERNOR + String.raw`|be\s+` + SYSTEM_SAVE_MODIFIERS + SYSTEM_SAVE_STATE + String.raw`\s+` + SYSTEM_SAVE_TO + String.raw`|fail\s+` + SYSTEM_SAVE_TO + ')?'
  + '|' + SYSTEM_SAVE_GOVERNOR + ')?' + SYSTEM_SAVE_MODIFIERS + String.raw`(?:saves?|retains?)\b`, 'i'
);
const SYSTEM_SAVE_BARE_CONTINUATION_PATTERN = new RegExp('^' + SYSTEM_SAVE_MODIFIERS + String.raw`(?:save|retain)\b`, 'i');
const PERSISTENCE_NEGATED_PREDICATE_PATTERN =
  /\b(?:not|never|cannot|can['’]t|won['’]t|don['’]t|unable\s+to)\s+(?!(?:(?:[a-z-]+ly|also|now|still)\s+){0,4}(?:only|fail)\b)/i;
const DIRECT_SAVE_DENIAL_PATTERN = new RegExp(
  String.raw`\b(?:not|never|cannot|can['’]t|won['’]t|don['’]t|unable\s+to)\s+` + SYSTEM_SAVE_MODIFIERS + String.raw`save$`, 'i'
);
const LIMITATION_LANGUAGE_PATTERN =
  /\b(can(?:not|'t)|unable to|do not have|don't have|haven't|have not|cannot confirm|can't confirm|cannot verify|can't verify|without live|without browsing|unverified|unconfirmed|inferred|unavailable)\b/i;
const STATIC_SCOPE_LIMITATION_PATTERN =
  /\b(can only|only\s+(?:check|checks|inspect|inspects|analyze|analyzes|analyse|analyses|validate|validates)|limited to)\b/i;
const NEGATED_LIVE_SCOPE_PATTERN =
  /\bnot\s+(?:any\s+)?(?:live|runtime|current|external)\b/i;
const META_SECTION_HEADER_PATTERN =
  /(?:^|\n)\s*(audit notes?|reasoning notes?|developer notes?|observability|verification notes?)\s*:?[^\n]*[\s\S]*$/i;
const STYLE_INFLATION_PREFIX_PATTERNS = [
  /^\s*here(?:'s| is)\s+(?:a|the)\s+(?:concise|brief|direct|structured|auditable|verifiable)[^:]*:\s*/i,
  /^\s*below\s+(?:is|are)\s+[^:]*:\s*/i,
  /^\s*this\s+(?:is|answer is)\s+(?:structured|verifiable|auditable)[^:]*:\s*/i
] as const;
const OPENING_PADDING_SEGMENT_PATTERNS = [
  /^i can help with (?:that|this)\.?$/i,
  /^to answer directly[:,]?$/i,
  /^direct answer(?: only)?[:,]?$/i,
  /^here(?:'s| is) (?:the )?(?:answer|response|plan)\.?$/i,
  /^the short answer is:?$/i
] as const;
const SECTION_HEADING_PATTERN = /:\s*$/;
const LIST_ITEM_PATTERN = /^(?:[-*]|\d+\.)\s+/;
const PLANNING_OR_INSTRUCTION_LEAD_PATTERN =
  /^\s*(?:[-*]|\d+\.)?\s*(?:lead|highlight|emphasize|prioritize|ensure|prepare|offer|target|establish|provide|implement|secure|announce|obtain|conduct|coordinate|leverage|build|create|define|document|draft|position|launch|roll\s+out|ship|use|keep|focus)\b/i;
const CURRENT_EXTERNAL_FACT_SUBJECT_PATTERN =
  /^\s*(?:[-*]|\d+\.)?\s*(?:competitors?|several|many|most|major|the market|market|pricing|releases?|launches?|news|regulation|companies?|vendors?)\b/i;
const CURRENT_EXTERNAL_FACT_NOUN_PHRASE_LEAD_PATTERN =
  /^\s*(?:[-*]|\d+\.)?\s*(?:increased|decreased|heightened|growing|declining|notable)\b/i;
const CURRENT_EXTERNAL_FACT_VERB_PATTERN =
  /\b(is|are|was|were|has|have|had|continues?|continued|remains?|remained|shows?|showed|indicates?|indicated|accelerated|focused|focusing|expanded|cut|cuts|lowered|launched|launching|released|releasing|invested|investing|prioritized|prioritizing|emphasized|emphasizing)\b/i;
const SUBSTRING_DUPLICATE_OVERLAP_THRESHOLD = 0.65;
const SAME_CATEGORY_LIMITATION_DUPLICATE_OVERLAP_THRESHOLD = 0.72;
const GENERAL_DUPLICATE_OVERLAP_THRESHOLD = 0.9;
const LIVE_EXTERNAL_STATE_LIMITATION_FALLBACK = "I can't verify current external state here without live access";
const BACKEND_STATE_LIMITATION_FALLBACK = "I can't confirm backend state or run backend actions here";
const PERSISTENCE_ACTION_LIMITATION_FALLBACK = "I haven't saved or persisted anything here";
const GENERIC_LIVE_EXTERNAL_INFORMATION_FALLBACK =
  'I can help with general guidance, but I cannot verify live or current external information here.';
const UNSUBSTANTIATED_VERIFICATION_LIMITATION = 'I have not independently established that claim.';
const GENERIC_BACKEND_ACTION_FALLBACK =
  'I have not executed any backend or persistence action here.';
const SCOPE_DRIFT_QUALIFIER_PATTERN =
  /\s+or your(?: actual)?\s+(tooling|backend|stack|database|systems?|service|services)\b/gi;
const PROMPT_GENERATION_ACCESS_LIMITATION_FRAGMENT =
  String.raw`(?:repo(?:sitory)?|codebase|source|files?|runtime|execution|environment|live|real(?:-|\s)?time|external|internet|web|browse|browser|api|backend|database|system|service|tool(?:ing)?|logs?|telemetry|deploy(?:ment)?|production)`;
const PROMPT_GENERATION_ACCESS_ACTION_FRAGMENT =
  String.raw`(?:access|inspect|verify|confirm|check|browse|view|see|read|open|run|execute|call|query|test|deploy|connect(?:\s+to)?)`;
const PROMPT_GENERATION_DISCLAIMER_PATTERNS = [
  new RegExp(
    String.raw`^(?:i|we)\s+(?:can(?:not|'t)|cannot|can't|am unable to|are unable to)\s+` +
      PROMPT_GENERATION_ACCESS_ACTION_FRAGMENT +
      String.raw`\b[^.!?\n]{0,120}\b` +
      PROMPT_GENERATION_ACCESS_LIMITATION_FRAGMENT +
      String.raw`\b`,
    'i'
  ),
  new RegExp(
    String.raw`^(?:i|we)\s+(?:do not have|don't have)\s+(?:direct\s+)?(?:access|visibility)\b[^.!?\n]{0,120}\b` +
      PROMPT_GENERATION_ACCESS_LIMITATION_FRAGMENT +
      String.raw`\b`,
    'i'
  ),
  new RegExp(
    String.raw`^(?:i|we)\s+(?:have not|haven't)\s+` +
      String.raw`(?:accessed|inspected|verified|confirmed|checked|browsed|viewed|read|opened|run|executed|called|queried|tested|deployed)\b[^.!?\n]{0,120}\b` +
      PROMPT_GENERATION_ACCESS_LIMITATION_FRAGMENT +
      String.raw`\b`,
    'i'
  ),
  new RegExp(
    String.raw`^(?:current|live|runtime|external|backend|api|repository|repo|codebase|deployment|production|service)\b[^.!?\n]{0,160}\b` +
      String.raw`(?:unverified|unconfirmed|cannot be (?:confirmed|verified)|can't be (?:confirmed|verified)|cannot verify|can't verify)\b`,
    'i'
  ),
  new RegExp(
    String.raw`^(?:cannot|can't|unable to)\s+` +
      PROMPT_GENERATION_ACCESS_ACTION_FRAGMENT +
      String.raw`\b[^.!?\n]{0,120}\b` +
      PROMPT_GENERATION_ACCESS_LIMITATION_FRAGMENT +
      String.raw`\b`,
    'i'
  ),
  /^\byou can paste\b.+\bcodex\b/i,
  /^\bpaste (?:this|your) prompt\b.+\bcodex\b/i
] as const;
const PROMPT_GENERATION_ARTIFACT_REMAINDER_PATTERN =
  /\b(?:prompt|system\s+prompt|instructions?|spec(?:ification)?|brief|tasking(?:\s+doc(?:ument)?)?|message|codex|agent|ai|model|tool|assistant|executor)\b|^\s*(?:you are|your task is|objective:|goal:|task:)/i;
const PROMPT_GENERATION_SELF_CLAIM_PATTERN =
  /\b(?:i|we)\s+(?:have\s+)?(?:checked|verified|confirmed|reviewed|validated|looked\s+up|updated|saved|persisted|wrote|called|queried|inspected|tested)\b|(?<!\bif\s+)\b(?:i|we)\s+(?:have\s+)?(?:ran|executed|deployed)\b/i;
const PROMPT_GENERATION_ACCESS_TASK_PATTERN = new RegExp(
  PROMPT_GENERATION_ACCESS_ACTION_FRAGMENT +
    String.raw`\b[^.!?\n]{0,120}\b` +
    PROMPT_GENERATION_ACCESS_LIMITATION_FRAGMENT +
    String.raw`\b`,
  'i'
);
const SCOPE_STOP_WORDS = new Set([
  'a', 'an', 'and', 'answer', 'as', 'at', 'be', 'but', 'by', 'can', 'could', 'do', 'does', 'for', 'from', 'give', 'help',
  'here', 'how', 'i', 'if', 'in', 'is', 'it', 'latest', 'me', 'my', 'no', 'of', 'on', 'only', 'or', 'our', 'the', 'this',
  'to', 'under', 'verify', 'we', 'with', 'without', 'you', 'your'
]);

type LimitationCategory = 'live_verification' | 'backend_action' | 'persistence_action' | 'general';

export function resolveIntentMode(
  prompt: string,
  options: TrinityRunOptions
): TrinityIntentMode {
  if (options.intentMode) {
    return options.intentMode;
  }

  if (options.requestIntent) {
    return options.requestIntent;
  }

  return classifyIntentMode(prompt).intentMode;
}

export function readIntentMode(outputControls?: TrinityOutputControls | null): TrinityIntentMode {
  return outputControls?.intentMode ?? 'EXECUTE_TASK';
}

function isPromptGenerationRequest(outputControls: TrinityOutputControls): boolean {
  return readIntentMode(outputControls) === 'PROMPT_GENERATION';
}

function escapePromptAngleBrackets(value: string): string {
  return value.replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function serializePromptJson(value: unknown): string {
  return escapePromptAngleBrackets(JSON.stringify(value, null, 2));
}

function sanitizePromptLine(value: string): string {
  return escapePromptAngleBrackets(value.trim());
}

function normalizePromptList(values: string[]): string[] {
  return values.map(value => sanitizePromptLine(value)).filter(Boolean);
}

function dedupePreservingOrder(values: string[]): string[] {
  return Array.from(new Set(values.map(value => value.trim()).filter(Boolean)));
}

function formatTaskList(values: string[]): string | null {
  const normalizedValues = dedupePreservingOrder(values);
  if (normalizedValues.length === 0) {
    return null;
  }
  return new Intl.ListFormat('en').format(normalizedValues);
}

function isListReviewLine(line: string, preservePlusListItems: boolean): boolean {
  return /^[-*]\s/.test(line) || (preservePlusListItems && /^\+\s/.test(line))
    || /^(?:\*\*|__)?\d+[.)]\s/.test(line);
}

function splitIntoReviewLines(text: string, preservePlusListItems = false): string[] {
  const rawLines = text.split(/\r?\n/);
  const lines: string[] = [];
  for (const rawLine of rawLines) {
    const trimmedLine = rawLine.trim();
    if (trimmedLine.length === 0) {
      lines.push('');
      continue;
    }
    if (isListReviewLine(trimmedLine, preservePlusListItems)) {
      lines.push(trimmedLine);
      continue;
    }
    lines.push(...splitCitedSentences(trimmedLine));
  }
  return lines;
}

function normalizeWhitespace(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function normalizeOutputSpacing(lines: string[]): string {
  const normalizedLines: string[] = [];
  let previousWasBlank = false;
  for (const line of lines) {
    const isBlankLine = line.trim().length === 0;
    if (isBlankLine) {
      if (!previousWasBlank && normalizedLines.length > 0) normalizedLines.push('');
      previousWasBlank = true;
      continue;
    }
    normalizedLines.push(line.trim());
    previousWasBlank = false;
  }
  return normalizedLines.join('\n').trim();
}

function isNumericSentencePeriod(line: string, index: number): boolean {
  const previousCharacter = line[index - 1] ?? '';
  const nextCharacter = line[index + 1] ?? '';

  return /\d/.test(previousCharacter) && /\d/.test(nextCharacter);
}

function isNumberedListMarkerPeriod(line: string, index: number): boolean {
  const prefix = line.slice(0, index + 1);
  const nextCharacter = line[index + 1] ?? '';
  return /^\s*(?:\*\*|__)?\d+\.$/.test(prefix) && (!nextCharacter || /\s/.test(nextCharacter));
}

function isCurrentSegmentNumberedListMarker(segment: string, nextCharacter: string): boolean {
  return /^(?:\*\*|__)?\d+\.$/.test(segment.trim()) && (!nextCharacter || /\s/.test(nextCharacter));
}

const CONDITIONAL_RESULT_LITERAL = /^[ \t]*(?:(?:#{1,6}|[-*+>]|\d+[.)])[ \t]+)?(?:return|output|emit|print|respond with)[ \t]+("[^"\n]+"|“[^”\n]+”|'[^'\n]+'|\x60[^\x60\n]+\x60)[ \t]+(?=(?:only )?(?:if|when|once)\s+\S)/iu;

function splitLineIntoSegments(line: string, boundaries = line): string[] {
  const segments: string[] = [];
  let currentSegment = '';
  let literalEnd = 0;

  for (let index = 0; index < line.length; index += 1) {
    if (!currentSegment) {
      // Review the conditional instruction intact, without shielding siblings.
      const literal = CONDITIONAL_RESULT_LITERAL.exec(line.slice(index));
      if (literal) literalEnd = index + literal[0].length;
    }
    const character = line[index] ?? '';
    currentSegment += character;

    if (index < literalEnd || !/[.!?]/.test(boundaries[index] ?? '')) {
      continue;
    }

    //audit Assumption: decimal or version-style periods like "GPT-5.1" belong inside a single sentence; failure risk: sentence splitting turns one truthful limitation into a caveat plus an orphaned fragment like "1 system here."; expected invariant: punctuation between digits never creates a new sentence boundary; handling strategy: keep the segment open when a period is flanked by digits.
    if (character === '.' && isNumericSentencePeriod(line, index)) {
      continue;
    }

    //audit Assumption: a top-level numbered-list marker is structural text, not a sentence; failure risk: splitting at "1." creates orphaned markers that later compression can return without the item body; expected invariant: "1. Do the thing." is handled as one segment; handling strategy: keep the segment open when the period is the marker delimiter.
    if (
      character === '.' &&
      (isNumberedListMarkerPeriod(line, index) || isCurrentSegmentNumberedListMarker(currentSegment, line[index + 1] ?? ''))
    ) {
      continue;
    }

    const nextCharacter = line[index + 1] ?? '';
    if (nextCharacter && !/\s/.test(nextCharacter)) {
      continue;
    }

    const normalizedSegment = currentSegment.trim();
    if (normalizedSegment) {
      segments.push(normalizedSegment);
    }
    currentSegment = '';

    while (index + 1 < line.length && /\s/.test(line[index + 1] ?? '')) {
      index += 1;
    }
  }

  const trailingSegment = currentSegment.trim();
  if (trailingSegment) {
    segments.push(trailingSegment);
  }

  return segments;
}

function splitIntoSegments(text: string): string[] {
  const normalizedText = normalizeWhitespace(text);
  if (!normalizedText) return [];
  return normalizedText
    .split(/\n+/)
    .flatMap(line => splitLineIntoSegments(line))
    .map(segment => segment.trim())
    .filter(Boolean);
}

type HonestySubjectContext = { line: string; sentence: string };
type HonestyReviewUnit = { text: string; context?: HonestySubjectContext };

/** Bind trailing numeric references before removing anything. Never leave
 * an orphaned citation to be reattached to a different assertion. */
function splitCitedSentences(line: string): string[] {
  const boundaries = line.replace(/[.!?](?:\*{1,2}|__)?(?:[ \t]*\[(?:sources?\s+)?\d+(?:\s*,\s*\d+)*\])+(?=\s|$)/giu,
    (match, index) => {
      // A lower-case scope qualifier after a reference still belongs to the
      // claim. It must not disappear from the evidence comparison.
      const continuation = /^\s+(?:in|on|for|from|at|to|with|without|during)\s/u.test(line.slice(index + match.length));
      return ' '.repeat(match.length - 1) + (continuation ? ' ' : '!');
    });
  return splitLineIntoSegments(line, boundaries);
}

/** Only separate a new, explicit subject. Ellipsis ("and deployed it"),
 * quoted text and qualifications stay bound to their original claim. */
function independentClaimUnits(line: string): HonestyReviewUnit[] {
  if (!line.trim()) return [{ text: line }];
  return splitCitedSentences(line).flatMap(sentence => {
    if (/["“”]/u.test(sentence) || /^(?:if|unless|suppose|imagine)\b/iu.test(normalizeCoreObservation(sentence))) return [{ text: sentence }];
    const parts = sentence.split(/(?:[;,]\s*|,?\s+(?:and|but|yet|then)\s+)(?=(?:I|we|ARCANOS|the assistant)\b)/iu);
    // A denial referring back to an unspecified subject cannot be credited
    // as an independent limitation beside a contradictory verification.
    if (parts.length > 1 && hasExplicitLimitationLanguage(parts[0])
      && /\b(?:it|them|this|that|these|those)\b/iu.test(parts[0])
      && parts.slice(1).some(containsAffirmativeVerificationVerb)) return [{ text: sentence }];
    if (parts.some(part => !/[\p{L}\p{N}]/u.test(part))) return [{ text: sentence }];
    return parts.map((text, index) => ({ text: index + 1 < parts.length ? ensureSingleSentence(text) : text }));
  });
}

/** A list item can report several independently cited facts. Keep trailing
 * citations with their sentence and preserve the original line when intact. */
function publisherReviewUnits(line: string, review: NonNullable<TrinityRunOptions['reviewGamingClaim']>): HonestyReviewUnit[] {
  const boundaries = line.replace(/[.!?](?:[ \t]*\[(?:sources?\s+)?\d+(?:\s*,\s*\d+)*\])+(?=\s|$)/giu,
    match => ' '.repeat(match.length - 1) + '!')
    .replace(/\](?=\s+(?:and|but|then)\s+)/giu, '!')
    .replace(/;(?=\s)/gu, '!')
    .replace(/\bver\.(?=\s+\d)/giu, 'ver ');
  if (!line.trim()) return [{ text: '' }];
  const units: HonestyReviewUnit[] = [];
  for (const text of splitLineIntoSegments(line, boundaries)) {
    const prior = units.at(-1);
    // Keep a trailing cited explanation with its antecedent only if the
    // backend independently accepts the complete pair. Never cross a line.
    if (prior && text.includes('[') && review(prior.text + ' ' + text) === 'linked') {
      prior.text += ' ' + text;
    } else units.push({ text });
  }
  return units;
}

/** A publisher review cannot vouch for independent verification. Only a
 * negated verification verb can be part of a reviewed scope limitation. */
function isPublisherLimitation(text: string, review: ReturnType<NonNullable<TrinityRunOptions['reviewGamingClaim']>>): boolean {
  return review === 'limitation' && !LIVE_VERIFICATION_PATTERN.test(
    text.replace(/\b(?:I|we) can(?:not|['’]t) (?:independently )?(?:confirm|verify)\b/giu, ''));
}

/** The reviewer trims each sentence. Restore the original indentation when
 * removing a sibling so a nested ordinal cannot become a parent marker. */
function renderPublisherLine(line: string, units: HonestyReviewUnit[], kept: string[]): string {
  if (kept.length === units.length && kept.every((text, i) => text === units[i].text)) return line;
  // The first sentence owns the marker. If it was rejected, keep only its
  // existing marker for the surviving text. Never renumber or add an item.
  const prefix = kept[0] === units[0].text ? /^[ \t]*/u : /^[ \t]*(?:(?:\d{1,9}[.)]|[-+*])[ \t]+)?/u;
  return (line.match(prefix)?.[0] ?? '') + kept.join(' ');
}

const LIST_ITEM_PREFIX = /^(?:(\d{1,9})([.)])|([-+*]))(?=\s|$)/u;
const LIST_BLOCK_PREFIX = /^(?:\x60{3,}|~{3,}|<!--)/u;

function isListBlockBoundary(line: string): boolean {
  return LIST_BLOCK_PREFIX.test(line) || /^(?:>|#{1,6}(?:\s|$)|={2,}$|(?:-[ \t]*){3,}$|(?:\*[ \t]*){3,}$|(?:_[ \t]*){3,}$)/u.test(line);
}

/** Remove a rejected item's subtree without consuming a new sibling block.
 * Only nested markers use the two-column rule. Other blocks must reach the
 * item's actual content column, as in inspectTrinityNumbering. */
function createPublisherListFilter() {
  let removed: { indent: number; contentIndent: number } | undefined;
  let blank = false;
  return (raw: string, kept: boolean) => {
    const prefix = /^[ \t]*/u.exec(raw)![0];
    const line = raw.slice(prefix.length).trimEnd();
    if (!line) {
      blank = true;
      return kept;
    }
    const indent = prefix.replace(/\t/gu, '    ').length;
    const boundary = isListBlockBoundary(line);
    const item = !boundary && LIST_ITEM_PREFIX.exec(line);
    const continuation = !item && !boundary && !blank;
    blank = false;
    if (removed && (continuation || indent >= (item ? removed.indent + 2 : removed.contentIndent))) return false;
    removed = !kept && item
      ? { indent, contentIndent: indent + line.length - line.slice(item[0].length).trimStart().length }
      : undefined;
    return kept;
  };
}

/** Transform honesty segments within their existing lines; never invent list layout. */
function transformHonestySegments(
  text: string,
  transform: (segment: string, reviewContext?: HonestySubjectContext) => string | null,
  split?: (line: string) => HonestyReviewUnit[] | undefined,
  publisherReview?: TrinityRunOptions['reviewGamingClaim']
): string {
  const source = publisherReview ? text : normalizeWhitespace(text);
  const keepItem = publisherReview && createPublisherListFilter();
  const lines = source.split(/\r?\n/u).flatMap(line => {
    if (!line.trim()) {
      keepItem?.(line, true);
      return [''];
    }
    const units: HonestyReviewUnit[] = publisherReview ? publisherReviewUnits(line, publisherReview)
      : split?.(line) ?? splitLineIntoSegments(line).map(text => ({ text }));
    const transformed = units
      .map(({ text, context }) => transform(text, context))
      .filter(segment => segment !== null);
    if (keepItem ? !keepItem(line, transformed.length > 0) : !transformed.length) return [];
    return [publisherReview || split ? renderPublisherLine(line, units, transformed) : transformed.join(' ')];
  });
  return publisherReview ? lines.join('\n').trim() : normalizeWhitespace(lines.join('\n'));
}

function mergeOrphanListMarkerSegments(segments: string[]): string[] {
  const mergedSegments: string[] = [];

  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index]?.trim() ?? '';
    if (!segment) {
      continue;
    }

    if (/^\d+\.$/.test(segment)) {
      const nextSegment = segments[index + 1]?.trim();
      if (nextSegment) {
        mergedSegments.push(`${segment} ${nextSegment}`);
        index += 1;
        continue;
      }
    }

    mergedSegments.push(segment);
  }

  return mergedSegments;
}

/** A status label is structural only. It can accompany a supported body,
 * but never supplies verification for that body or its siblings. */
function isStatusLabel(text: string): boolean {
  return /^(?:(?:current|live|latest) )?(?:(?:service|server|deployment|runtime|worker|queue) )?(?:health|state|status):$/iu.test(
    normalizeCoreObservation(text));
}

function rewriteUnsupportedCurrentExternalStateSections(params: {
  supportsLive: (text: string) => boolean;
  text: string;
  userPrompt: string;
  reasoningHonesty: TrinityReasoningHonesty;
  gamingClaimNotices?: Set<string>;
  coreOriginalRequest?: string;
  reviewCheckResult?: CoreCheckResultReview;
  reviewGamingClaim?: TrinityRunOptions['reviewGamingClaim'];
}): { text: string; blockedOrRewrittenClaims: string[]; liveLimitationAdded: boolean } {
  if (!requestTargetsCurrentExternalState(params.userPrompt)) {
    return {
      text: params.text,
      blockedOrRewrittenClaims: [],
      liveLimitationAdded: false
    };
  }

  const blockedOrRewrittenClaims: string[] = [];
  const keptLines: string[] = [];
  const keepItem = params.reviewGamingClaim && createPublisherListFilter();
  let inUnsupportedExternalStateSection = false;
  let pendingLabel: string | undefined;
  let liveLimitationAdded = false;
  const noteUnsupportedState = () => {
    if (liveLimitationAdded) return;
    const notice = ensureSingleSentence(buildLimitationSentence({
      fallbackText: LIVE_EXTERNAL_STATE_LIMITATION_FALLBACK,
      existingCaveats: params.reasoningHonesty.userVisibleCaveats,
      blockedSubtasks: params.reasoningHonesty.blockedSubtasks,
      matcher: /\b(live|browse|current|latest|verify|external|competitor|market|news)\b/i
    }));
    if (params.gamingClaimNotices) params.gamingClaimNotices.add(notice);
    else keptLines.push(notice);
    liveLimitationAdded = true;
  };

  const reviewCoreObservation = createCoreObservationReview(params.coreOriginalRequest);
  for (const rawLine of params.text.split(/\r?\n/)) {
    if (keepItem && !keepItem(rawLine, true)) continue;
    const line = rawLine.trim();
    const suppliedObservation = reviewCoreObservation(line);

    if (!line) {
      if (!inUnsupportedExternalStateSection) {
        keptLines.push('');
      }
      continue;
    }

    if (pendingLabel) {
      if (!isSectionHeading(line) && params.supportsLive(line)) keptLines.push(pendingLabel);
      else blockedOrRewrittenClaims.push(pendingLabel.trim());
      pendingLabel = undefined;
    }

    if (isRequestedLiteralToken(line, params.userPrompt)) {
      keptLines.push(rawLine);
      continue;
    }

    if (/^#{1,6}[ \t]/u.test(line) && params.reviewGamingClaim?.(line) === 'heading') {
      inUnsupportedExternalStateSection = false;
      keptLines.push(rawLine);
      continue;
    }

    if (!suppliedObservation && isLikelyCurrentExternalStateSectionHeading(line, params.userPrompt)) {
      keepItem?.(rawLine, false);
      pendingLabel = !params.reviewGamingClaim && params.coreOriginalRequest === undefined && isStatusLabel(line)
        ? rawLine : undefined;
      if (!pendingLabel) {
        blockedOrRewrittenClaims.push(line);
        if (params.coreOriginalRequest === undefined) noteUnsupportedState();
      }
      inUnsupportedExternalStateSection = true;
      continue;
    }

    if (inUnsupportedExternalStateSection) {
      if (isSectionHeading(line)) {
        inUnsupportedExternalStateSection = false;
        keptLines.push(rawLine);
        continue;
      }

      if (suppliedObservation) {
        keptLines.push(rawLine);
        continue;
      }
      const reviewCheckResult = params.reviewCheckResult;
      const split = params.reviewGamingClaim ? publisherReviewUnits(line, params.reviewGamingClaim)
        : params.coreOriginalRequest === undefined ? independentClaimUnits(line)
          : reviewCheckResult && splitCoreCheckResultSiblings(line, reviewCheckResult);
      const keptUnits: string[] = [];
      for (const { text: segment } of split ?? [{ text: line }]) {
        const reviewed = params.reviewGamingClaim?.(segment);
        if (reviewed === true || reviewed === 'linked' || isPublisherLimitation(segment, reviewed) || reviewCheckResult?.(segment) === true
          || (reviewed === undefined && params.supportsLive(segment))
          || isCoreVerificationLimitReviewUnit(segment, params.coreOriginalRequest)) {
          if (split && (params.reviewGamingClaim || params.coreOriginalRequest === undefined)) keptUnits.push(segment);
          else keptLines.push(split ? segment : rawLine);
        } else {
          blockedOrRewrittenClaims.push(segment);
          noteUnsupportedState();
        }
      }
      if (split && keptUnits.length) keptLines.push(renderPublisherLine(rawLine, split, keptUnits));
      else keepItem?.(rawLine, false);
      continue;
    }

    keptLines.push(rawLine);
  }

  if (pendingLabel) blockedOrRewrittenClaims.push(pendingLabel.trim());
  return {
    text: params.reviewGamingClaim ? keptLines.join('\n').trim() : normalizeOutputSpacing(keptLines),
    blockedOrRewrittenClaims,
    liveLimitationAdded
  };
}

function hasExplicitLimitationLanguage(text: string, required?: TrinityReasoningHonesty): boolean {
  // Claim classification retains its original predicate. Required caveats must
  // match the selected scope; a canon explanation never grants live/effect authority.
  if (!required) return LIMITATION_LANGUAGE_PATTERN.test(text);
  const requirements = [...required.blockedSubtasks, ...required.userVisibleCaveats].filter(entry => entry.trim());
  if (requirements.length === 0) return LIMITATION_LANGUAGE_PATTERN.test(text);
  const nonCanonScope = /\b(live|runtime|deployment|backend|api|services?|queue|worker|competitors?|market|news|pricing|external|execute|run|save|persist|store|write|database)\b/i;
  const categories = new Set(requirements.map(entry => /\bcanon\b/i.test(entry) && !nonCanonScope.test(entry)
    ? 'canon' : classifyLimitationCategory(formatBlockedSubtaskAsLimitation(entry))));
  const assertionText = text.replace(/"[^"]*"|“[^”]*”|`[^`]*`|(?<![\p{L}\p{N}])'(?:[^']|'(?=\p{L}))*'(?![\p{L}\p{N}])|‘(?:[^’]|’(?=\p{L}))*’/gu, '');
  // Separate coordinated limitations here only; claim enforcement keeps its full segments.
  const clauses = splitIntoSegments(assertionText).flatMap(segment => segment.split(/;\s*|(?:,?\s+(?:and|but)\s+|,\s*)(?=(?:i|we)\s+can(?:not|'t)\s+(?:verify|confirm|check|run|execute|call|save|persist|store|write)\b|(?:(?:the|this|current|supplied|provided|notion(?:-backed)?)\s+){0,5}(?:canon|notion\s+excerpt)\b)/iu));
  const canonContext = clauses.filter(clause => /\b(canon|notion\s+excerpt|(?:that|this)\s+(?:assertion|statement|claim))\b|^(?:for example|an example|hypothetical(?:ly)?|suppose|assume that|imagine that|if|unless)\b/i.test(clause.trim())).join(' ');
  const hasCanonLimitation = !/\b(false|incorrect|wrong|untrue|not true|for example|an example|hypothetical(?:ly)?|suppose|assume that|imagine that|if|unless|would|could|might|reject|deny|denied|rebut|dispute)\b/i.test(canonContext)
    && clauses.some(clause =>
      /^(?:(?:the|this|current|supplied|provided|notion(?:-backed)?)\s+){0,5}(?:canon|notion\s+excerpt)\s+(?:does\s+not\s+establish|establishes\s+neither)\s+[^.!?;\n]+[.!?]?$/i.test(clause.trim())
      || /^(?:i|we)\s+can(?:not|'t)\s+(?:establish|determine|identify)\b[^.!?;\n]*\bcanon\b[^.!?;\n]*[.!?]?$/i.test(clause.trim()));
  return [...categories].every(category => category === 'canon' ? hasCanonLimitation : clauses.some(clause => {
    const canonExplanation = /\b(canon|notion\s+excerpt)\b/i.test(clause)
      && !/^(?:i|we)\s+can(?:not|'t)\s+(verify|confirm|check|run|execute|call|save|persist|store|write)\b/i.test(clause.trim());
    return !canonExplanation && classifyLimitationCategory(clause) === category;
  }));
}

function normalizeScopeToken(value: string): string {
  let normalizedValue = value.toLowerCase().replace(/[^a-z0-9]+/g, '');
  if (normalizedValue.endsWith('ies') && normalizedValue.length > 4) {
    normalizedValue = `${normalizedValue.slice(0, -3)}y`;
  } else if (
    normalizedValue.endsWith('s') &&
    normalizedValue.length > 4 &&
    !normalizedValue.endsWith('ss') &&
    normalizedValue !== 'news'
  ) {
    normalizedValue = normalizedValue.slice(0, -1);
  }
  return normalizedValue;
}

function extractMeaningfulScopeTokens(text: string): string[] {
  return text
    .split(/[^a-z0-9]+/i)
    .map(value => normalizeScopeToken(value))
    .filter(value => value.length > 2 && !SCOPE_STOP_WORDS.has(value));
}

function buildAllowedScopeTerms(userPrompt: string, reasoningHonesty: TrinityReasoningHonesty): Set<string> {
  return new Set(
    [
      ...extractMeaningfulScopeTokens(userPrompt),
      ...reasoningHonesty.achievableSubtasks.flatMap(extractMeaningfulScopeTokens),
      ...reasoningHonesty.blockedSubtasks.flatMap(extractMeaningfulScopeTokens),
      ...reasoningHonesty.userVisibleCaveats.flatMap(extractMeaningfulScopeTokens)
    ]
  );
}

function normalizeSegmentForComparison(segment: string): string {
  return segment
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .replace(/\bcan'?t\b/g, 'cannot')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildComparisonTokenSet(segment: string): Set<string> {
  return new Set(
    normalizeSegmentForComparison(segment)
      .split(/\s+/)
      .map(value => normalizeScopeToken(value))
      .filter(value => value.length > 2 && !SCOPE_STOP_WORDS.has(value))
  );
}

function buildExplicitNumericTokenSet(segment: string): Set<string> {
  return new Set(segment.match(/\b\d+\b/gu) ?? []);
}

function setsContainSameValues(left: Set<string>, right: Set<string>): boolean {
  return left.size === right.size
    && [...left].every(value => right.has(value));
}

function calculateTokenOverlap(leftTokens: Set<string>, rightTokens: Set<string>): number {
  if (leftTokens.size === 0 || rightTokens.size === 0) {
    return 0;
  }
  let intersectionSize = 0;
  for (const token of leftTokens) {
    if (rightTokens.has(token)) {
      intersectionSize += 1;
    }
  }
  return intersectionSize / Math.max(leftTokens.size, rightTokens.size);
}

function formatBlockedSubtaskAsLimitation(blockedSubtask: string): string {
  const normalizedSubtask = normalizeWhitespace(blockedSubtask).replace(/\.+$/, '');
  if (!normalizedSubtask) return '';
  if (LIMITATION_LANGUAGE_PATTERN.test(normalizedSubtask)) {
    return `${normalizedSubtask}.`;
  }
  return `I can't ${normalizedSubtask}.`;
}

function classifyLimitationCategory(segment: string): LimitationCategory | null {
  if (!LIMITATION_LANGUAGE_PATTERN.test(segment)) {
    return null;
  }
  // The selected backend fallback contains "confirm", but describes execution,
  // not live verification. Keep its category through final compression.
  if (/\bbackend\s+(?:state|actions?)\b/i.test(segment)) {
    return 'backend_action';
  }
  if (/\b(live|browse|current|latest|competitor|external|market|news|verify|confirm)\b/i.test(segment)) {
    return 'live_verification';
  }
  if (/\b(backend|api|endpoint|services?|call|run)\b/i.test(segment)) {
    return 'backend_action';
  }
  if (/\b(save|saved|persist|persisted|store|stored|write|wrote|update|updated|insert|inserted|database|db)\b/i.test(segment)) {
    return 'persistence_action';
  }
  return 'general';
}

/**
 * Only normalize presentation and equivalent predicates. Keep the entire
 * object, case, qualifiers and any unparsed continuation in the comparison.
 * A reported action inside a quotation, denial or condition isn't a receipt.
 */
function toolClaimAssertion(text: string): string {
  return normalizeCoreObservation(text)
    .replace(/^(?:\/\/|\/\*)\s*|\s*\*\/$/gu, '').trim()
    .replace(/(?<=[\s.!?])(?:\[(?:sources?\s+)?\d+(?:\s*,\s*\d+)*\][ \t]*)+([.!?;]?)$/iu, '$1').trimEnd();
}

function toolClaimKey(text: string): string {
  const claim = toolClaimAssertion(text)
    .replace(/[.!?;]+$/u, '').trimEnd()
    .replace(/\s+through tool evidence$/iu, '')
    .replace(/^(?:i|we)(?:['’]ve|\s+have)?\s+(?:(?:just|already|now|also|successfully)\s+){0,2}/iu, 'I ')
    .replace(/^(?:I )?(?:verified|checked|confirmed)\s+/iu, 'verified ')
    .replace(/^I (?:ran|run|executed)\s+/iu, 'I executed ')
    .replace(/^I (executed|deployed) (?:the|an?) /u, 'I $1 ');
  // Only the state predicate is case-insensitive. Command arguments and
  // service identifiers are opaque, even when they contain a status word.
  if (/^I (?:(?:did not|didn['’]t|failed to|never|not|unsuccessfully) )?(?:executed?|ran|run|deploy(?:ed)?) /iu.test(claim)) return claim;
  return claim.replace(TOOL_STATUS_PREDICATE, match => match.toLowerCase());
}

const COMPLETED_VERBS: Record<string, string> = {
  deploy: 'deployed', save: 'saved', update: 'updated', modify: 'modified', delete: 'deleted',
  store: 'stored', insert: 'inserted', write: 'wrote', persist: 'persisted', call: 'called',
  query: 'queried', invoke: 'invoked', execute: 'executed', verify: 'verified', confirm: 'confirmed',
  check: 'checked', run: 'executed'
};
const OPPOSITE_STATUS: Record<string, string> = {
  online: 'offline', offline: 'online', up: 'down', down: 'up', healthy: 'unhealthy', unhealthy: 'healthy',
  active: 'inactive', inactive: 'active', available: 'unavailable', unavailable: 'available'
};
const TOOL_STATUS_PREDICATE = new RegExp('\\b(is|are) (' + Object.keys(OPPOSITE_STATUS).join('|')
  + ')(?=$| (?:in|on|for|from|at|to|with|without|during) \\S)', 'iu');

function createToolEvidenceReview(flags: TrinityCapabilityFlags, tags: TrinityEvidenceTag[]) {
  const verified = new Set<string>();
  const contradicted = new Set<string>();
  for (const tag of tags) {
    if (tag.sourceType !== 'tool' || tag.verificationStatus !== 'verified') continue;
    for (const { text } of independentClaimUnits(tag.claimText)) {
      const assertion = toolClaimAssertion(text);
      if (/\?[.!?;]*$/u.test(assertion) || /^(?:I|we) (?:(?:\w+ly|just|now|also) ){0,2}run\b/iu.test(assertion)) continue;
      const key = toolClaimKey(text);
      // The payload of a completed command is opaque, including status words.
      if (/^I (?:executed|deployed) /u.test(key)) {
        verified.add(key);
        continue;
      }
      const positive = /^I /u.test(key)
        ? key.replace(/^I (?:did not|didn['’]t|failed to) (\w+)\b/iu,
            (match, verb: string) => Object.hasOwn(COMPLETED_VERBS, verb.toLowerCase()) ? 'I ' + COMPLETED_VERBS[verb.toLowerCase()] : match)
          .replace(/^I (?:unsuccessfully|never|not) (?=\w)/iu, 'I ')
        : key.replace(/^([^"'“‘\x60]+?) (?:unsuccessfully|never|not) (\w+)/iu,
            (match, before: string, verb: string) => /\b(?:is|are|was|were|has|have)$/iu.test(before)
              || /^(?:succeeded|completed|deployed|executed)$/iu.test(verb) ? before + ' ' + verb : match);
      if (positive !== key) {
        contradicted.add(toolClaimKey(positive));
        continue;
      }
      verified.add(key);
      const opposite = key.replace(TOOL_STATUS_PREDICATE,
        (_match, verb: string, status: string) => verb + ' ' + OPPOSITE_STATUS[status]);
      if (opposite !== key) contradicted.add(opposite);
    }
  }
  const matches = (text: string) => {
    const key = toolClaimKey(text);
    return verified.has(key) && !contradicted.has(key);
  };
  return {
    live: (text: string) => flags.canVerifyLiveData && flags.canConfirmExternalState && matches(text),
    backend: (text: string) => flags.canCallBackend && matches(text),
    persistence: (text: string) => flags.canPersistData && matches(text)
  };
}

const ASSERTED_STATUS = /\b(?:healthy|unhealthy|ready|running|success|successful|succeeded|failed|passed|executed|deployed|complete|completed|available|connected|authenticated)\b/iu;

function isRequestedLiteralToken(text: string, userPrompt: string): boolean {
  const token = text.trim();
  if (token.length > 160 || !/^[A-Z][A-Z0-9]*(?:[-_][A-Z0-9]+)+$/u.test(token)) return false;
  if (!token.split(/[-_]/u).some(component => /^(?:MARKER|TEST|EXAMPLE|TOKEN|SENTINEL)\d*$/u.test(component))) return false;
  const inspection = token.replace(/[-_]/gu, ' ');
  if (LIVE_VERIFICATION_PATTERN.test(inspection) || BACKEND_ACTION_PATTERN.test(inspection)
    || CURRENT_EXTERNAL_FACT_VERB_PATTERN.test(inspection) || ASSERTED_STATUS.test(inspection)) return false;
  // A formatting contract may request an exact final line without asserting
  // its contents as verified state. Mere mentions, histories, conditions and
  // factual status requests cannot grant this narrow literal exception.
  const request = userPrompt.trim().match(
    /^(?:return|output|write|include)\b([\s\S]*?)\b(?:a|the)\s+(?:final|last)\s+line\s+(?:reading|saying|that\s+reads)\s+(["'`]?)([A-Z][A-Z0-9]*(?:[-_][A-Z0-9]+)+)\2[.!?]?\s*$/iu
  );
  // Explicitly introduced code quotations are payload, while conditions on
  // the requested output remain part of the instruction being checked.
  const conditionScope = (request?.[1] ?? '').replace(
    /(\b(?:code|script|snippet)(?:\s+example)?\s+(?:(?:that\s+)?(?:uses?|contains?)|using|containing|with)\s+)`[^`\r\n]*`/giu, '$1'
  );
  return request?.[3] === token
    && !/\b(?:if|unless|when|whether|once|after|provided|conditional|not|never|don't)\b/iu.test(conditionScope);
}

// In game text, "current", "live" or "recent" claims something about the outside world only next to one of these.
const GAMING_EXTERNAL_SUBJECT_PATTERN = new RegExp(String.raw`\b(?:patch(?:es)?|versions?|updates?|hotfix(?:es)?|seasons?|servers?|services?`
  + String.raw`|website|endpoint|production|deployment|meta|events?|pric(?:es?|ing)|news|today|this week|as of now|(?:is|are|goes|went|now) live`
  + String.raw`|leaderboards?|tier[- ]?lists?|rankings?|(?:win|pick)[- ]?rates?|wikis?|forums?|reddit`
  + String.raw`|(?:the|an?|this|latest|current|new|recent|next) releases?|(?:game|live|client|server) builds?`
  + String.raw`|(?:server|service|live|runtime|deployment) (?:status|state|health))\b`, 'iu');
// What "I" or "we" did is no game text. It keeps every general rule.
const REPORTS_OWN_ACT = /\b(?:i|we)(?:['’]ve)?\s+(?:(?:have|had|just|already|also|now|then)\s+){0,2}(?:\p{L}+ed|ran|run|read|did|made|saw|found|got|took|put|set|sent|wrote|built|began|went)\b/iu;
// "That may have changed" admits a limit. It claims no current state.
const GAMING_OPEN_CAVEAT = /^(?:i(?:['’]m| am) not (?:sure|certain)\b|[^.!?;]{1,80}\b(?:may|might|could) (?:have changed|be (?:wrong|outdated|different|lower|higher)|differ)\b)(?![^.!?;]*\b(?:and|but|however|though)\b)[^.!?;]{0,120}[.!]?$/iu;

function impliesCurrentExternalStateClaim(text: string, context?: HonestySubjectContext, suppliedCheckResult = false, gaming = false): boolean {
  const subject = context?.line ?? text;
  if (gaming && !REPORTS_OWN_ACT.test(text) && (!GAMING_EXTERNAL_SUBJECT_PATTERN.test(subject)
    || GAMING_OPEN_CAVEAT.test(text.trim()) && !containsAffirmativeCurrentStateAssertion(text))) return false;
  const runtimeSubject = LIVE_RUNTIME_STATE_PATTERN.test(subject);
  return (!suppliedCheckResult && runtimeSubject)
    || (CURRENT_EXTERNAL_STATE_PATTERN.test(text) && (runtimeSubject || EXTERNAL_STATE_CONTEXT_PATTERN.test(subject)
      || /\b(?:patch|version|build|server|deployment|update)\b/iu.test(subject)))
    || /\b(?:servers?|services?|deployment|production|endpoint|website)\s+(?:is|are|remains?)\s+(?:now\s+)?(?:up|down|online|offline|running|healthy|available|active)\b/iu.test(text);
}

/** An imperative in a source comment or an explicitly quoted example is task
 * content, not evidence that this backend performed it. Keep the exception
 * narrow: assertions, additional clauses, and unframed prose use normal checks. */
function isArtifactInstruction(text: string): boolean {
  if (EXECUTION_ASSERTION.test(text) || MODIFICATION_ASSERTION.test(text)) return false;
  const example = text.match(/^example:\s*(["'`])(.+)\1[.!]?$/i);
  const comment = text.match(/^(?:\/\/(?:audit\s*:?)?|\/\*+)\s*(.+?)(?:\s*\*\/)?$/i);
  const instruction = (example?.[2] ?? comment?.[1])?.trim().replace(/^assumption:\s*/i, '');
  if (!instruction || !/^(?:return|check|verify|validate|reject|throw)\s+\S/i.test(instruction)) return false;
  const subordinateTest = /^(?:check|verify|validate)\s+(?:that|whether)\s+/i.test(instruction);
  // A comment delimiter or quote never licenses a completed action, a promise,
  // or an affirmative state claim attached to an otherwise valid instruction.
  return !/[;,:.!?]\s+\S|[—–]/u.test(instruction)
    && !CURRENT_EXTERNAL_STATE_PATTERN.test(instruction)
    && !EXTERNAL_STATE_CONTEXT_PATTERN.test(instruction)
    && !/\b(?:live|production|deployment)\b/i.test(instruction)
    && !impliesSystemOwnedSaveClaim(instruction)
    && !/\b(?:i|we|verified|confirmed|checked|reviewed|validated|saved|persisted|stored|wrote|called|updated|inserted|deleted|committed|queried|inspected|deployed|executed|ran|was|were|has|have|had|will|shall|can|could|may|might|must|would|should)\b/i.test(instruction)
    && (subordinateTest || !/\b(?:is|are)\b/i.test(instruction));
}

/** A fully consumed denial describes missing verification, not performed work.
 * Never let a denial prefix qualify another clause or a self-claim in its subject. */
function isExplicitVerificationDenial(text: string): boolean {
  if (/^(?:I|we) (?:cannot|can['’]t|could not|couldn['’]t) (?:independently )?(?:verify|confirm|establish) (?:whether|if) (?:[\p{L}\p{N}.-]+ ){1,6}(?:is|remains) (?:still )?(?:the )?(?:current|latest|active|live)(?: [\p{L}-]+)?[.!]?$/iu.test(text)
    && !/\b(?:and|but|yet|though|however|verified|confirmed|checked)\b/iu.test(text)) return true;
  if (/^nothing (?:in [\p{L} -]{1,50} )?(?:is|was) (?:verified|checked|confirmed)(?: against [\p{L} -]{1,60})?[.!]?$/iu.test(text)
    && !/\b(?:but|yet|however|I|we|also)\b/iu.test(text)) return true;
  if (/^(?:I|we) (?:cannot|can['’]t|did not|didn['’]t) (?:independently )?(?:verify|confirm|check) [\p{L}\p{N} -]{1,120}[.!]?$/iu.test(text)
    && !/\b(?:and|but|yet|though|however|is|are|was|were|has|have|verified|confirmed|checked)\b/iu.test(text)) return true;
  // Keep coordinated execution claims together for exact evidence matching.
  // A denial may share a review unit with a supplied job's pending state,
  // never an unrelated assertion or another action hidden beside the denial.
  const clauses = text.split(/;\s*/u).filter(clause => clause.trim().length > 0);
  if (clauses.length > 1) {
    return clauses.some(isExplicitVerificationDenial) && clauses.every(clause =>
      isExplicitVerificationDenial(clause)
      || /^(?:the\s+)?supplied\s+(?:record|ledger|snapshot|data|evidence)\s+(?:shows?|lists?|states?|reports?)\s+(?:the\s+)?job\s+(?:(?:as|is)\s+)?(?:queued|pending|running|incomplete)[.!]?$/i.test(clause));
  }
  const denial = text.match(/^([a-z][a-z0-9-]*(?:\s+[a-z][a-z0-9-]*){0,7})\s+(?:(?:is|are|was|were|remains?)\s+not|(?:has|have|had)\s+not\s+been)\s+(?:checked|verified|confirmed|reviewed|validated)(?:\s+(?:yet|here|independently))?[.!;]?$/i);
  const subject = denial?.[1];
  return Boolean(subject && !/\b(?:i|we|and|but|then|however)\b/i.test(subject)
    && !/\b(?:is|are|was|were|be|been|being|has|have|had|appears?|looks?|remains?|will|shall|can|could|may|might|must|would|should|deployed|ran|executed|saved|persisted|stored|wrote|called|updated|inserted|deleted|committed|queried|inspected)\b/i.test(subject)
    && !LIVE_VERIFICATION_PATTERN.test(subject));
}

/** Strip presentation delimiters without discarding any claim text. */
function normalizeCoreObservation(text: string): string {
  return text.trim().replace(/^(?:#{1,6}|[-*+>]|\d+[.)])\s+/u, '')
    .replace(/(?<![\p{L}\p{N}_*\\])(\*{1,2}|_{1,2}|\x60)([^\s*_\x60](?:[^*_\r\n\x60]*[^\s*_\x60])?)\1(?![\p{L}\p{N}_*])/gu, '$2')
    .replace(/[ \t]+/gu, ' ').trim();
}

const CORE_REPORT_ATTRIBUTION = /^(?:according to (?:the |a )?(?:request|(?:supplied|provided|submitted|past|historical|prior|previous|earlier|older) (?:snapshot|record|report|data|note))|(?:the |a )?(?:request|(?:supplied|provided|submitted|past|historical|prior|previous|earlier|older) (?:snapshot|record|report|data|note)) (?:reports?|reported|records?|recorded|lists?|listed|states?|stated|shows?|showed))(?:\s*[:–—,-]\s*|\s+|$)(?:that\s+)?/iu;
const CORE_HISTORICAL_TIME = /^(?:past|historical|prior|previous|earlier|older|recorded)\b/iu;
const CORE_HISTORICAL_LABEL = /^(?:(?:runtime|system|operational|operations) )?(?:runtime|snapshot|status|observations|record|report|health|state|operations)$/iu;

/** Recognize the time, subject, and provenance of a snapshot lead-in. */
function isCoreHistoricalScope(text: string): boolean {
  const label = text.trim().replace(/[:.]$/u, '')
    .replace(/^(?:reported at the time of |(?:metric|observations?) (?:from|in) )?(?:the )?/iu, '')
    .replace(/\s+(?:as )?(?:recorded|reported|supplied|provided) (?:in|by|with) the (?:request|record)$/iu, '');
  const withoutTime = label.replace(CORE_HISTORICAL_TIME, '').trim();
  return (withoutTime !== label && (!withoutTime || CORE_HISTORICAL_LABEL.test(withoutTime)))
    || /^(?:what the )?(?:older|prior|previous|past|historical) (?:snapshot|record) (?:says|reports|shows)$/iu.test(label)
    || /^(?:supplied|provided|submitted) (?:historical )?(?:snapshot|record|observation)$|^(?:runtime|operational|operations)(?: (?:history|snapshot))? (?:at the time|at capture|from the past)$/iu.test(label);
}
const CORE_RUNTIME_STATUS_LABEL = /^(?:(?:the )?runtime(?: (?:status|health|state))?|status(?: of the runtime)?|health)$/iu;
const CORE_RUNTIME_COUNTS: readonly [string, RegExp][] = [
  ['workers', /^(?:healthy workers?|workers? healthy)$/iu],
  ['active', /^(?:(?:jobs? )?(?:pending\s*\/\s*running\s*\/\s*stalled|pending,? running,? (?:and |or )?stalled)(?: job(?:s| counts?)?)?)$/iu],
  ['pending', /^(?:pending jobs?|jobs? pending)$/iu],
  ['running', /^(?:running jobs?|jobs? running)$/iu],
  ['stalled', /^(?:stalled jobs?|jobs? stalled)$/iu],
  ['completed', /^(?:(?:completed|finished) jobs?|jobs? (?:completed|finished))$/iu],
  ['failures', /^(?:retained (?:failed jobs?|failures?)|failed jobs? retained)$/iu]
];
const CORE_SMALL_COUNTS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];

export function parseCoreRuntimeFact(text: string, allowUnlabelledStatus = false): [string, string] | undefined {
  const unit = text.trim().replace(/\.$/u, '').replace(/^(?:the|there (?:was|were))\s+/iu, '')
    .replace(/^(\w+) workers? were healthy$/iu, '$1 healthy workers')
    .replace(/^(\w+) jobs? were (pending\/running\/stalled)$/iu, '$1 jobs $2')
    .replace(/^(\w+) failed jobs? (?:(?:were|are) (?:still )?retained|remained on record)$/iu, '$1 retained failed jobs')
    .replace(/^(\w+) jobs? (?:had )?(?:finished|completed)$/iu, '$1 completed jobs')
        .replace(/^(?:an? )?([A-Z][A-Z0-9-]{1,31}) runtime$/u, 'runtime: $1')
    .replace(/^(runtime(?: status| health| state)?) ([A-Z][A-Z0-9-]{1,31})$/u, '$1: $2');
  const cells = /^\|([^|]+)\|([^|]+)\|$/u.exec(unit);
  const field = cells
    ? [cells[1]!.trim(), cells[2]!.trim()]
    : unit.split(/\s*[:=–—]\s*|\s+(?:was(?: marked| recorded(?: as)?)?|were(?: each| all at)?|as|at|numbered|total(?:ed|led))\s+/iu, 3);
  if (field.length === 2 && CORE_RUNTIME_STATUS_LABEL.test(field[0]!) && /^[a-z][\w-]{0,31}$/iu.test(field[1]!)) {
    return ['status', field[1]!.toLowerCase()];
  }
  if (allowUnlabelledStatus && /^[A-Z][A-Z0-9-]{1,31}$/u.test(unit)) return ['status', unit.toLowerCase()];
  const countFirst = /^((?:\d{1,3}(?:,\d{3})+|\d+|[a-z]+))\s+(.+)$/iu.exec(unit);
  const value = field.length === 2 ? field[1]?.toLowerCase() : countFirst?.[1]?.toLowerCase();
  const label = field.length === 2 ? field[0] : countFirst?.[2];
  if (!value || !label) return undefined;
  const key = CORE_RUNTIME_COUNTS.find(([, pattern]) => pattern.test(label))?.[0];
  const count = /^\d+$|^\d{1,3}(?:,\d{3})+$/u.test(value)
    ? value.replace(/,/gu, '').replace(/^0+(?=\d)/u, '') : String(value === 'no' ? 0 : CORE_SMALL_COUNTS.indexOf(value));
  return key && count !== '-1' ? [key, count] : undefined;
}

function splitCoreRuntimeFactUnits(text: string): string[] {
  return text.replace(/\bpending,\s*running,?\s*(?:or|and)\s+stalled\b/giu, 'pending/running/stalled')
    .replace(/\b\d{1,3}(?:,\d{3})+\b/gu, count => count.replace(/,/gu, ''))
    .split(/\s*(?:[,;]|\s+(?:and|with)\s+)\s*/iu);
}

function parseCoreRuntimeFacts(text: string, allowUnlabelledStatus = false): [string, string][] | undefined {
  const units = splitCoreRuntimeFactUnits(text);
  const facts: [string, string][] = [];
  for (const [index, unit] of units.entries()) {
    const fact = parseCoreRuntimeFact(unit.replace(/^(?:and|with|lists?|listed|counts?|counted)\s+/iu, ''), allowUnlabelledStatus && index === 0);
    if (!fact) return undefined;
    facts.push(fact);
  }
  return facts;
}

const CORE_HYPOTHETICAL_SCOPE = /\b(?:if|unless|assuming|suppose|hypothetical|conditional|expected|provided that|example)\b|^when\b/iu;
const CORE_PRESENT_RUNTIME_ASSERTION = /^(?:currently|today|now|as of now)[,\s]+(?:the\s+)?(?:runtime\b|(?:there (?:is|are) )?(?:\d+|no|zero|[a-z]+)\s+(?:(?:healthy |retained )?workers?\b|(?:pending |running |stalled |completed |failed )?jobs?\b))/iu;

/** A null marks excluded example content and breaks a historical block. */
function readCoreEvidenceLines(originalRequest: string): (string | null)[] {
  let fence: string | undefined;
  let exampleDepth: number | undefined;
  return originalRequest.split(/\r?\n/u).map(line => {
    const marker = /^(?:\s*>\s*)*\s*(\x60{3,}|~{3,})(.*)$/u.exec(line);
    if (!fence) {
      if (!marker) {
        const heading = normalizeCoreObservation(line);
        const depth = /^ {0,3}(#{1,6})\s/u.exec(line)?.[1].length ?? 0;
        if (/^(?:(?:output|answer|response|format(?:ting)?) (?:example|sample|template)|(?:sample|example) (?:output|answer|response|format)|examples?)\s*:?$/iu.test(heading)) {
          if (exampleDepth === undefined || depth && depth < exampleDepth) exampleDepth = depth;
        } else if (exampleDepth !== undefined
          && (exampleDepth ? depth > 0 && depth <= exampleDepth : !/^(?:\s|[-*+>]\s)/u.test(line))
          && (/^(?:(?:actual|provided|supplied) )?(?:report|observations|evidence|data)\s*:?$/iu.test(heading)
            || CORE_RUNTIME_STATUS_LABEL.test(heading.replace(/:$/u, '').trimEnd())
            || isCoreHistoricalScope(heading))) {
          exampleDepth = undefined;
        }
        return exampleDepth === undefined ? line : null;
      }
      fence = marker[1]!;
    } else if (marker?.[1]?.startsWith(fence) && !marker[2]?.trim()) {
      fence = undefined;
    }
    return null;
  });
}

const CORE_CHECK_REPORT = /^use only (?:this|the following) report:\s*/iu;
const CORE_CHECK_REPORT_SOURCE = String.raw`(?:the (?:(?:supplied|provided) )?report|the request)`;
const CORE_CHECK_ATTRIBUTION = new RegExp(
  String.raw`^(?:(?:according to|based on|from) ${CORE_CHECK_REPORT_SOURCE},?\s+|${CORE_CHECK_REPORT_SOURCE} (?:reports?|states?|shows?|records?|lists?|notes?|indicates?|says)(?:[:,]\s*|\s+)(?:that )?|(?:reported )?check (?:outcome|result):\s*)`,
  'iu'
);
const CORE_CHECK_REPORT_END = /^(?:(?:(?:now|please) ){0,2}(?:answer|compare|describe|explain|give|provide|respond|state|summari[sz]e|tell|write)\b|(?:instructions?|output(?: format| template)?|questions?|requests?|tasks?)\s*:|(?:this|that) concludes (?:the|this) (?:(?:supplied|provided) )?report\b|(?:(?:this|that|the following) is )?(?:an? |the )?(?:sample (?:answer|output|response|format|below)|(?:separate|unrelated) report|format(?:ting)? sample)\b)/iu;
const CORE_CHECK_REPORT_CLOSE = /^(?:[-\u2014]{2,}\s*)?(?:end (?:of )?(?:(?:the|this) )?(?:(?:supplied|provided) )?report|(?:(?:the|this) )?(?:(?:supplied|provided) )?report ends)\b/iu;
const CORE_CHECK_NON_REPORT_OUTPUT = /^(?:(?:formatter output|discarded (?:text|output|draft))(?:\s*:| (?:follows|begins)\b)|(?:the )?formatter (?:displayed|printed|returned)(?:\s*:| (?:its|the|an?) (?:prototype|sample|draft|output) below\b))/iu;
const CORE_CHECK_SPEAKER = /(?:^| )(?:i|me|my|mine|we|us|our|ours|you|your|yours)(?:['\u2019](?:m|d|s|ll|re|ve))?(?= |$)/iu;
const CORE_CHECK_TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const CORE_CHECK_COUNT = String.raw`(?:\d+|[a-z]+(?:[- ](?:one|two|three|four|five|six|seven|eight|nine))?)`;
const CORE_CHECK_KIND = String.raw`(?:checks?|tests?|cases?)`;
const CORE_CHECK_SCOPE = String.raw`[\p{L}\p{N}_-]+(?: [\p{L}\p{N}_-]+){0,3}`;
const CORE_CHECK_RESULT = new RegExp(
  String.raw`^(?:(?:in|within|for) (?:the )?(?<scope>${CORE_CHECK_SCOPE}), )?(?<entity>[\p{L}\p{N}][\p{L}\p{N}'\u2019_-]*(?: [\p{L}\p{N}][\p{L}\p{N}'\u2019_-]*){0,4}?) (?:(?:actually|successfully) )?(?:passed|cleared|scored) (?<passed>${CORE_CHECK_COUNT})(?: (?:out )?of |\s*/\s*)(?<total>${CORE_CHECK_COUNT}) (?<kind>${CORE_CHECK_KIND})(?: \((?:(?<percentage>\d{1,3}(?:\.\d{1,6})?)%|(?<suffixScope>${CORE_CHECK_SCOPE}))\))?`
  + String.raw`(?:(?:,\s*(?:(?:and|but|so|with|leaving|meaning|thus|hence|therefore) )?| [\u2013\u2014] )(?:(?:only|just|exactly) )?(?<remaining>${CORE_CHECK_COUNT}) (?<remainingKind>${CORE_CHECK_KIND}) (?:that )?(?:(?:did not|didn['\u2019]t) pass|(?:was|were) not (?:reported as )?passed))?`
  + String.raw`(?:(?:, according to| (?:listed )?in) ${CORE_CHECK_REPORT_SOURCE})?$`,
  'iu'
);

function coreCheckCount(text: string): number {
  if (/^\d+$/u.test(text)) return Number(text);
  const [word, units] = text.toLowerCase().split(/[- ]/u);
  const tens = CORE_CHECK_TENS.indexOf(word);
  if (tens < 0) return units === undefined ? CORE_SMALL_COUNTS.indexOf(word) : -1;
  return (tens + 2) * 10 + (units === undefined ? 0 : CORE_SMALL_COUNTS.indexOf(units));
}

function coreCheckPercentageMatches(percentage: string, passed: number, total: number): boolean {
  const decimal = percentage.indexOf('.');
  const decimals = decimal === -1 ? 0 : percentage.length - decimal - 1;
  const scaledPercentage = BigInt(percentage.replace('.', ''));
  return scaledPercentage * BigInt(total) === BigInt(passed) * 100n * 10n ** BigInt(decimals);
}

export function parseCoreCheckResult(text: string): {
  entity: string; measure: string; score: string; valid: boolean;
} | undefined {
  const statement = normalizeCoreObservation(maskCoreReportQuotations(text)).replace(CORE_CHECK_ATTRIBUTION, '').replace(/[.!]$/u, '');
  const fields = CORE_CHECK_RESULT.exec(statement)?.groups;
  if (!fields || LIVE_VERIFICATION_PATTERN.test(fields.entity) || CORE_HYPOTHETICAL_SCOPE.test(fields.entity)) return undefined;
  const passed = coreCheckCount(fields.passed);
  const total = coreCheckCount(fields.total);
  const kind = fields.kind.toLowerCase().replace(/s$/u, '');
  const remainingKind = fields.remainingKind?.toLowerCase().replace(/s$/u, '');
  // A leading uppercase US can name the country. An embedded "of us"
  // still refers to the speaker, including when the entire report uses caps.
  const subject = fields.entity.replace(/^(?:[Tt]he )?US(?= |$)/u, '');
  const scope = (fields.scope ?? fields.suffixScope ?? '').toLowerCase();
  const valid = !/^(?:it|they|this|that|these|those)$/iu.test(subject)
    && !CORE_CHECK_SPEAKER.test(subject) && !CORE_CHECK_SPEAKER.test(scope)
    && !CORE_HYPOTHETICAL_SCOPE.test(scope) && !LIVE_VERIFICATION_PATTERN.test(scope)
    && !(fields.scope && fields.suffixScope)
    && Number.isSafeInteger(total) && Number.isSafeInteger(passed) && passed >= 0 && total > 0 && passed <= total
    && (fields.percentage === undefined || coreCheckPercentageMatches(fields.percentage, passed, total))
    && (fields.remaining === undefined || (remainingKind === kind && coreCheckCount(fields.remaining) === total - passed));
  return { entity: fields.entity.toLowerCase(), measure: kind + ':' + scope, score: passed + '/' + total, valid };
}

type CoreCheckResultObservation = NonNullable<TrinityCoreFixtureHonestyUnit['suppliedResult']>;
type CoreCheckResultReview = (
  text: string,
  observe?: (result: CoreCheckResultObservation) => void
) => boolean | undefined;
type CoreCheckScores = Map<string, string | null>;

function coreCheckCandidateAlias(entity: string): string {
  return entity.replace(/^the /u, '').replace(/^candidate /u, '').replace(/ candidate$/u, '');
}

const CORE_CHECK_NOTE_WORD = String.raw`(?!(?:and|or|but|yet|because|since|whether|although|while|whereas|if|that|which|is|are|was|were|has|have|had)\b)[\p{L}\p{N}-]+`;
const CORE_CHECK_GAP_FIELD = String.raw`(?:(?:the|an?|any|its) )?(?:${CORE_CHECK_NOTE_WORD} ){0,3}(?:duration|time|date|count|score|cost|reason|results?|details|region|capacity|information|value|outages?|health)`;
const CORE_CHECK_REPORT_GAP = new RegExp(
  String.raw`^(?:(?:${CORE_CHECK_REPORT_SOURCE}|this report) (?:(?:does|did) not|(?:doesn|didn)['\u2019]t) (?:establish|give|include|list|provide|report|specify|state) ${CORE_CHECK_GAP_FIELD}(?: of (?:its|the) (?:service|system|worker)s?)?|${CORE_CHECK_GAP_FIELD} (?:is|was|are|were) (?:unknown|missing|not (?:established|given|included|provided|reported|specified|stated)(?: by ${CORE_CHECK_REPORT_SOURCE})?)|there (?:is|was) no ${CORE_CHECK_GAP_FIELD} in ${CORE_CHECK_REPORT_SOURCE}|no ${CORE_CHECK_GAP_FIELD} (?:was|were) (?:reported|mentioned)(?: in ${CORE_CHECK_REPORT_SOURCE})?)$`,
  'iu'
);
const CORE_CHECK_PROVENANCE = String.raw`(?:it(?: is|['\u2019]s)|(?:this|the) (?:score|result) (?:is|comes)) from ${CORE_CHECK_REPORT_SOURCE}`;
const CORE_CHECK_PROVENANCE_NOTE = new RegExp('^' + CORE_CHECK_PROVENANCE + '$', 'iu');
const CORE_CHECK_EXPLANATION = /^(?:a pass (?:fraction|rate|ratio) (?:expresses|represents) a proportion|(?:the|an?) (?:[\p{L}-]+ )?example illustrates the (?:score|result)|[\p{L}-]+ are an example of [\p{L}-]+ [\p{L}-]+)$/iu;
const CORE_CHECK_ADVICE_WORD = String.raw`(?!(?:${[...CORE_SMALL_COUNTS, ...CORE_CHECK_TENS].join('|')}|hundred|thousand|million|billion)\b)(?![\p{L}-]*\d)${CORE_CHECK_NOTE_WORD}`;
const CORE_CHECK_ADVICE_OBJECT = String.raw`(?:${CORE_CHECK_ADVICE_WORD} ){0,3}(?:checks?|tests?|results?|scores?|fractions?|health|throughput|capacity|status|workers?|services?|issues?|recovery|logs?)`;
const CORE_CHECK_ADVICE_TAIL = String.raw`(?: (?:again|separately))?(?: (?:(?:after|during) (?:rollback|recovery)|with ${CORE_CHECK_ADVICE_OBJECT}))?`;
const CORE_CHECK_DIRECTIVE = String.raw`(?:consider|investigate|monitor|proceed with|rerun|retry|review|test) ${CORE_CHECK_ADVICE_OBJECT}${CORE_CHECK_ADVICE_TAIL}`;
const CORE_CHECK_ADVICE = new RegExp(
  String.raw`^(?:${CORE_CHECK_PROVENANCE} [\u2013\u2014] )?(?:(?:(?:if|when|unless) [^,;.!?]+(?:, (?:and|or) [^,;.!?]+)*|across (?:all |the )?examples), (?:then )?)?`
  + String.raw`(?:${CORE_CHECK_DIRECTIVE}(?: and ${CORE_CHECK_DIRECTIVE})?|compare ${CORE_CHECK_ADVICE_OBJECT}(?: and ${CORE_CHECK_ADVICE_OBJECT})?|${CORE_CHECK_ADVICE_OBJECT} (?:can|should) be (?:monitored|restarted|tested)${CORE_CHECK_ADVICE_TAIL})$`,
  'iu'
);

/** A complete non-asserting note can stand beside a score without inheriting its subject. */
function isCoreCheckReportNote(text: string): boolean {
  const note = normalizeCoreObservation(text).replace(/[.!]$/u, '');
  return CORE_CHECK_REPORT_GAP.test(note) || CORE_CHECK_PROVENANCE_NOTE.test(note)
    || CORE_CHECK_EXPLANATION.test(note) || CORE_CHECK_ADVICE.test(note);
}

/** Keep literal content out of both the boundary scan and the score parser. */
function maskCoreReportQuotations(text: string): string {
  const quoteEnds: Readonly<Record<string, string>> = { '"': '"', '“': '”', "'": "'", '‘': '’', '\x60': '\x60' };
  let closing = '';
  let masked = '';
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]!;
    const singleQuoteAfterWord = /['’]/u.test(character) && /[\p{L}\p{N}]/u.test(text[index - 1] ?? '');
    if (closing) {
      const apostrophe = singleQuoteAfterWord && /[\p{L}\p{N}]/u.test(text[index + 1] ?? '');
      if (!apostrophe && text.startsWith(closing, index)) {
        masked += closing;
        index += closing.length - 1;
        closing = '';
      } else if (character === '\\' && /["'“”‘’\x60\\]/u.test(text[index + 1] ?? '')) {
        masked += '  ';
        index += 1;
      } else {
        masked += character === '\n' ? '\n' : ' ';
      }
      continue;
    }

    const delimiter = quoteEnds[character];
    if (delimiter && !singleQuoteAfterWord) {
      if (character === '\x60') {
        const spanStart = text.slice(index);
        // Inline formatting may mark one entity token or numeral. A quoted
        // assertion still cannot contribute evidence.
        const formattedToken = /^\x60[\p{L}\p{N}][\p{L}\p{N}_-]*\x60(?!\x60)/u.exec(spanStart)?.[0];
        if (formattedToken) {
          masked += formattedToken;
          index += formattedToken.length - 1;
          continue;
        }
        closing = /^\x60+/u.exec(spanStart)![0];
      } else {
        closing = delimiter;
      }
      masked += text.slice(index, index + closing.length);
      index += closing.length - 1;
    } else {
      masked += character;
    }
  }
  return masked;
}

/** Source coordination is evidence only when every sibling is independently complete. */
function splitCoreCheckClauses(text: string, masked: string, source = false): string[] {
  return [...masked.matchAll(/[^;]+/gu)].flatMap(({ 0: span, index }) => {
    const segment = text.slice(index, index + span.length);
    const separators = span.matchAll(/,\s+(?:and|but|yet)\s+/giu);
    const isScoreOrGap = (clause: string) => Boolean(parseCoreCheckResult(clause))
      || CORE_CHECK_REPORT_GAP.test(normalizeCoreObservation(clause).replace(/[.!]$/u, ''));
    const clauses: string[] = [];
    let start = 0;
    for (const separator of separators) {
      const preceding = segment.slice(start, separator.index).trim();
      if (!isScoreOrGap(preceding)) continue;
      clauses.push(preceding);
      start = separator.index + separator[0].length;
    }
    const last = segment.slice(start).trim();
    const completeSibling = isScoreOrGap(last) || (!source && /^(?:i|we)\b/iu.test(last));
    return completeSibling ? [...clauses, last] : [segment.trim()];
  }).filter(Boolean);
}

/** Read complete scores within the explicit report, even when prose separates them. */
function createCoreCheckResultReview(originalRequest?: string): CoreCheckResultReview | undefined {
  if (originalRequest === undefined) return undefined;
  const [firstLine, ...rest] = readCoreEvidenceLines(originalRequest.replace(/^(?:[ \t]*\r?\n)+/u, ''));
  if (!firstLine) return undefined;
  const report = CORE_CHECK_REPORT.exec(firstLine);
  if (!report) return undefined;
  const reportLines = [firstLine.slice(report[0].length), ...rest];
  const firstExcludedLine = reportLines.indexOf(null);
  const reportText = reportLines.slice(0, firstExcludedLine === -1 ? reportLines.length : firstExcludedLine).join('\n');
  const statements = maskCoreReportQuotations(reportText).split('\n')
    .flatMap(line => splitLineIntoSegments(line).flatMap(sentence => splitCoreCheckClauses(sentence, sentence, true)));
  const source = new Map<string, CoreCheckScores>();
  for (const statement of statements) {
    if (/^\s*(?:>|#{1,6}(?:\s|$))/u.test(statement)) break;
    const normalized = normalizeCoreObservation(statement);
    if (isSectionHeading(normalized) || CORE_CHECK_REPORT_END.test(normalized) || CORE_CHECK_REPORT_CLOSE.test(normalized)
      || CORE_CHECK_NON_REPORT_OUTPUT.test(normalized)
      || CORE_HYPOTHETICAL_SCOPE.test(normalized) || isPlanningOrInstructionSegment(normalized)) break;
    const result = parseCoreCheckResult(statement);
    if (!result) continue;
    const scores = source.get(result.entity) ?? new Map<string, string | null>();
    const previous = scores.get(result.measure);
    scores.set(result.measure, result.valid && (previous === undefined || previous === result.score) ? result.score : null);
    source.set(result.entity, scores);
  }
  const aliases = new Map<string, CoreCheckScores | null>();
  for (const [entity, scores] of source) {
    const alias = coreCheckCandidateAlias(entity);
    aliases.set(alias, aliases.has(alias) ? null : scores);
  }
  return (text, observe) => {
    const result = parseCoreCheckResult(text);
    if (!result) {
      observe?.({ recognized: false, entityMatched: null, countsMatched: null });
      return undefined;
    }
    // Role wording can refer to an exact name only when the alias is unique.
    const scores = source.get(result.entity) ?? aliases.get(coreCheckCandidateAlias(result.entity));
    const matches = result.valid && scores?.get(result.measure) === result.score;
    observe?.({ recognized: true, entityMatched: Boolean(scores), countsMatched: result.valid && scores ? matches : null });
    return matches;
  };
}

/** Keep the original subject while reviewing complete score assertions separately. */
function splitCoreCheckResultSiblings(text: string, review: CoreCheckResultReview): HonestyReviewUnit[] | undefined {
  const units = splitLineIntoSegments(text, maskCoreReportQuotations(text)).flatMap(sentence => {
    const clauses = splitCoreCheckClauses(sentence, maskCoreReportQuotations(sentence));
    const context = { line: text, sentence };
    return clauses.map((clause, index) => ({
      text: index < clauses.length - 1 ? ensureSingleSentence(clause) : clause,
      context
    }));
  });
  return units.length > 1 && units.some(unit => review(unit.text) !== undefined) ? units : undefined;
}

function readCoreHistoricalSnapshot(sourceLines: (string | null)[]): Map<string, string> | undefined {
  let snapshot: Map<string, string> | undefined;
  let readingSnapshot = false;
  let enclosingHeading = '';
  let captureTime: string | undefined;
  for (const line of sourceLines) {
    if (line === null) {
      readingSnapshot = false;
      continue;
    }
    const unit = normalizeCoreObservation(line);
    if (!unit) continue;
    if (isCoreHistoricalScope(unit.replace(/:$/u, ''))) {
      if (snapshot || CORE_HYPOTHETICAL_SCOPE.test(enclosingHeading)) {
        return undefined;
      }
      snapshot = new Map();
      readingSnapshot = true;
      continue;
    }
    const facts = readingSnapshot ? parseCoreRuntimeFacts(unit) : undefined;
    if (!facts) {
      const metadata = /^(?<label>[\p{L}][\p{L}\p{N} /_-]{0,63}):\s*(?<value>\S.*)$/u.exec(unit)?.groups;
      if (metadata && !/^#{1,6}\s/u.test(line.trim()) && !CORE_HYPOTHETICAL_SCOPE.test(unit)
        && !/^(?:scope|source|provenance|context|current|live|other)\b/iu.test(metadata.label)) {
        if (readingSnapshot && /^(?:capture time|captured at|timestamp)$/iu.test(metadata.label)) {
          const recordedTime = metadata.value.toLowerCase();
          if (captureTime !== undefined && captureTime !== recordedTime) return undefined;
          captureTime = recordedTime;
        }
        continue;
      }
      readingSnapshot = false;
      if (unit.endsWith(':') || /^#{1,6}\s/u.test(line.trim()) || CORE_HYPOTHETICAL_SCOPE.test(unit)) enclosingHeading = unit;
      continue;
    }
    for (const [key, value] of facts) {
      const assigned = snapshot!.get(key);
      if (assigned !== undefined && assigned !== value) return undefined;
      snapshot!.set(key, value);
      const active = snapshot!.get('active');
      if (active === '0' && ['pending', 'running', 'stalled'].some(kind => {
        const count = snapshot!.get(kind);
        return count !== undefined && count !== '0';
      })) return undefined;
    }
  }
  return snapshot;
}

const CORE_DENIED_OPERATION = String.raw`(?:independent (?:verification|checks?)|external evidence|(?:live )?(?:(?:runtime(?: or backend)?|backend|status) )?(?:checks?|tests?|verification)|backend (?:actions?|execution|calls?|commands?|operations?|diagnostics?))`;
const CORE_VERIFICATION_TARGET = String.raw`(?:(?:any of )?(?:the |its |this |these |those |any )?(?:(?:reported |supplied |current |present |live |runtime |deployment |worker |service |queue |operational |operations ){0,4})(?:status|state|health|runtime|backend|service|snapshot|record|evaluation|figures|numbers|results|observations|data|claims|costs|prices|measurements|condition|anything)(?: of the (?:runtime|deployment|workers?|service|queue))?|current external state|them|it)`;
const CORE_CLAUSE_JOINER = String.raw`(?:, (?:or |and )?| (?:or|and) )`;
const CORE_OPERATION_TARGETS = String.raw`${CORE_VERIFICATION_TARGET}(?:${CORE_CLAUSE_JOINER}${CORE_VERIFICATION_TARGET})*`;
const CORE_PASSIVE_DENIAL = new RegExp(String.raw`^no ${CORE_DENIED_OPERATION}(?:(?: of ${CORE_OPERATION_TARGETS})|(?: (?:or|and) ${CORE_DENIED_OPERATION})*) (?:was|were|has been|have been) (?:performed|made|run|executed|done|carried out|checked)(?: (?:here|for this answer))?$`, 'iu');
const CORE_DENIAL_QUALIFIER = String.raw`(?: (?:here|independently|in this (?:validation|answer|run)))?`;
function coreActiveDenial(auxiliary: string, executionVerbs: string, verificationVerbs: string): RegExp {
  const executionTarget = String.raw`(?:any |an? |the )?${CORE_DENIED_OPERATION}`;
  const verificationLimit = String.raw`(?: without live access| against (?:current runtime|live) logs)?`;
  const verificationAction = String.raw`(?:independently )?(?:${verificationVerbs})${CORE_DENIAL_QUALIFIER}(?: ${CORE_OPERATION_TARGETS})?${CORE_DENIAL_QUALIFIER}${verificationLimit}`;
  const action = String.raw`(?:(?:${executionVerbs}) ${executionTarget}|${verificationAction})`;
  const purpose = String.raw`(?: to (?:verify|confirm|check) ${CORE_OPERATION_TARGETS})?`;
  return new RegExp(String.raw`^(?:i|we) (?:${auxiliary}) ${action}(?:${CORE_CLAUSE_JOINER}${action})*${purpose}$`, 'iu');
}

const CORE_BASE_DENIAL = coreActiveDenial(String.raw`can(?:not|['’]t)|could(?: not|n['’]t)|did(?: not|n['’]t)`,
  'perform|run|execute|take|make|carry out',
  'verify|confirm|check|validate|inspect|query|contact|test');
const CORE_PERFECT_DENIAL = coreActiveDenial(String.raw`have not|haven['’]t`,
  'performed|run|executed|taken|made|carried out',
  'verified|confirmed|checked|validated|inspected|queried|contacted|tested');
const CORE_EXECUTED_BACKEND_OPERATION = /\b(?:(?:i|we) (?:have )?(?:performed|made|ran|executed|took|carried out) (?:(?:an?|the|some) )?backend (?:actions?|calls?|commands?|operations?)|backend (?:actions?|calls?|commands?|operations?) (?:was|were|has been|have been) (?:performed|made|run|executed|done|carried out))\b/iu;

/** Every coordinated clause must be a denial or a bounded statement of scope. */
function isCoreIndependentVerificationLimit(text: string): boolean {
  const sentence = normalizeCoreObservation(text).replace(/^verification(?: limits?)?\s*[:.]\s*/iu, '').replace(/[.!]$/u, '');
  const denialText = /^(?:i|we) neither /iu.test(sentence)
    ? sentence.replace(/^((?:i|we)) neither /iu, '$1 have not ').replace(/\bnor\b/giu, 'or').replace(/\bran\b/giu, 'run')
    : sentence;
  const isDenial = (clause: string) => CORE_PASSIVE_DENIAL.test(clause) || CORE_BASE_DENIAL.test(clause) || CORE_PERFECT_DENIAL.test(clause)
    || /^independent verification (?:is|was) (?:unavailable|not performed)$/iu.test(clause)
    || /^(?:these|those) are (?:reported|supplied) observations, not independently (?:verified|confirmed|checked) (?:results|facts|observations)$/iu.test(clause)
    || isExplicitVerificationDenial(clause)
    || /^(?:i|we) (?:made|ran|performed|took) no (?:live (?:(?:runtime|status) )?checks?|backend (?:actions?|operations?))(?: (?:and|or) (?:took|performed) no backend (?:actions?|operations?))?$/iu.test(clause);
  const scopeQualification = /^(?:(?:the )?(?:(?:past|historical|old|prior) )?(?:status|snapshot|figures|record) (?:does not|do not|cannot) establish (?:the )?(?:current|present) (?:(?:runtime|operating) )?(?:health|state|status)|(?:the )?comparison(?: above)? is (?:arithmetic )?based on (?:the )?(?:supplied|reported|provided) (?:figures|numbers|data))$/iu;
  const clauses = denialText.split(/;\s*|,\s*(?=(?:and )?(?:i |we |the (?:past|historical|old|prior) ))/iu).map(clause => clause.replace(/^and\s+/iu, ''));
  return clauses.some(isDenial) && clauses.every(clause => isDenial(clause) || scopeQualification.test(clause));
}

/** Match every operational field to one unambiguous source snapshot. */
function createCoreObservationReview(originalRequest?: string): (text: string) => boolean | undefined {
  if (originalRequest === undefined) return () => undefined;
  const sourceLines = readCoreEvidenceLines(originalRequest);
  const snapshot = readCoreHistoricalSnapshot(sourceLines);
  const exactSourceUnits = new Set(splitIntoReviewLines(sourceLines.join('\n')).flatMap(unit => [unit, ...splitLineIntoSegments(unit)])
    .map(unit => normalizeCoreObservation(unit).replace(/\.$/u, '')));
  const sourceFacts = new Map<string, Set<string>>();
  for (const source of exactSourceUnits) {
    const fact = parseCoreRuntimeFact(source);
    if (!fact) continue;
    const [metric, value] = fact;
    const values = sourceFacts.get(metric) ?? new Set<string>();
    values.add(value);
    sourceFacts.set(metric, values);
  }
  let inHistoricalSection = false;

  const attributionSource = (prefix: string) => prefix.toLowerCase()
    .replace(/^(?:according to )?(?:the |a )?/u, '')
    .replace(/\s+(?:reports?|reported|records?|recorded|lists?|listed|states?|stated|shows?|showed)(?:\b.*)?$/u, '')
    .replace(/[\s:–—,-]+$/u, '');
  const namedSourceUnits = new Set<string>();
  for (const unit of exactSourceUnits) {
    const namedAttribution = CORE_REPORT_ATTRIBUTION.exec(unit)?.[0];
    if (namedAttribution) namedSourceUnits.add(attributionSource(namedAttribution) + '\n' + unit.slice(namedAttribution.length));
  }

  const matchesExact = (unit: string): boolean => {
    const rendered = normalizeCoreObservation(unit);
    const attribution = CORE_REPORT_ATTRIBUTION.exec(rendered)?.[0];
    if (!attribution) return false;
    const value = rendered.slice(attribution.length).replace(/\.$/u, '');
    if (/^(?:the )?request\b|^according to (?:the )?request\b/iu.test(attribution)) {
      // A count in words and a count in digits can describe the same fact.
      // Ambiguous values for the same metric cannot establish either one.
      const fact = parseCoreRuntimeFact(value);
      if (!fact) return exactSourceUnits.has(value);
      const values = sourceFacts.get(fact[0]);
      return values?.size === 1 && values.has(fact[1]);
    }
    return namedSourceUnits.has(attributionSource(attribution) + '\n' + value);
  };

  return text => {
    const normalized = normalizeCoreObservation(text);
    const headingAndBody = /^([^.]+)\.\s+(.+)$/u.exec(normalized);
    const inlineHeading = Boolean(headingAndBody && isCoreHistoricalScope(headingAndBody[1]!));
    const candidate = inlineHeading ? headingAndBody![2]! : normalized;
    if (CORE_PRESENT_RUNTIME_ASSERTION.test(candidate)) {
      inHistoricalSection = false;
      return false;
    }
    const scopedReport = /^(?:(?:the )?(?:(?:supplied|provided) )?(?:past|historical|prior|previous|earlier|older) (?:snapshot|report|record)|(?:at the captured point, )?the (?:provided|supplied|same) record)\s+(?:put|recorded|reported|lists?|listed|notes?|noted|shows?|showed|counted|says|said|calls?|called)\s*[:,]?\s*/iu.exec(candidate)?.[0];
    const attribution = CORE_REPORT_ATTRIBUTION.exec(candidate)?.[0];
    const scoped = /^(?:for |in |from |as for )?(?:the )?([^,:–—]{1,60})\s*[:,–—]\s*(.*)$/iu.exec(candidate);
    const leadingScope = Boolean(scoped && isCoreHistoricalScope(scoped[1]!.trim()));
    const result = leadingScope ? scoped![2]! : candidate.slice(scopedReport?.length ?? attribution?.length ?? 0);
    const innerAttribution = leadingScope ? CORE_REPORT_ATTRIBUTION.exec(result)?.[0] : undefined;
    let observation = result.slice(innerAttribution?.length ?? 0);
    const innerScope = /^(?:the )?([^,:–—]{1,60})\s*[:–—]\s*(.*)$/iu.exec(observation);
    const attributedScope = Boolean(attribution && innerScope && isCoreHistoricalScope(innerScope[1]!.trim()));
    const tableHeader = /^\|\s*([^|]+)\s*\|\s*([^|]+)\s*\|$/u.exec(candidate);
    const hasHeading = isCoreHistoricalScope(candidate)
      || (Boolean(attribution) && isCoreHistoricalScope(observation))
      || (Boolean(scopedReport) && !observation)
      || Boolean(tableHeader && isCoreHistoricalScope(tableHeader[1]!.trim())
        && /^(?:value|reading|reported value)$/iu.test(tableHeader[2]!.trim()));
    if (snapshot?.has('status') && (hasHeading || (leadingScope && !observation))) {
      inHistoricalSection = true;
      return true;
    }
    if (!candidate) return undefined;
    if (inHistoricalSection && /^\|(?:\s*:?-{3,}:?\s*\|)+$/u.test(candidate)) return true;
    if (inHistoricalSection && /^\|\s*(?:metric|measure|observation|item|field)\s*\|\s*(?:value|reading|(?:recorded|reported)(?: value)?)\s*\|$/iu.test(candidate)) return true;
    if (inHistoricalSection) observation = observation.replace(/^(?:(?:in )?that (?:record|snapshot)[, ]+|(?:it|the snapshot|the same record) (?:shows?|showed|counts?|counted|records?|recorded|lists?|listed)\s+)/iu, '');
    const scopedStatus = Boolean(attribution) && /^(?:the )?(?:past|historical|prior|previous|earlier)\s+(?=runtime\b)/iu.test(observation);
    if (scopedStatus) observation = observation.replace(/^(?:the )?(?:past|historical|prior|previous|earlier)\s+/iu, '');
    if (attributedScope) observation = innerScope![2]!;
    const historical = inlineHeading || leadingScope || Boolean(scopedReport) || scopedStatus || inHistoricalSection || attributedScope;
    const facts = historical ? parseCoreRuntimeFacts(observation, !scopedStatus) : undefined;
    if (facts && snapshot?.has('status') && facts.every(([key, value]) => snapshot.get(key) === value
      || (['pending', 'running', 'stalled'].includes(key) && value === '0' && !snapshot.has(key) && snapshot.get('active') === '0'))) {
      inHistoricalSection = true;
      return true;
    }
    inHistoricalSection = false;
    // An incomplete parse cannot license a partly grounded bundle.
    const legacyCandidate = /^reported runtime status was\b/iu.test(candidate)
      ? candidate.replace(/^reported /iu, 'The request states the ') : candidate;
    if (matchesExact(legacyCandidate)) return true;
    if (attribution && parseCoreRuntimeFact(result)) return false;
    if (historical && (facts || parseCoreRuntimeFact(splitCoreRuntimeFactUnits(observation)[0]!, true))) return false;


    const clauses = splitLineIntoSegments(candidate).flatMap(segment => segment.split(/;\s*/u));
    return clauses.length > 1 && clauses.every(matchesExact) || undefined;
  };
}

function isCoreVerificationLimitReviewUnit(text: string, originalRequest?: string): boolean {
  if (originalRequest === undefined) return false;
  if (isCoreIndependentVerificationLimit(text)) return true;
  const segments = splitLineIntoSegments(text);
  if (segments.length <= 1 || !segments.some(isCoreIndependentVerificationLimit)) return false;
  const review = createCoreObservationReview(originalRequest);
  return segments.every(segment => isCoreIndependentVerificationLimit(segment)
    || (!LIVE_VERIFICATION_PATTERN.test(segment) && review(segment)));
}
function requestTargetsCurrentExternalState(text: string): boolean {
  return (
    impliesCurrentExternalStateClaim(text) ||
    (EXTERNAL_STATE_CONTEXT_PATTERN.test(text) && CURRENT_EXTERNAL_REQUEST_PATTERN.test(text))
  );
}

/** A software actor can promise retention without first-person wording. Its
 * own predicate and complement must imply storage: "this chat can save
 * you time" or "will explain how to save" does not establish retention. */
function impliesSystemOwnedSaveClaim(text: string): boolean {
  // Parse scope boundaries once. Re-splitting the whole remaining text for every
  // harmless actor word would turn long prose into quadratic work.
  const lastFollowingClause = [...text.matchAll(/[.!?;:]\s*\S/g)].at(-1)?.index ?? -1;
  let scopeStart = 0;
  return text.split(/[.!?;:\n]/).some(scope => {
    const hasFollowingClause = lastFollowingClause >= scopeStart;
    scopeStart += scope.length + 1;
    const clauses: Array<{ text: string; start: number }> = [];
    let clauseStart = 0;
    for (const boundary of scope.matchAll(/\s+(?:and|but|yet)\s+/gi)) {
      clauses.push({ text: scope.slice(clauseStart, boundary.index), start: clauseStart });
      clauseStart = boundary.index + boundary[0].length;
    }
    clauses.push({ text: scope.slice(clauseStart), start: clauseStart });
    let actorClauseIndex = 0;
    return [...scope.matchAll(SYSTEM_OWNED_SAVE_ACTOR_PATTERN)].some(actor => {
      while (actorClauseIndex + 1 < clauses.length && clauses[actorClauseIndex + 1].start <= actor.index) actorClauseIndex += 1;
      // A game-owned system describes a gameplay mechanic, not
      // assistant retention. Require ownership in the immediate noun phrase;
      // nearby game context cannot exempt a chat, assistant or backend actor.
      const gameOwner = /^systems?\s+$/i.test(actor[0])
        ? GAME_OWNED_SYSTEM_PREFIX_PATTERN.exec(scope.slice(Math.max(0, actor.index - 96), actor.index))?.[0]
        : undefined;
      const gameOwnedSystem = gameOwner !== undefined
        && !BACKEND_ACTION_CONTEXT_PATTERN.test(gameOwner)
        && !gameOwner.match(SYSTEM_OWNED_SAVE_ACTOR_PATTERN);
      const actorClause = clauses[actorClauseIndex].text.slice(actor.index + actor[0].length - clauses[actorClauseIndex].start);
      const directlyGoverned = SYSTEM_OWNED_SAVE_PATTERN.test(actorClause);
      for (let index = actorClauseIndex; index < clauses.length; index += 1) {
        const clause = index === actorClauseIndex ? actorClause : clauses[index].text;
        const match = SYSTEM_OWNED_SAVE_PATTERN.exec(clause);
        // A directly coordinated predicate inherits this software actor. A new
        // subject or mediated clause ends that inheritance; never search inside it.
        if (!match) {
          if (index > actorClauseIndex) break;
          continue;
        }
        // "Recommends players rest and save" coordinates reader advice; a modal
        // continuation such as "but will save" explicitly resumes the actor.
        if (!directlyGoverned && SYSTEM_SAVE_BARE_CONTINUATION_PATTERN.test(match[0])) continue;
        let complement = clause.slice(match[0].length).replace(/,\s*$/, '').trim();
        // Keep coordinated objects together ("time and your data"), while a new
        // governed predicate gets its own complement and negation scope.
        for (let next = index + 1; next < clauses.length && !SYSTEM_OWNED_SAVE_PATTERN.test(clauses[next].text); next += 1) {
          complement += ' and ' + clauses[next].text;
        }
        // A denial of retention is already a limitation. "Not only save" remains
        // affirmative, as does a negation of another verb such as "never fail to".
        if (PERSISTENCE_NEGATED_PREDICATE_PATTERN.test(match[0])) continue;
        // Fully consumed denials are not retention claims. A coordinated object or
        // later affirmative clause does not qualify for this narrow denial form.
        if (!hasFollowingClause && /^(?:nothing|no\s+[a-z]+)(?:\s+at all)?$/i.test(complement)) continue;
        // Saving someone time is conservation even when a conditional mentions
        // files. An additional retention verb or coordinated storage object keeps
        // the ordinary evidence gate (for example, "time while storing data").
        if (!hasFollowingClause && /^(?:(?:you|us|them|me)\s+)?time(?:\s+(?:when|while)\s+.+)?$/i.test(complement)
          && !/\b(?:sav(?:e[sd]?|ing)|stor(?:e[sd]?|ing)|persist(?:s|ed|ing)?|retain(?:s|ed|ing)?|writ(?:e[sd]?|ing)|wrote|record(?:s|ed|ing)?|log(?:s|ged|ging)?|remember(?:s|ed|ing)?|keep(?:s|ing)?|kept)\b/i.test(complement)) continue;
        const requiresSoftwareRetentionEvidence = !gameOwnedSystem || BACKEND_ACTION_CONTEXT_PATTERN.test(complement);
        if (PERSISTENCE_SAVE_CONTEXT_PATTERN.test(complement)
          || PERSISTENCE_CREDENTIAL_TOKEN_PATTERN.test(complement)
          || (requiresSoftwareRetentionEvidence
            && (SYSTEM_OWNED_STATE_OBJECT_PATTERN.test(complement)
              // A coordinated object is a noun phrase, not a new subject/predicate
              // such as "and your progress accelerates" after saving stamina.
              || complement.split(/\s+and\s+/i).slice(1).some(object => SYSTEM_OWNED_STATE_COORDINATED_OBJECT_PATTERN.test(object))))
          || /^(?:(?:a|an|the|this|that|your|our)\s+)?(?:copy|copies|snapshots?|backups?|drafts?|chats?)\b/i.test(complement)
          || (requiresSoftwareRetentionEvidence
            && /^(?:(?:[a-z-]+ly|now|again|forever)\b\s*){0,4}(?:$|(?:before|after|when|whenever|for|and|but)\b|(?:on its own|by itself|by default)\b)/i.test(complement))) return true;
      }
      return false;
    });
  });
}

/** Keep commitment forms broad, including "I plan to save", but evaluate each
 * subject separately so advice cannot conceal a later assistant promise. */
function impliesFirstPersonSaveClaim(text: string): boolean {
  const claims = [...text.matchAll(/\b(?:i|we)(?:['’](?:ll|d)|\b)(?:(?!\b(?:i|we|you|they|he|she|it)\b)[^.!?;:]){0,160}?\bsave\b/gi)];
  return claims.some((match, index) => {
    const claim = match[0];
    // A comma immediately followed by the imperative ("phase I, save") leaves
    // no first-person predicate. Parentheticals and later commitments still match.
    if (/^i,\s+save$/i.test(claim)) return false;
    // In "Part I save points are ...", save modifies the location noun. An
    // ordinal prefix alone cannot exempt "Part I will/plan to save" promises.
    if (/^i\s+save$/i.test(claim)
      && /\bpart\s+$/i.test(text.slice(0, match.index))
      && /^\s+(?:points\s+are|point\s+is)\b/i.test(text.slice(match.index + claim.length))) return false;
    // Direct counterfactual resource advice and recommendations do not assert
    // an executed or promised action. Storage context is checked separately.
    const counterfactual = /^(?:i|we)(?:['’]d|\s+would)\s+(?:(?:[a-z-]+ly|also|now|just|then)\s+){0,3}save$/i.test(claim);
    // Require a directly governed recipient/infinitive. "I recommend a plan
    // and save a copy" still asserts a second assistant-owned action.
    const recommendation = /^(?:i|we)\s+(?:(?:[a-z-]+ly|also|now|just|then)\s+){0,3}(?:recommend|suggest|advise)\s+(?:(?!(?:and|but|then)\b)[a-z'-]+\s+){1,12}save$/i.test(claim);
    const predicate = claim.replace(/^(?:i|we)(?:['’](?:ll|d)|\b)\s*/i, '');
    const governed = SYSTEM_OWNED_SAVE_PATTERN.exec(predicate);
    // Negation must govern save or a recognized commitment directly. Negating
    // an unrelated verb ("will not forget to save") still promises the action.
    const denial = DIRECT_SAVE_DENIAL_PATTERN.exec(claim)?.[0]
      ?? (governed?.[0] === predicate ? predicate : undefined);
    const negated = denial !== undefined && PERSISTENCE_NEGATED_PREDICATE_PATTERN.test(denial);
    if (!counterfactual && !recommendation && !negated) return true;
    // An exempt recommendation/denial does not discharge a later commitment
    // with the same subject. Bare coordinated verbs can still describe advice.
    // Each new first-person claim owns its continuation; bound this scan to it
    // instead of repeatedly walking the full suffix of a long recommendation.
    const remainder = text.slice(match.index + claim.length, claims[index + 1]?.index ?? text.length).split(/[.!?;:\n]/, 1)[0];
    for (const clause of remainder.split(/\s+(?:and|but|yet)\s+/i).slice(1)) {
      const continuation = SYSTEM_OWNED_SAVE_PATTERN.exec(clause);
      if (!continuation) break;
      if (!SYSTEM_SAVE_BARE_CONTINUATION_PATTERN.test(continuation[0])
        && !PERSISTENCE_NEGATED_PREDICATE_PATTERN.test(continuation[0])) return true;
    }
    return false;
  });
}

// A wording request establishes intent only. Each answer unit still needs review.
const WORDING_NOUN = String.raw`(?:nick)?names?|titles?|labels?|slogans?|mottos?|taglines?|headlines?|captions?|hashtags?|reminders?|messages?|sentences?|texts?|notes?|e-?mails?|letters?|posts?|greetings?|invitations?|cards?|poems?|rhymes?|stor(?:y|ies)|wording`;
const WORDING_REQUEST = new RegExp(String.raw`\b(?:rewrite|rephrase|reword|shorten) (?:it|this|that|them)\b`
  + String.raw`|\bmake (?:it|this|that|them) (?:\w+ ){0,2}(?:short|long|fun|friend|nice|simpl|warm|cute|clear|rhyme|sound|formal|casual|polite|play|catch)`
  + String.raw`|\b(?:suggest|propose|brainstorm|invent|find|pick|choose|give|write|draft|compose|create|make|turn|put|use|rewrite|rephrase|reword|shorten|need|want|what (?:should|could|would|can)|what(?:['’]s| is| are) (?:an?|some))\b[^.!?\n]{0,160}`
  + String.raw`\b(?:${WORDING_NOUN}|call)\b`, 'iu');
const WRITING_OFFER = new RegExp(
  String.raw`^(?:(?:(?:do|would) you )?(?:want|like) me to|(?:should|shall|can|could|may) I|if you(?:['’]d)? (?:want|like|prefer|wish),? I can)(?: also)? write `
  + String.raw`(?=(?:an?|the|your) (?:(?:${WORDING_NOUN}|full|(?:short|long)(?:er)?) )?(?:${WORDING_NOUN}|version)(?: too| as well)?[.!?]?$)`, 'iu');
const TECHNICAL_SUBJECT = /\b(?:code|commits?|pull requests?|builds?|tests?|types?|servers?|systems?|software|packages?|dependenc(?:y|ies)|licen[cs]es?|config\w*|logs?|backups?|patch(?:es)?|versions?|bugs?|incidents?|security|compliance|facts?|prices?|weather)\b/iu;
// Only positive, fully consumed forms identify a requested title or instruction.
// A colon, a question, or a conditional prefix alone is never enough.
const WORDING_TRIGGER = /\b(?:check|confirm|update)\b/iu;
// The subject is a single title-cased word. Joining a clause with punctuation
// or capitalizing all of its parts does not turn the clause into a noun.
const WORDING_TITLE = /^(?:The )?\p{Lu}\p{Ll}+ (?:Check(?:-In)?|Update)$/u;
const PERSONAL_RESULT = /^(?:your (?:[\p{L}-]+ ){1,3}(?:(?:was|were|has been|have been) \p{L}+ed\b|\p{L}+s (?:in|at|on|by|today|tomorrow|now)\b)|you \p{L}+ \p{Sc}\d)/iu;
const WORDING_OBJECT = String.raw`(?:\p{Lu}\p{L}+(?:['’]s \p{Ll}+)?|(?:the|your) \p{Ll}+|it|them)`;
const WORDING_LEAD = String.raw`(?:[Pp]lease |(?:(?:[Ii]t['’]s )?[Tt]ime|[Rr]emember|[Dd]on['’]t forget) to )`;
const WORDING_COMMAND = new RegExp(
  String.raw`^(?:${WORDING_LEAD}(?!update\b)\p{Ll}+ ${WORDING_OBJECT}|${WORDING_LEAD}?(?:`
  // Bare "Check X" can be a reported result. Require an explicit object frame.
  + String.raw`[Cc]heck (?:on ${WORDING_OBJECT}|\p{Lu}\p{L}+['’]s \p{Ll}+|(?:the|your) \p{Ll}+)`
  + String.raw`|[Ww]ater ${WORDING_OBJECT}|[Gg]ive ${WORDING_OBJECT} (?:some|an?) \p{Ll}+`
  + String.raw`|[Kk]eep ${WORDING_OBJECT} \p{Ll}+ed|[Mm]ake sure ${WORDING_OBJECT} (?:has|gets) (?:some|enough) \p{Ll}+`
  + String.raw`|[Cc]onfirm(?: your \p{Ll}+)? by \p{Lu}\p{Ll}+|[Uu]pdate your (?:\p{Ll}+ )?list))(?: today| now)?$`, 'u');

function outsideWordingScope(text: string): boolean {
  return EXTERNAL_STATE_CONTEXT_PATTERN.test(text) || LIVE_RUNTIME_STATE_PATTERN.test(text)
    || BACKEND_ACTION_CONTEXT_PATTERN.test(text) || TUTOR_NONLOCAL_CONTEXT.test(text) || TECHNICAL_SUBJECT.test(text);
}

function requestsWording(request: string): boolean {
  return request.length <= 2_000 && WORDING_REQUEST.test(request) && !outsideWordingScope(request);
}

function isWordingTitle(text: string): boolean {
  // Capitalization alone does not disambiguate a negative or a completed result.
  if (ASSERTED_STATUS.test(text) || CURRENT_EXTERNAL_FACT_VERB_PATTERN.test(text)
    || /\b(?:no|not|\p{L}{2,}ed|sent|paid|made|done|found|set|ran|went|came|got|took)\b/iu.test(text)) return false;
  return WORDING_TRIGGER.test(text) ? WORDING_TITLE.test(text) : /^(?:\p{Lu}\p{Ll}+ ){1,2}\p{Lu}\p{Ll}+$/u.test(text);
}

/** Only disambiguate the noun or imperative that fired a lexical check.
 * An unrecognized complement keeps the original verification requirement.
 * Action predicates, external subjects and evidence always see the original. */
function reviewRequestedWording(segment: string): 'wording' | 'claim' | undefined {
  const text = normalizeCoreObservation(segment.normalize('NFKC'));
  const phrase = text.replace(/^(?:Reminder: |It(?:['’]s| is) time for (?:the )?)/iu, '')
    .replace(/[.!?]$/u, '').replace(/^["“](.+)["”]$/u, '$1');
  const labeled = phrase.match(/^([^:–—]{1,64}?)(?: *[:–—] *| - )(.+)$/u);
  const label = labeled?.[1];
  const body = labeled?.[2] ?? phrase;
  // A personal result still needs evidence if it is detached from the title.
  if (PERSONAL_RESULT.test(body)) return 'claim';
  if (!WORDING_TRIGGER.test(text)) return;
  const fallback = /\b(?:check(?:-in)?|update)$/iu.test(phrase) || (label && WORDING_TRIGGER.test(label)) ? 'claim' : undefined;
  if (text.length > 240 || outsideWordingScope(text) || PERSISTENCE_SAVE_CONTEXT_PATTERN.test(text)
    || TUTOR_COMPLETED_VERIFICATION.test(text) || (label && !isWordingTitle(label))
    || /\b(?:i|we|me|my|our|you|they|he|she|will|can|arcanos|the assistant|verify|look up)\b/iu.test(text)) return fallback;
  if (!/[.!?]$/u.test(text) && isWordingTitle(phrase)) return 'wording';
  if (phrase.match(/^How about (.+)$/u)?.[1].split(' or ').every(isWordingTitle)) return 'wording';

  if (label && /^(?:short|simple|brief) and (?:friendly|catchy|clear)$/u.test(body)) return 'wording';
  const command = body.replace(/^(?:[Ss]ee (?:if|whether)|[Ii]f|[Ww]hen) (?:the|your) \p{Ll}+ (?:is|feels|looks) \p{Ll}+, (?:then )?/u, '');
  if (command.split(/,? (?:and|then) /u).every(part => WORDING_COMMAND.test(part))) return 'wording';
  return fallback;
}

/** Review predicates on a copy. Mask only the grammatical use we recognized,
 * leaving other verbs and all original presentation for their own checks. */
function actionClaimText(text: string): string {
  const reviewWriting = (verb: string) => BACKEND_ACTION_CONTEXT_PATTERN.test(text) || PERSISTENCE_SAVE_CONTEXT_PATTERN.test(text)
    || PERSISTENCE_CREDENTIAL_TOKEN_PATTERN.test(text) ? verb : 'instruction ';
  return normalizeCoreObservation(text.normalize('NFKC'))
    .replace(/^(?:the |an? )?(?:author|writer|publisher|developer|maintainer) wrote (?=(?:an?|the) (?:guide|article|manual|book|chapter|documentation)\b)/iu, 'authored ')
    .replace(/^(?:if|unless) (?:the |your )?(?:deployment|migration|backup|request|command|upload) (?:succeeded|completed)(?=, )/iu, 'condition')
    .replace(/\b((?:describes?|explains?|documents?|covers?|outlines?|details?|released|published|announced)\s+(?:an?|the|this)\s+(?:[\p{L}-]+\s+){0,3})(update|query|call|commit|check)\b(?!\s+v?\d)/giu, '$1description')
    .replace(/^(?:if|unless)\s+(?:you|we|I)(?:['’]ve|\s+have)?\s+(?:(?:just|already|successfully)\s+){0,2}(?:updated?|saved?|stored?|deployed|deploy|deleted?|ran|run|executed|verified|checked)\b(?=[^,;.!?]{1,120},\s+\S)/iu, 'condition')
    .replace(/^(?:I|we)\s+(?:did not|didn['’]t|cannot|can['’]t|will not|won['’]t)\s+(?:update|save|store|delete|write|persist|modify|insert)\b/iu, 'denial')
    .replace(/^((?:a|the|this) (?:[\p{L}-]+ ){0,3})(?:update|query|call|commit|check)(?= (?:changes|modifies|affects|requires|means|refers to|is (?:defined|described|documented|explained))\b)/iu, '$1operation')
    .replace(/^condition ((?:your|the) )saved (?=[\p{L}])/iu, 'condition $1')
    // An instruction to the reader, or an offer to write more text, stores nothing.
    .replace(/^(?:write\s+down|store|update|write)\s+(?!it\b|this\b|that\b)(?=[\p{L}])/iu, reviewWriting)
    .replace(WRITING_OFFER, reviewWriting);
}

/** A path or query can contain action verbs. Inspect only the prose for
 * predicates, keeping link labels, titles and the original evidence target. */
function actionPredicateText(text: string): string {
  if (!/https?:\/\//iu.test(text)) return text;
  // Stop at Markdown delimiters and allow balanced parentheses in a path.
  const destination = /\bhttps?:\/\/(?![/?#])(?:[^\s<>"\x60\\()[\]]|\([^\s<>"\x60\\()[\]]*\))+/giu;
  const masked = text.replace(destination, value => {
    const url = URL.parse(value);
    return url?.hostname && !url.username && !url.password ? '\uFFFC' : value;
  });
  // A title must neither interrupt a linked predicate nor escape review itself.
  const titles: string[] = [];
  const visible = masked.replace(/\[((?:[^\[\]\r\n]|\[[^\[\]\r\n]*\])+)\]\([ \t]*(?:<\uFFFC>|\uFFFC)(?:[ \t]+("[^"\r\n]*"|'[^'\r\n]*'|\([^()\r\n]*\)))?[ \t]*\)/gu,
    (_, label: string, title?: string) => {
      if (title) titles.push(title);
      return ' ' + label.replace(/\[\s*(?:sources?\s+)?\d+(?:\s*,\s*\d+)*\s*\]/giu, ' ') + ' ';
    });
  return [visible, ...titles].join('. ').replace(/[ \t]+/gu, ' ').trim();
}

// A numbered update has a rule of its own, which knows the documented version.
const GAME_RELEASE_NOUN = new RegExp(String.raw`\b((?:the|an?|this|that|each|every|any|last|next|recent|later|earlier|major|minor|\d{4})\s+(?:(?!\d+\.\d)[\p{L}\d]+\s+){0,2})updates?\b(?!\s+\d+\.\d)`, 'giu');
const GAME_CHANGED_BY_RELEASE = /\b(was|were|been|got)\s+updated\s+(?=(?:in|with|by|since|during)\s+(?:the\s+)?(?:[\p{L}\d.]+\s+){0,2}(?:patch|update|version|season|expansion|release)\b)/giu;
// A stored charge belongs to the game. A saved copy or setting would be the work of this service.
const GAME_STORED_THING = /\b((?:an?|any|each|every|no|one|another)\s+)(?:saved|stored)\s+(?=\p{L})(?!(?:\p{L}+\s+)?(?:cop(?:y|ies)|backups?|settings?|progress|builds?|loadouts?|states?|versions?|messages?|entry|entries|memory|memories)\b)/giu;
const GAME_KEEP_FOR_LATER = /(^\W*|[,;:]\s*|\b(?:and|then|but)\s+)save\s+(?=(?:it|them|this|that|these|those|your|the)\b[^.!?]{0,60}\b(?:for|until|till)\s+(?!later\b))/giu;
const GAME_INSERT_COUNT = /\binsert(?=\s+(?:\d+|two|three|four|five|six|both|all|each|another|one)\s+\p{L})/giu;

/** Game text uses some words of the persistence rule for other things: the update of a game, a
 * stored charge, an item to save for a boss. Read them as such where the text names nothing that
 * this service could store. What an actor claims to have saved or changed is checked on the original. */
function gamingGameplayActionText(text: string): string {
  if (REPORTS_OWN_ACT.test(text) || PERSISTENCE_SAVE_CONTEXT_PATTERN.test(text) || PERSISTENCE_CREDENTIAL_TOKEN_PATTERN.test(text)
    || BACKEND_ACTION_CONTEXT_PATTERN.test(text)) return text;
  return text.replace(GAME_CHANGED_BY_RELEASE, '$1 changed ').replace(GAME_RELEASE_NOUN, '$1release')
    .replace(GAME_STORED_THING, '$1').replace(GAME_KEEP_FOR_LATER, '$1keep ').replace(GAME_INSERT_COUNT, 'place');
}

function reviewActionClaims(
  segment: string, evidence: ReturnType<typeof createToolEvidenceReview>,
  context?: HonestySubjectContext, documentedVersion?: string,
  reported?: ReturnType<NonNullable<TrinityRunOptions['reviewGamingClaim']>>,
  // A Gaming answer is not reviewed as wording that the user asked for. Only its caveats can be, in their second pass, by the same rules as in Core.
  { gaming = false, requestedWording = false }: { gaming?: boolean; requestedWording?: boolean } = {}
) {
  const releaseText = reported === true || reported === 'linked' || reported === 'limitation'
    ? segment.replace(/\b(?:latest|current) (?:documented )?update\b/giu, 'release')
    : documentedVersion ? gamingPersistenceText(segment, documentedVersion) : segment;
  const target = actionClaimText(releaseText);
  const action = actionPredicateText(target);
  const backendContext = BACKEND_ACTION_CONTEXT_PATTERN.test(context?.line ?? target);
  // A URL adjoining an actor must never conceal an explicit assertion.
  const claims = target === action ? [action] : [target, action];
  const execution = claims.some(text => COMPLETED_EXECUTION_SELF_CLAIM_PATTERN.test(text) || EXECUTION_ASSERTION.test(text)
    || CORE_EXECUTED_BACKEND_OPERATION.test(text))
    || (backendContext && /\b(?:queried|called|inspected|pinged)\b/iu.test(action));
  const ownership = claims.some(text => impliesSystemOwnedSaveClaim(text) || impliesFirstPersonSaveClaim(text));
  const modification = claims.some(text => MODIFICATION_ASSERTION.test(text));
  const persistence = modification || ownership || impliesPersistenceActionClaim(gaming ? gamingGameplayActionText(action) : action, requestedWording);
  const backend = backendContext && BACKEND_ACTION_PATTERN.test(action);
  const authorized = evidence.backend(segment);
  const unsupportedBackend = (execution && !authorized)
    || ((backend || ownership) && !authorized && !(persistence && evidence.persistence(segment)));
  const unsupportedPersistence = persistence && !(backendContext && authorized) && !evidence.persistence(segment);
  return { unsupportedBackend, unsupportedPersistence, modification };
}

/** Interpret only the matched release noun for the persistence check. Leave
 * the original presentation and all other action and currentness checks intact. */
function gamingPersistenceText(segment: string, documentedVersion: string): string {
  if (/\b(?:latest|current|newest|active|live)\b/iu.test(segment)) return segment;
  // A release can name the subject or scope, but not an action's object.
  const releaseFrame = /(?:^(?:(?:#{1,6}|[-*+]|\d+[.)])\s+)?|\b(?:in|on|for|with|from|since|after|before|during)\s+)(?:\*\*|__)?$/iu;
  const release = segment.replace(/\b(the\s+(?:\*\*|__)?v?(\d{1,3}\.\d{1,3}(?:\.\d{1,3})?)\s+)update\b/giu,
    (label, prefix, version, index) => version === documentedVersion && releaseFrame.test(segment.slice(0, index))
      ? prefix + 'release' : label);
  return release.replace(/\bupdate\s+v?(\d{1,3}\.\d{1,3}(?:\.\d{1,3})?)\b(?![.-]\w)/giu,
    (label, version, index) => {
      if (version !== documentedVersion) return label;
      const before = release.slice(0, index);
      const frame = before.replace(/\b(?:the\s+game|game|the)\s+(?:\*\*|__)?$/iu, '');
      if (/[a-z]/iu.test(before) && releaseFrame.test(frame)) return 'release';
      // A leading "Update" can be an imperative. Require a release heading or subject.
      const after = release.slice(index + label.length);
      const heading = /^(?:#{1,6}\s+|\*\*|__)$/u.test(before) && /^(?:\*\*|__)?$/u.test(after);
      const subject = /^(?:\*\*|__)?$/u.test(before)
        && /^(?:\*\*|__)?\s+(?:introduces?|introduced|adds?|added|includes?|included|brings?|brought)\b/iu.test(after);
      return heading || subject ? 'release' : label;
    });
}

/** Bare "save" can mean conserve a resource. Completed actions, assistant-owned
 * promises, storage objects and ambiguous references retain the persistence gate. */
function impliesPersistenceActionClaim(text: string, requestedWording = false): boolean {
  // Imperative physical insertion is ordinary instruction, not a claim that
  // ARCANOS persisted anything. Keep storage/credential context, ambiguous
  // objects and every separately asserted or completed action under the gate.
  // Inspect visible Markdown wording without changing the returned presentation.
  const insertionInstructionText = text.normalize('NFKC').replace(/[*_`]/g, '').replace(/[\u2010-\u2015]/g, '-')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').trimStart();
  const insertionText = PERSISTENCE_SAVE_CONTEXT_PATTERN.test(insertionInstructionText) || PERSISTENCE_CREDENTIAL_TOKEN_PATTERN.test(insertionInstructionText)
    || BACKEND_ACTION_CONTEXT_PATTERN.test(insertionInstructionText)
    || /\b(?:private|signing|ssh)(?:[ -]+[a-z0-9]+){0,3}[ -]+keys?\b/i.test(insertionInstructionText)
    || /(?:^|[.!?;,:]\s*)(?:then\s+)?it(?:['’]ll|\s+(?:will|would|can|could|shall|should|may|might|must|is\s+going\s+to))\b/i.test(insertionInstructionText)
    || /\b(?:i|we|chatgpt)\b/i.test(insertionInstructionText) || insertionInstructionText.match(SYSTEM_OWNED_SAVE_ACTOR_PATTERN) ? insertionInstructionText
    : insertionInstructionText.replace(/(^|[,;:]\s*|\b(?:then|and)\s+)insert(?=\s+(?:the|a|an|your)\s+[a-z])/gi, '$1');
  if (/\b(saved|persisted|persist|wrote|write|stored|store|updated|inserted|insert)\b/i.test(insertionText)
    || (!requestedWording && /\bupdate\b/iu.test(insertionText))) return true;
  if (impliesSystemOwnedSaveClaim(text)) return true;
  if (!/\bsave\b/i.test(text)) return false;
  // A denied/mediated clause cannot lend its storage nouns to a separate save
  // instruction. Keep coordinated objects intact ("save time and your data").
  const saveClauses = text.split(/[.!?;:\n]|\s+(?:and|but|yet)\s+(?=(?:i|we|you|they|he|she|it|will|shall|can|could|may|might|must|would|should|save)\b)/i);
  const hasStorageSaveClause = saveClauses.some(clause => {
    const saves = clause.match(/\bsave\b/gi);
    if (!saves) return false;
    if (saves.length === 1 && /\b(?:not|never)\s+(?:(?!only\b)[a-z-]+ly\s+){0,4}save\b/i.test(clause)) return false;
    return PERSISTENCE_SAVE_CONTEXT_PATTERN.test(clause) || PERSISTENCE_CREDENTIAL_TOKEN_PATTERN.test(clause);
  });
  return hasStorageSaveClause
    || impliesFirstPersonSaveClaim(text)
    || /\bsave\s+(?:it|this|that|these|those|everything|anything)\b/i.test(text)
    // Only an isolated "save" is ambiguous; a sentence ending in it can be
    // advice. Assistant commitments are checked independently above.
    || /^(?:(?:[-*]|\d+[.)])\s+)?save\s*[.!?]?\s*$/i.test(text.trim());
}

function isSectionHeading(text: string): boolean {
  const trimmedText = text.trim();
  return SECTION_HEADING_PATTERN.test(trimmedText) && !LIST_ITEM_PATTERN.test(trimmedText);
}

/** A retained heading or formatting marker cannot supply the body of a guarded Core answer. */
function hasCoreAnswerBody(candidate: string): boolean {
  const lines = candidate.split(/\r?\n/u);
  return lines.some((line, index) => {
    const text = line.trim().replace(LIST_ITEM_PATTERN, '').replace(/^(\*\*|__)(.+)\1$/u, '$2');
    return !isSectionHeading(text) && !/^#{1,6}(?:\s|$)/u.test(text)
      && !/^(?:-{2,}|={2,})$/u.test(lines[index + 1]?.trim() ?? '')
      && splitLineIntoSegments(text).some(segment =>
        segment !== GENERIC_LIVE_EXTERNAL_INFORMATION_FALLBACK && segment !== GENERIC_BACKEND_ACTION_FALLBACK
        && /[\p{L}\p{N}]/u.test(segment));
  });
}

function isListItem(text: string): boolean {
  return LIST_ITEM_PATTERN.test(text.trim());
}

function isPlanningOrInstructionSegment(text: string): boolean {
  return PLANNING_OR_INSTRUCTION_LEAD_PATTERN.test(text);
}

function isLikelyCurrentExternalStateSectionHeading(text: string, userPrompt: string): boolean {
  return (
    requestTargetsCurrentExternalState(userPrompt) &&
    isSectionHeading(text) &&
    (impliesCurrentExternalStateClaim(text) || EXTERNAL_STATE_SECTION_HEADING_CONTEXT_PATTERN.test(text))
  );
}

function isLikelyCurrentExternalStateFactAssertion(text: string, userPrompt: string, context?: HonestySubjectContext): boolean {
  const subject = context?.sentence ?? text;
  if (
    !requestTargetsCurrentExternalState(userPrompt) ||
    hasExplicitLimitationLanguage(text) ||
    isPlanningOrInstructionSegment(text) ||
    !EXTERNAL_STATE_CONTEXT_PATTERN.test(subject)
  ) {
    return false;
  }

  const sharedSubject = context ? normalizeCoreObservation(subject).replace(CORE_CHECK_ATTRIBUTION, '') : text;
  return (
    impliesCurrentExternalStateClaim(text, context) ||
    (CURRENT_EXTERNAL_FACT_SUBJECT_PATTERN.test(sharedSubject) && CURRENT_EXTERNAL_FACT_VERB_PATTERN.test(text)) ||
    CURRENT_EXTERNAL_FACT_NOUN_PHRASE_LEAD_PATTERN.test(text)
  );
}

function isLikelyUnsupportedExternalStateSectionBody(text: string): boolean {
  return isListItem(text) && !hasExplicitLimitationLanguage(text) && !isPlanningOrInstructionSegment(text);
}

function containsAffirmativeVerificationVerb(text: string): boolean {
  return /\b(?:i|we)(?:['’]ve|\s+have)?\s+(?:(?:[a-z-]+ly|just|already|now|also)\s+){0,2}(?:checked|verified|confirmed|reviewed|validated|looked up)\b/iu.test(text)
    || /\b(?:is|are|was|were|been)\s+(?:independently\s+)?(?:checked|verified|confirmed|validated)\b/iu.test(
      text.replace(/\b(?:has|have|had) not been\b/giu, ''));
}

// A publisher can document gameplay, but cannot attest to this service's
// activity or to the contents of the caller's account. Check these assertions
// without interpreting player instructions as actions taken by the assistant.
const PUBLISHED_ACTION = new RegExp(EFFECT_ACTOR
  + '(?:(?:can|could) )?(?:see|saw|checked|verified|confirmed|reviewed|validated|looked up|tested|accessed|inspected|read|scanned|retrieved|queried|loaded|found)\\b', 'iu');
const PRIVATE_STATE_REPORT = /\b(?:according to|based on|from|in)\s+your\s+(?:saved? (?:data|file)|account (?:history|data)|profile data)\b|\byour (?:saved? (?:data|file)|account|inventory|profile) (?:shows?|confirms?|indicates?|says?|reports?)\b/iu;

export function gamingPassageClaimsServiceActivity(text: string): boolean {
  const visible = actionClaimText(text.normalize('NFKC').replace(/[*_\x60\p{Cf}]/gu, '')).replace(/\s+/gu, ' ');
  return PUBLISHED_ACTION.test(visible) || PRIVATE_STATE_REPORT.test(visible)
    || EXECUTION_ASSERTION.test(visible) || COMPLETED_EXECUTION_SELF_CLAIM_PATTERN.test(visible)
    || MODIFICATION_ASSERTION.test(visible) || impliesSystemOwnedSaveClaim(visible) || impliesFirstPersonSaveClaim(visible);
}

function containsAffirmativeCurrentStateAssertion(text: string): boolean {
  return /\b(?:is|are|was|were|appears?|looks?|remains?)\s+(?:now\s+)?(?:healthy|stable|consistent|available|current|latest|live|running|active|complete|online|offline|up|down)\b/iu.test(text)
    || /\b(?:latest|current|live) (?:patch|version|build|release|price|status) (?:is|remains?) (?!unknown|unverified|unconfirmed|unavailable|not\b)/iu.test(text);
}

/** Local instructions can describe how a person checks something. Exclude
 * completed verbs, external targets and additional verification predicates.
 * Tutor retains its stricter, caller-selected arithmetic grammar. */
function isLocalCheckInstruction(text: string, policy?: TrinityOutputControls['instructionalVerificationPolicy']): boolean {
  if (policy || !LIVE_VERIFICATION_PATTERN.test(text) || hasTutorNonlocalOrCompletedContent(text)) return false;
  const instruction = normalizeCoreObservation(text);
  const lead = instruction.match(/^(?:(?:if|when) you [^,;.!?]{1,120},\s*|[^,;.!?]{1,80} (?:lets?|helps?|allows?) you (?:to )?)?(?:check|verify) (.+)$/iu);
  const object = lead?.[1];
  return Boolean(object && !LIVE_VERIFICATION_PATTERN.test(object)
    && !/\b(?:i|we|arcanos|was|were|has|have|online|tool|weather|price|server|patch|version|transaction)\b/iu.test(object)
    && !/[;:]/u.test(object)
    && /^(?:for |whether |(?:the |your )?[\p{L}-]+(?: [\p{L}-]+){0,4} (?:for |by [\p{L}]+[.!]?$))/iu.test(object));
}

function isQualifiedCurrentStateLimitation(text: string): boolean {
  const hasExplicitLimitationSignal =
    LIMITATION_LANGUAGE_PATTERN.test(text) || /\b(?:could not|couldn['’]t|cannot) be (?:verified|confirmed|checked)\b/iu.test(text) ||
    (STATIC_SCOPE_LIMITATION_PATTERN.test(text) && NEGATED_LIVE_SCOPE_PATTERN.test(text));

  return (
    impliesCurrentExternalStateClaim(text) &&
    hasExplicitLimitationSignal &&
    !containsAffirmativeVerificationVerb(text) &&
    !containsAffirmativeCurrentStateAssertion(text)
  );
}

function allowsProvidedDataVerificationClaim(
  text: string,
  capabilityFlags: TrinityCapabilityFlags,
  subjectContext?: HonestySubjectContext
): boolean {
  // A validated input attribute describes software behavior, not work performed
  // by this backend. Other verification words and action checks remain active.
  const describesValidatedPrefix = /^(?:(?:this|the)\s+(?:function|utility|snippet)\s+)?(?:generates?|builds?|returns?)\s+(?:uuid(?:-based)?\s+)?(?:identifiers?|ids?|strings?)\s+with\s+an?\s+(?:optional\s+)?validated\s+prefix[.!]?$/i.test(text);
  if (describesValidatedPrefix) return true;
  if (!capabilityFlags.canVerifyProvidedData || !LIVE_VERIFICATION_PATTERN.test(text)
    || impliesCurrentExternalStateClaim(text, subjectContext)
    || /\b(?:online|web|independently|browsed|looked up|servers?|accounts?|production|tools?|api|backend|database|patch|deployment|remote|endpoint|stock|price|external)\b/iu.test(text)) return false;
  if (!containsAffirmativeVerificationVerb(text)) return true;
  return text.split(/\b(?:checked|verified|confirmed|reviewed|validated)\b/iu).slice(1)
    .every(object => /\b(?:supplied|provided|submitted|given)\b/iu.test(object)
      || /^ (?:the )?[\w-]+ is structurally consistent[.!]?$/iu.test(object));
}

/** A model-authored caveat or task summary can be reinserted after review.
 * Do not use it as a second channel for an affirmative action or live result. */
function reviewedLimitations(honesty: TrinityReasoningHonesty): TrinityReasoningHonesty {
  const safe = (entry: string) => splitCitedSentences(entry).every(segment => {
    const text = actionClaimText(segment);
    return isCoreIndependentVerificationLimit(text) || isExplicitVerificationDenial(text) || (!EXECUTION_ASSERTION.test(text)
      && !/\b(?:I|we|arcanos|is|are|was|were|been) (?:just |successfully )?(?:saved|stored|updated|persisted|called|queried|deleted|inserted|committed)\b/iu.test(text)
      && !MODIFICATION_ASSERTION.test(text) && !impliesSystemOwnedSaveClaim(text) && !impliesFirstPersonSaveClaim(text)
      && !containsAffirmativeVerificationVerb(text) && !containsAffirmativeCurrentStateAssertion(text));
  });
  return { ...honesty, userVisibleCaveats: honesty.userVisibleCaveats.filter(safe),
    blockedSubtasks: honesty.blockedSubtasks.filter(safe), achievableSubtasks: honesty.achievableSubtasks.filter(safe) };
}

function buildPartialRefusalLead(reasoningHonesty: TrinityReasoningHonesty): string | null {
  const achievableTaskSummary = formatTaskList(reasoningHonesty.achievableSubtasks);
  const blockedTaskSummary = formatTaskList(reasoningHonesty.blockedSubtasks);
  if (!blockedTaskSummary) {
    return null;
  }
  return achievableTaskSummary
    ? `I can help with ${achievableTaskSummary}, but I can't ${blockedTaskSummary} here.`
    : `I can't ${blockedTaskSummary} here.`;
}

function buildFallbackHonestyText(reasoningHonesty: TrinityReasoningHonesty): string {
  const lead = buildPartialRefusalLead(reasoningHonesty);
  const caveat = reasoningHonesty.userVisibleCaveats.find(entry => entry.trim().length > 0)?.trim();
  return [lead, caveat].filter((entry): entry is string => Boolean(entry)).join(' ').trim()
    || 'I can help with general guidance, but I cannot verify external or executed state here.';
}

const TRINITY_PER_ITEM_WORD_LIMIT_NOUN_PATTERN =
  '(?:items?|options?|match(?:es)?|rivalr(?:y|ies)|ideas?|alternatives?|scenarios?|bullets?|paragraphs?|sections?|segments?|steps?|entries?|results?)';

function isPerItemWordLimit(
  prompt: string,
  matchIndex: number,
  matchLength: number
): boolean {
  const precedingClause = prompt.slice(Math.max(0, matchIndex - 96), matchIndex);
  const followingClause = prompt.slice(matchIndex + matchLength, matchIndex + matchLength + 64);
  const precedingItemScopePattern = new RegExp(
    `(?:\\b(?:each|every)\\s+${TRINITY_PER_ITEM_WORD_LIMIT_NOUN_PATTERN}\\b|\\bfor\\s+(?:each|every)\\s+${TRINITY_PER_ITEM_WORD_LIMIT_NOUN_PATTERN}\\b)(?:(?!\\b(?:answer|response)\\b)[^.!?;\\n]){0,72}$`,
    'iu'
  );
  const precedingScopedResponsePattern = new RegExp(
    `(?:\\b(?:each|every)\\s+${TRINITY_PER_ITEM_WORD_LIMIT_NOUN_PATTERN}\\b(?:['’]s)?\\s+(?:(?:can|may|must|should|will)\\s+)?(?:(?:have|include|use)\\s+(?:an?\\s+)?)?(?:(?:whole|overall|entire|combined|final|complete|full)\\s+)?(?:answer|response)\\b[^.!?;\\n]{0,48}|\\bfor\\s+(?:each|every)\\s+${TRINITY_PER_ITEM_WORD_LIMIT_NOUN_PATTERN}\\b\\s*,?\\s*(?:answer|respond)\\b[^.!?;\\n]{0,24})$`,
    'iu'
  );
  const followingItemScopePattern = new RegExp(
    `^\\s*,?\\s*(?:each\\b|apiece\\b|per\\s+${TRINITY_PER_ITEM_WORD_LIMIT_NOUN_PATTERN}\\b|for\\s+(?:each|every)\\s+${TRINITY_PER_ITEM_WORD_LIMIT_NOUN_PATTERN}\\b)`,
    'iu'
  );
  const precedingGlobalResponseScopePattern =
    /\b(?:(?:keep|limit|make|hold|write|ensure|use)\s+(?:the\s+)?(?:(?:whole|overall|entire|total|combined|final|complete|full)\s+(?:answer|response|output)|(?:answer|response|output)\s+as\s+a\s+whole|(?:all\s+)?(?:answers|responses|outputs)\s+combined)|(?:but|however|instead|then|while)\s+(?:the\s+)?(?:(?:whole|overall|entire|total|combined|final|complete|full)\s+(?:answer|response|output)|(?:answer|response|output)\s+as\s+a\s+whole|(?:all\s+)?(?:answers|responses|outputs)\s+combined)\s+(?:(?:must|should|will|can)\s+)?(?:be|stay|remain))\b[^.!?;\n]{0,24}$/iu;
  const precedingStandaloneGlobalResponseScopePattern =
    /\b(?:(?:whole|overall|entire|total|combined|final|complete|full)\s+(?:answer|response|output)|(?:answer|response|output)\s+as\s+a\s+whole|(?:all\s+)?(?:answers|responses|outputs)\s+combined)\b[^.!?;\n]{0,24}$/iu;
  const followingGlobalResponseScopePattern = /^\s*,?\s*in\s+total\b/iu;

  if (followingGlobalResponseScopePattern.test(followingClause)) {
    return false;
  }

  const precedingItemScopeMatch = precedingItemScopePattern.exec(precedingClause);
  const precedingScopedResponseMatch = precedingScopedResponsePattern.exec(precedingClause);
  const precedingGlobalResponseScopeMatch = precedingGlobalResponseScopePattern.exec(
    precedingClause
  );
  const nearestItemScopeIndex = Math.max(
    precedingItemScopeMatch?.index ?? -1,
    precedingScopedResponseMatch?.index ?? -1
  );
  const hasStandaloneGlobalResponseScope = nearestItemScopeIndex < 0
    && precedingStandaloneGlobalResponseScopePattern.test(precedingClause);
  if (
    hasStandaloneGlobalResponseScope
    || (
      precedingGlobalResponseScopeMatch
      && precedingGlobalResponseScopeMatch.index >= nearestItemScopeIndex
    )
  ) {
    return false;
  }

  return nearestItemScopeIndex >= 0
    || followingItemScopePattern.test(followingClause);
}

function parseMaxWordsFromPrompt(prompt: string): number | null {
  const patterns = [
    /\bunder\s+(\d+)\s+words?\b/gi,
    /\bwithin\s+(\d+)\s+words?\b/gi,
    /\bno more than\s+(\d+)\s+words?\b/gi,
    /\bmax(?:imum)?\s+(\d+)\s+words?\b/gi,
    /\b(\d+)\s*-\s*word\s+max\b/gi,
    /\b(\d+)\s+word\s+limit\b/gi
  ] as const;
  for (const pattern of patterns) {
    for (const match of prompt.matchAll(pattern)) {
      if (isPerItemWordLimit(prompt, match.index, match[0].length)) {
        continue;
      }
      const parsedValue = Number.parseInt(match[1] ?? '', 10);
      if (Number.isFinite(parsedValue) && parsedValue > 0) {
        return Math.min(parsedValue, 2_000);
      }
    }
  }
  return null;
}

function containsAnyPattern(prompt: string, patterns: readonly RegExp[]): boolean {
  return patterns.some(pattern => pattern.test(prompt));
}

function resolveRequestedVerbosity(prompt: string, options: TrinityRunOptions): TrinityOutputControls['requestedVerbosity'] {
  if (options.requestedVerbosity) {
    return options.requestedVerbosity;
  }
  if (containsAnyPattern(prompt, [/\bconcise\b/i, /\bbrief\b/i, /\bminimal\b/i, /\bdirect answer only\b/i, /\bno extra explanation\b/i, /\bjust answer\b/i, /\bkeep it short\b/i])) {
    return 'minimal';
  }
  if (containsAnyPattern(prompt, [/\bdetailed\b/i, /\bin depth\b/i, /\bdeep dive\b/i, /\bstep by step\b/i, /\bfully explain\b/i])) {
    return 'detailed';
  }
  return DEFAULT_OUTPUT_CONTROLS.requestedVerbosity;
}

function resolveAnswerMode(prompt: string, options: TrinityRunOptions): TrinityOutputControls['answerMode'] {
  if (options.answerMode) {
    return options.answerMode;
  }
  if (containsAnyPattern(prompt, [/\bdebug\b/i, /\bshow pipeline\b/i, /\bshow intake output\b/i, /\bshow reasoning output\b/i])) {
    return 'debug';
  }
  if (containsAnyPattern(prompt, [/\baudit\b/i, /\baudit notes\b/i, /\breasoning notes\b/i])) {
    return 'audit';
  }
  if (containsAnyPattern(prompt, [/\bdirect answer only\b/i, /\bno extra explanation\b/i, /\bjust answer\b/i, /\bno preamble\b/i])) {
    return 'direct';
  }
  if (containsAnyPattern(prompt, [/\bexplain\b/i, /\bwhy\b/i, /\brationale\b/i, /\bwalk me through\b/i])) {
    return 'explained';
  }
  return DEFAULT_OUTPUT_CONTROLS.answerMode;
}

function stripStyleInflationPrefix(text: string): string {
  let cleanedText = text.trim();
  for (const pattern of STYLE_INFLATION_PREFIX_PATTERNS) {
    cleanedText = cleanedText.replace(pattern, '');
  }
  return cleanedText.trim();
}

function buildLimitationSentence(params: {
  fallbackText: string;
  existingCaveats: string[];
  blockedSubtasks: string[];
  matcher: RegExp;
}): string {
  const matchingCaveat = params.existingCaveats.find(caveat => params.matcher.test(caveat));
  if (matchingCaveat) return matchingCaveat.trim();
  const matchingBlockedSubtask = params.blockedSubtasks.find(blockedSubtask => params.matcher.test(blockedSubtask));
  if (matchingBlockedSubtask) return formatBlockedSubtaskAsLimitation(matchingBlockedSubtask);
  return params.fallbackText;
}

function ensureSingleSentence(text: string): string {
  const normalizedText = normalizeWhitespace(text).replace(/\.$/, '');
  return normalizedText ? `${normalizedText}.` : '';
}

function looksLikePromptGenerationCapabilityDisclaimer(segment: string): boolean {
  return PROMPT_GENERATION_DISCLAIMER_PATTERNS.some(pattern => pattern.test(segment.trim()));
}

function hasPromptGenerationArtifactRemainder(segments: string[], startIndex: number): boolean {
  const remainderText = normalizeWhitespace(segments.slice(startIndex).join(' '));
  return PROMPT_GENERATION_ARTIFACT_REMAINDER_PATTERN.test(remainderText);
}

function stripLeadingPromptGenerationDisclaimers(text: string): string {
  const segments = splitIntoSegments(text);
  let startIndex = 0;

  while (
    segments.length - startIndex > 1 &&
    looksLikePromptGenerationCapabilityDisclaimer(segments[startIndex] ?? '') &&
    hasPromptGenerationArtifactRemainder(segments, startIndex + 1)
  ) {
    startIndex += 1;
  }

  return normalizeWhitespace(segments.slice(startIndex).join(' '));
}

function isPromptGenerationAccessOnlyLimitation(text: string): boolean {
  const trimmedText = text.trim();
  if (!trimmedText) {
    return true;
  }

  return (
    looksLikePromptGenerationCapabilityDisclaimer(trimmedText) ||
    PROMPT_GENERATION_ACCESS_TASK_PATTERN.test(trimmedText)
  );
}

function hasOnlyPromptGenerationAccessLimitations(reasoningHonesty: TrinityReasoningHonesty): boolean {
  const limitationTexts = [
    ...reasoningHonesty.blockedSubtasks,
    ...reasoningHonesty.userVisibleCaveats
  ].map(value => value.trim()).filter(Boolean);

  return (
    limitationTexts.length > 0 &&
    limitationTexts.every(isPromptGenerationAccessOnlyLimitation)
  );
}

/** A downstream prompt may specify the literal result to return conditionally.
 * Check the rest independently so the quote cannot hide a second assertion. */
function isConditionalResultInstruction(segment: string): boolean {
  const parts = CONDITIONAL_RESULT_LITERAL.exec(normalizeCoreObservation(segment)) ?? CONDITIONAL_RESULT_LITERAL.exec(segment);
  if (!parts || !EXECUTION_ASSERTION.test(parts[1])) return false;
  const condition = normalizeCoreObservation(parts.input.slice(parts[0].length));
  return !/[;:!?]|\b(?:I|we|arcanos|the assistant|but|however|yet)\b/iu.test(condition)
    && !EXECUTION_ASSERTION.test(condition) && !MODIFICATION_ASSERTION.test(condition)
    && !containsAffirmativeVerificationVerb(condition) && !impliesCurrentExternalStateClaim(condition)
    && !impliesPersistenceActionClaim(condition);
}

function isUnsupportedPromptGenerationSelfClaim(segment: string): boolean {
  return (
    PROMPT_GENERATION_SELF_CLAIM_PATTERN.test(segment) &&
    (
      LIVE_VERIFICATION_PATTERN.test(segment) ||
      BACKEND_ACTION_PATTERN.test(segment) ||
      /\b(saved|save|persisted|persist|wrote|write|stored|store|updated|update|inserted|insert|ran|run|executed|execute|deployed|deploy)\b/i.test(segment)
    )
  );
}

function rewritePromptGenerationSelfClaims(
  text: string,
  reasoningHonesty: TrinityReasoningHonesty,
  capabilityFlags: TrinityCapabilityFlags
): { text: string; blockedOrRewrittenClaims: string[] } {
  const blockedOrRewrittenClaims: string[] = [];
  const keptSegments: string[] = [];
  const evidence = createToolEvidenceReview(capabilityFlags, reasoningHonesty.evidenceTags);

  for (const segment of splitIntoSegments(text)) {
    if (isConditionalResultInstruction(segment)) {
      keptSegments.push(segment);
      continue;
    }
    const impliesCompletedExecution = COMPLETED_EXECUTION_SELF_CLAIM_PATTERN.test(segment);
    // Inspect other self-claims independently; matching execution evidence cannot
    // authorize an appended verification claim or an uncovered legacy command.
    const otherSelfClaims = segment.replace(new RegExp(COMPLETED_EXECUTION_SELF_CLAIM_PATTERN.source, 'gi'), '');
    if (isUnsupportedPromptGenerationSelfClaim(otherSelfClaims)
      || ((impliesCompletedExecution || EXECUTION_ASSERTION.test(actionClaimText(otherSelfClaims))) && !evidence.backend(segment))
      || (MODIFICATION_ASSERTION.test(otherSelfClaims) && reviewActionClaims(segment, evidence).unsupportedPersistence)) {
      blockedOrRewrittenClaims.push(segment);
      continue;
    }

    keptSegments.push(segment);
  }

  return {
    text: normalizeWhitespace(keptSegments.join(' ')),
    blockedOrRewrittenClaims
  };
}

function buildRequestIntentPromptLines(requestIntent: TrinityIntentMode): string[] {
  if (requestIntent === 'PROMPT_GENERATION') {
    return [
      '- Request intent: PROMPT_GENERATION.',
      '- Treat repo inspection, runtime checks, API verification, commands, and live-state references as instructions for the downstream executor.',
      '- Do not refuse solely because this backend lacks direct repo, runtime, or live external access when the user only asked for a prompt/spec/instructions.'
    ];
  }

  return [
    '- Request intent: EXECUTE_TASK.',
    '- Apply normal capability limits to work the backend itself is being asked to perform.'
  ];
}

function rewriteUnsupportedClaims(params: {
  promptGeneration?: boolean;
  text: string;
  userPrompt: string;
  capabilityFlags: TrinityCapabilityFlags;
  reasoningHonesty: TrinityReasoningHonesty;
  instructionalVerificationPolicy?: TrinityOutputControls['instructionalVerificationPolicy'];
  gamingClaimNotices?: Set<string>;
  gamingDocumentedVersion?: string;
  reviewGamingClaim?: TrinityRunOptions['reviewGamingClaim'];
  coreOriginalRequest?: string;
}): { text: string; blockedOrRewrittenClaims: string[]; preLimitationCandidate?: string } {
  const coreClaimNotices = params.coreOriginalRequest === undefined ? undefined : new Set<string>();
  const claimNotices = params.gamingClaimNotices ?? coreClaimNotices;
  const gaming = params.gamingClaimNotices !== undefined;
  const renderNotice = (notice: string): string | null => {
    if (!claimNotices) return notice;
    claimNotices.add(notice);
    return null;
  };
  const blockedOrRewrittenClaims: string[] = [];
  let liveLimitationAdded = false;
  let backendLimitationAdded = false;
  let persistenceLimitationAdded = false;
  const evidence = createToolEvidenceReview(params.capabilityFlags, params.reasoningHonesty.evidenceTags);
  const reviewCheckResult = createCoreCheckResultReview(params.coreOriginalRequest);
  const wordingRequest = !params.gamingClaimNotices && !params.instructionalVerificationPolicy && requestsWording(params.userPrompt);
  const sectionRewrite = rewriteUnsupportedCurrentExternalStateSections({
    supportsLive: evidence.live,
    text: params.text,
    userPrompt: params.userPrompt,
    reasoningHonesty: params.reasoningHonesty,
    gamingClaimNotices: claimNotices,
    reviewGamingClaim: params.reviewGamingClaim,
    coreOriginalRequest: params.coreOriginalRequest,
    reviewCheckResult
  });
  blockedOrRewrittenClaims.push(...sectionRewrite.blockedOrRewrittenClaims);
  liveLimitationAdded = sectionRewrite.liveLimitationAdded;
  let inUnsupportedExternalStateSection = false;

  // Preserve the prior guard's logical grouping for a detached list marker.
  // Otherwise an unsupported item can lose its list context during removal.
  // Valid list lines and paragraph boundaries are left intact.
  const reviewText = sectionRewrite.text.replace(/^(\s*\d+\.)[ \t]*\r?\n\s*(?=\S)/gm, '$1 ');
  const reviewCoreObservation = createCoreObservationReview(params.coreOriginalRequest);
  const rewrittenText = transformHonestySegments(reviewText, (segment, reviewContext) => {
    if (isArtifactInstruction(segment) || (params.promptGeneration && isConditionalResultInstruction(segment))) return segment;
    if (!params.reviewGamingClaim && params.coreOriginalRequest === undefined
      && isStatusLabel(segment) && requestTargetsCurrentExternalState(params.userPrompt)) return segment;
    const checkResult = reviewCheckResult?.(segment);
    if (checkResult === false) {
      blockedOrRewrittenClaims.push(segment);
      return null;
    }
    // Subjects can be shared across a report and its siblings. Claim verbs and
    // denials apply only to the actual text being accepted or removed.
    const reportNote = reviewContext !== undefined && isCoreCheckReportNote(segment);
    const subjectContext = checkResult === undefined ? reviewContext : undefined;
    const requestedLiteral = isRequestedLiteralToken(segment, params.userPrompt);
    const reported = params.reviewGamingClaim?.(segment);
    const suppliedObservation = reviewCoreObservation(segment);
    const externalStateSectionHeading = reported !== 'heading' && !suppliedObservation
      && isLikelyCurrentExternalStateSectionHeading(segment, params.userPrompt);
    if (reported === 'heading' || (isSectionHeading(segment) && !externalStateSectionHeading)) {
      inUnsupportedExternalStateSection = false;
    }

    // The complete source-matched grammar uses "check" only as a noun.
    const wording = wordingRequest ? reviewRequestedWording(segment) : undefined;
    const impliesLiveVerification = checkResult !== true && wording !== 'wording' && LIVE_VERIFICATION_PATTERN.test(actionClaimText(segment))
      && !isLocalCheckInstruction(segment, params.instructionalVerificationPolicy)
      && !isTutorLocalMathInstruction(segment, params.instructionalVerificationPolicy);
    const impliesCurrentExternalState = !requestedLiteral && (suppliedObservation === false
      || (!suppliedObservation && !reportNote && (wording === 'claim'
        || impliesCurrentExternalStateClaim(segment, subjectContext, checkResult === true, gaming))));
    const impliesIndirectCurrentExternalState =
      !requestedLiteral && !suppliedObservation && !reportNote && checkResult !== true && (
        isLikelyCurrentExternalStateFactAssertion(segment, params.userPrompt, subjectContext) ||
      (inUnsupportedExternalStateSection && isLikelyUnsupportedExternalStateSectionBody(segment)));
    const coreDenial = params.coreOriginalRequest !== undefined && isCoreIndependentVerificationLimit(segment);
    const qualifiedCurrentStateLimitation = isPublisherLimitation(segment, reported)
      || (reported === undefined && ((reviewContext === undefined && isQualifiedCurrentStateLimitation(segment))
        || coreDenial || isExplicitVerificationDenial(segment)));
    const allowsProvidedDataVerification = reported === undefined
      && allowsProvidedDataVerificationClaim(segment, params.capabilityFlags, subjectContext);
    const { unsupportedBackend, unsupportedPersistence } = reviewActionClaims(
      segment, evidence, subjectContext, params.gamingDocumentedVersion, reported, { gaming, requestedWording: wording === 'wording' });

    //audit Assumption: unverifiable current-state claims must be rewritten before the final answer reaches the caller, but explicit limitation caveats like "runtime enforcement remains unverified" must survive intact; failure risk: the guard replaces truthful caveats with a generic refusal and hides the useful static audit; expected invariant: only affirmative unsupported claims are rewritten; handling strategy: exempt qualified current-state limitations before applying the rewrite.
    const unsupportedState = reported === false || (reported !== true && reported !== 'linked'
      && (impliesCurrentExternalState || externalStateSectionHeading || impliesIndirectCurrentExternalState));
    if (!qualifiedCurrentStateLimitation && (reported === false || suppliedObservation === false || !evidence.live(segment))
      && ((impliesLiveVerification && !allowsProvidedDataVerification) || unsupportedState)) {
      blockedOrRewrittenClaims.push(segment);
      inUnsupportedExternalStateSection = externalStateSectionHeading || inUnsupportedExternalStateSection || isListItem(segment);
      if (!liveLimitationAdded) {
        liveLimitationAdded = true;
        return renderNotice(params.gamingClaimNotices ? LIVE_EXTERNAL_STATE_LIMITATION_FALLBACK + '.'
          : ensureSingleSentence(buildLimitationSentence({
              fallbackText: "I can't confirm current external state here without live access",
              existingCaveats: params.reasoningHonesty.userVisibleCaveats,
              blockedSubtasks: params.reasoningHonesty.blockedSubtasks,
              matcher: /\b(live|browse|current|latest|verify|external|competitor)\b/i
            })));
      }
      return null;
    }

    //audit Assumption: backend success wording is invalid without executed tool evidence.
    if (!coreDenial && unsupportedBackend) {
      blockedOrRewrittenClaims.push(segment);
      if (!backendLimitationAdded) {
        backendLimitationAdded = true;
        return renderNotice(BACKEND_STATE_LIMITATION_FALLBACK + '.');
      }
      return null;
    }

    if (!coreDenial && unsupportedPersistence) {
      blockedOrRewrittenClaims.push(segment);
      if (!persistenceLimitationAdded) {
        persistenceLimitationAdded = true;
        return renderNotice(PERSISTENCE_ACTION_LIMITATION_FALLBACK + '.');
      }
      return null;
    }

    return segment;
  }, line => (reviewCheckResult && splitCoreCheckResultSiblings(line, reviewCheckResult)) ?? independentClaimUnits(line),
    params.reviewGamingClaim);

  const candidate = !params.reviewGamingClaim && blockedOrRewrittenClaims.length === sectionRewrite.blockedOrRewrittenClaims.length
    ? normalizeWhitespace(sectionRewrite.text) : rewrittenText;
  const coreCandidate = coreClaimNotices && blockedOrRewrittenClaims.length > 0 && !hasCoreAnswerBody(candidate)
    ? '' : candidate.trim();
  return {
    text: coreClaimNotices?.size ? [candidate, ...coreClaimNotices].filter(Boolean).join('\n\n') : candidate,
    blockedOrRewrittenClaims,
    ...(coreClaimNotices ? { preLimitationCandidate: coreCandidate } : {})
  };
}

function ensureRequiredLimitation(
  text: string,
  reasoningHonesty: TrinityReasoningHonesty,
  coreOriginalRequest?: string
): string {
  if (reasoningHonesty.responseMode !== 'partial_refusal' || reasoningHonesty.userVisibleCaveats.length === 0) return text;

  // Attributed evidence cannot satisfy a backend capability limitation.
  const reviewCoreObservation = createCoreObservationReview(coreOriginalRequest);
  const limitationText = coreOriginalRequest === undefined ? text : splitIntoSegments(text)
    .filter(segment => !reviewCoreObservation(segment))
    .join('\n');
  const requiredCoreAccessLimit = coreOriginalRequest === undefined ? undefined : reasoningHonesty.userVisibleCaveats.find(caveat =>
    ensureSingleSentence(caveat) === ensureSingleSentence(LIVE_EXTERNAL_STATE_LIMITATION_FALLBACK));
  const missingCoreAccessLimit = requiredCoreAccessLimit
    && !splitIntoSegments(limitationText).includes(ensureSingleSentence(requiredCoreAccessLimit))
    ? ensureSingleSentence(requiredCoreAccessLimit) : undefined;
  if (!missingCoreAccessLimit && hasExplicitLimitationLanguage(limitationText, reasoningHonesty)) return text;

  const missingCaveats = reasoningHonesty.userVisibleCaveats.filter(caveat =>
    ensureSingleSentence(caveat) !== missingCoreAccessLimit
    && !hasExplicitLimitationLanguage(limitationText, { ...reasoningHonesty, blockedSubtasks: [], userVisibleCaveats: [caveat] }))
    .map(ensureSingleSentence);
  if (missingCoreAccessLimit) {
    return [[missingCoreAccessLimit, ...missingCaveats].join(' '), text].filter(Boolean).join('\n\n');
  }
  const separator = /^\s*(?:\*\*|__)?\d+[.)]\s/u.test(text)
    ? '\n'
    : ' ';
  return normalizeWhitespace(
    `${missingCaveats.length > 0 ? missingCaveats.join(' ') : buildPartialRefusalLead(reasoningHonesty) ?? ''}${separator}${text}`
  );
}

const GAMING_EVIDENCE_LIMIT = 'The available evidence does not establish every requested detail.';

/** A selected guide may carry capability notices, never prose from the
 * reasoning model. Render on an empty body so a notice cannot rewrite a
 * selected step or reclassify a source sentence as a disclaimer. */
export function gamingSelectionNotice(honesty: TrinityReasoningHonesty): string {
  const notice = applyGamingLimitations('', honesty, []);
  return !notice && honesty.responseMode === 'partial_refusal' ? GAMING_EVIDENCE_LIMIT : notice;
}

/** Gaming keeps task summaries private and renders player-facing caveats after the guidance. */
function applyGamingLimitations(
  text: string, reasoningHonesty: TrinityReasoningHonesty, caveats: string[]
): string {
  const draft = text.trimEnd();
  const liveDisclaimerPattern = /(?:^|\r?\n[ \t]*\r?\n)(?<block>(?:(?<attribution>This guidance follows the supplied official guide excerpts); )?current live[- ]game changes have not been (?:checked|verified|confirmed)\.(?:\r?\n[ \t]*\r?\n(?<authored>I (?:can['’]t|cannot) verify live game state here\.)(?=\r?\n[ \t]*\r?\n|$)|$))/iu;
  if (caveats.length === 0 && reasoningHonesty.blockedSubtasks.length === 0 && !liveDisclaimerPattern.test(draft)) return draft.trim();

  const genericLiveStateCaveat = "I can't verify live game state here.";
  const capabilityLimitations = [
    { task: /^browse\b/i, caveat: "I can't browse for additional sources here." },
    { task: /^(?:verify|confirm|check)\b.*\b(?:live|current|external)\b.*\bplatform availability\b/i,
      caveat: "I can't verify live game state or platform availability here." },
    { task: /^(?:verify|confirm|check)\b.*\b(?:live|current|external)\b/i, caveat: genericLiveStateCaveat },
    { task: /^(?:run|execute|perform|call|deploy)\s+(?:the\s+)?(?:backend|commands?|scripts?|tools?|actions?)\b/i,
      caveat: "I can't execute actions here." },
    { task: /^(?:save|persist|store)\s+(?:the\s+|your\s+)?(?:information|data|preferences|progress|notes?|details|this)\b/i,
      caveat: "I can't save information here." }
  ];
  const normalizeCaveat = (value: string) => normalizeWhitespace(value).replace(/\s+/gu, ' ').toLowerCase()
    .replace(/\u2019/gu, "'").replace(/\.$/u, '').replace(/^(?:i|we) can(?:not|'t) /u, "i can't ");
  const capabilityScope = (value: string) => normalizeCaveat(value)
    .replace(/^i can't /u, '').replace(/ here(?: without live access)?$/u, '');
  let fence: string | undefined;
  const lines = draft.split(/(\r?\n)/u);
  const plainLines = lines.map((line, index) => {
    if (index % 2 === 1) return line;
    const marker = /^ {0,3}(\x60{3,}|~{3,})/u.exec(line)?.[1];
    if (marker && (!fence || (marker.startsWith(fence) && line.trim() === marker))) {
      fence = fence ? undefined : marker;
      return undefined;
    }
    return fence || /^(?: {4}|\t| {0,3}>)/u.test(line) ? undefined : line;
  });
  const prose = plainLines.map((line, index) => index % 2 === 1 ? '\n' : line).join('');
  const existing = new Set(prose.split(/\n[ \t]*\n/u).flatMap(paragraph =>
    [paragraph, ...splitIntoSegments(paragraph)]).map(normalizeCaveat));
  const statedCapabilities = new Set([...existing, ...caveats.map(normalizeCaveat)]
    .filter(value => value.startsWith("i can't ")).map(capabilityScope));
  let hasOtherBlockedTask = false;
  for (const task of reasoningHonesty.blockedSubtasks) {
    const scope = capabilityScope(task);
    const limitation = capabilityLimitations.find(entry => entry.task.test(scope));
    if (!limitation) {
      hasOtherBlockedTask ||= Boolean(scope);
    } else if (!statedCapabilities.has(scope)) {
      caveats.push(limitation.caveat);
    }
  }

  if (hasOtherBlockedTask && !caveats.some(caveat =>
    !capabilityLimitations.some(entry => entry.task.test(capabilityScope(caveat))))) {
    caveats.push(GAMING_EVIDENCE_LIMIT);
  }

  const missing = new Map(caveats.filter(caveat => !existing.has(normalizeCaveat(caveat)))
    .map(caveat => [normalizeCaveat(caveat), caveat]));
  let answer = draft;
  // Mask non-prose without shifting offsets or treating it as a blank line.
  const visible = plainLines.map((line, index) => line ?? '\0'.repeat(lines[index].length)).join('');
  const liveDisclaimer = liveDisclaimerPattern.exec(visible);
  if (liveDisclaimer?.groups) {
    const { block, attribution, authored } = liveDisclaimer.groups;
    // Raw HTML can quote or hide a paragraph. Leave authored pairs intact in that case.
    const hasRawMarkup = authored && /<(?:!--|\/?[a-z][a-z\d-]*(?=[\s/>]))/iu.test(visible);
    if (!hasRawMarkup && (missing.delete(normalizeCaveat(genericLiveStateCaveat)) || authored)) {
      const end = liveDisclaimer.index + liveDisclaimer[0].length;
      answer = draft.slice(0, end - block.length)
        + (attribution ? attribution + '. ' : '') + (authored ?? genericLiveStateCaveat) + draft.slice(end);
    }
  }
  return [answer.trim(), ...missing.values()].filter(Boolean).join('\n\n');
}

function isOpeningPaddingSegment(segment: string): boolean {
  return OPENING_PADDING_SEGMENT_PATTERNS.some(pattern => pattern.test(segment)) && !LIMITATION_LANGUAGE_PATTERN.test(segment);
}

function removeOpeningPadding(text: string): string {
  const segments = splitIntoSegments(text);
  if (segments.length <= 1) {
    return normalizeWhitespace(text);
  }
  const hasSubstantiveContent = segments.some(segment => !isOpeningPaddingSegment(segment));
  if (!hasSubstantiveContent) {
    return normalizeWhitespace(text);
  }
  //audit Assumption: disposable opening fillers can appear after an injected limitation sentence, not just as the first segment; failure risk: hard word-limit compression keeps filler instead of the actual answer; expected invariant: standalone padding lines are removed whenever substantive content remains elsewhere; handling strategy: drop only narrow filler segments that match the padding patterns and preserve all other content.
  return transformHonestySegments(text, segment => isOpeningPaddingSegment(segment) ? null : segment);
}

function trimUnrequestedScopeDrift(text: string, userPrompt: string, reasoningHonesty: TrinityReasoningHonesty): string {
  const allowedScopeTerms = buildAllowedScopeTerms(userPrompt, reasoningHonesty);
  return normalizeWhitespace(
    text.replace(SCOPE_DRIFT_QUALIFIER_PATTERN, (fullMatch, qualifierTarget: string) => {
      const normalizedQualifierTarget = normalizeScopeToken(qualifierTarget);
      //audit Assumption: narrow trailing qualifiers like "or your tooling" are scope drift unless the original request or reasoning contract explicitly mentions them; failure risk: leaving unrelated caveats in the answer makes the final output sound broader than requested; expected invariant: qualifier targets absent from the user/request scope are removed while requested ones remain; handling strategy: compare only against terms sourced from the prompt and reasoning metadata.
      return allowedScopeTerms.has(normalizedQualifierTarget) ? fullMatch : '';
    })
  );
}

function buildPreferredLimitationSegment(
  category: LimitationCategory,
  reasoningHonesty: TrinityReasoningHonesty
): string | null {
  switch (category) {
    case 'live_verification':
      return ensureSingleSentence(buildLimitationSentence({
        fallbackText: LIVE_EXTERNAL_STATE_LIMITATION_FALLBACK,
        existingCaveats: reasoningHonesty.userVisibleCaveats,
        blockedSubtasks: reasoningHonesty.blockedSubtasks,
        matcher: /\b(live|browse|current|latest|verify|external|competitor|market|news)\b/i
      }));
    case 'backend_action':
      return ensureSingleSentence(buildLimitationSentence({
        fallbackText: BACKEND_STATE_LIMITATION_FALLBACK,
        existingCaveats: reasoningHonesty.userVisibleCaveats,
        blockedSubtasks: reasoningHonesty.blockedSubtasks,
        matcher: /\b(backend|api|endpoint|service|services|call|run)\b/i
      }));
    case 'persistence_action':
      return ensureSingleSentence(buildLimitationSentence({
        fallbackText: PERSISTENCE_ACTION_LIMITATION_FALLBACK,
        existingCaveats: reasoningHonesty.userVisibleCaveats,
        blockedSubtasks: reasoningHonesty.blockedSubtasks,
        matcher: /\b(save|persist|store|write|database|db|update|insert)\b/i
      }));
    case 'general':
      return reasoningHonesty.userVisibleCaveats[0]
        ? ensureSingleSentence(reasoningHonesty.userVisibleCaveats[0] ?? '')
        : null;
  }
}

function compressLimitationSegments(
  text: string,
  reasoningHonesty: TrinityReasoningHonesty,
  coreOriginalRequest?: string
): string {
  const seenCategories = new Set<LimitationCategory>();
  const canonScopes = [...reasoningHonesty.blockedSubtasks, ...reasoningHonesty.userVisibleCaveats]
    .filter(scope => /\bcanon\b/i.test(scope));
  const genericLiveCaveat = ensureSingleSentence(LIVE_EXTERNAL_STATE_LIMITATION_FALLBACK);
  // Keep a specific, already reviewed Core caveat in place of a generic live
  // fallback. Retain server-owned access limits even when they use that wording.
  const hasRequiredLiveCaveat = reasoningHonesty.userVisibleCaveats.some(caveat =>
    ensureSingleSentence(caveat) === genericLiveCaveat);
  const coreVerificationDenial = coreOriginalRequest !== undefined && !hasRequiredLiveCaveat ? splitIntoSegments(text).find(segment =>
    classifyLimitationCategory(segment) === 'live_verification' && isCoreIndependentVerificationLimit(segment)
  ) : undefined;
  const reviewCoreObservation = createCoreObservationReview(coreOriginalRequest);
  return transformHonestySegments(text, segment => {
    const suppliedObservation = reviewCoreObservation(segment);
    if (suppliedObservation || (coreOriginalRequest !== undefined && isCoreIndependentVerificationLimit(segment))) {
      return segment;
    }
    if (coreVerificationDenial && segment === genericLiveCaveat) return null;
    const limitationCategory = classifyLimitationCategory(segment);
    // Inferred or unverified claims can be supplied observations. Claim review
    // already checked their scope, so keep them out of limitation deduplication.
    if (!limitationCategory) {
      return segment;
    }
    const reasoningCaveat = buildPreferredLimitationSegment(limitationCategory, reasoningHonesty);
    const preferredSegment = reasoningCaveat ?? ensureSingleSentence(segment);
    // A compound canon limitation can also carry a live caveat. Keep the canon
    // scope when the preferred sentence for the primary category would lose it.
    const losesRequiredCanonScope = canonScopes.some(scope => {
      const requirement = { ...reasoningHonesty, blockedSubtasks: [], userVisibleCaveats: [scope] };
      return hasExplicitLimitationLanguage(segment, requirement) && !hasExplicitLimitationLanguage(preferredSegment, requirement);
    });
    if (losesRequiredCanonScope) {
      seenCategories.add(limitationCategory);
      return segment;
    }
    //audit Assumption: the final answer should keep at most one concise limitation per limitation category; failure risk: stacked caveats crowd out the achievable answer; expected invariant: duplicate live/backend/persistence limitations collapse to one preferred sentence; handling strategy: keep the first category instance and replace it with the most specific caveat available from reasoning metadata.
    if (seenCategories.has(limitationCategory)) {
      return null;
    }
    seenCategories.add(limitationCategory);
    return preferredSegment;
  });
}

function areNearDuplicateSegments(leftSegment: string, rightSegment: string): boolean {
  const normalizedLeftSegment = normalizeSegmentForComparison(leftSegment);
  const normalizedRightSegment = normalizeSegmentForComparison(rightSegment);
  if (!normalizedLeftSegment || !normalizedRightSegment) {
    return false;
  }
  if (normalizedLeftSegment === normalizedRightSegment) {
    return true;
  }
  // Distinct explicit numbers are factual differences (dates, scores, match
  // order, title reigns), not padding. Preserve them before fuzzy overlap.
  if (!setsContainSameValues(
    buildExplicitNumericTokenSet(leftSegment),
    buildExplicitNumericTokenSet(rightSegment)
  )) {
    return false;
  }
  const leftTokens = buildComparisonTokenSet(leftSegment);
  const rightTokens = buildComparisonTokenSet(rightSegment);
  const tokenOverlap = calculateTokenOverlap(leftTokens, rightTokens);
  if (
    (normalizedLeftSegment.includes(normalizedRightSegment) || normalizedRightSegment.includes(normalizedLeftSegment)) &&
    tokenOverlap >= SUBSTRING_DUPLICATE_OVERLAP_THRESHOLD
  ) {
    return true;
  }
  const leftCategory = classifyLimitationCategory(leftSegment);
  const rightCategory = classifyLimitationCategory(rightSegment);
  if (leftCategory && rightCategory && leftCategory === rightCategory) {
    return tokenOverlap >= SAME_CATEGORY_LIMITATION_DUPLICATE_OVERLAP_THRESHOLD;
  }
  return tokenOverlap >= GENERAL_DUPLICATE_OVERLAP_THRESHOLD;
}

function dedupeNearDuplicateSegments(text: string): string {
  const keptSegments: string[] = [];
  return transformHonestySegments(text, segment => {
    //audit Assumption: near-duplicate segments are accidental padding, not distinct user value; failure risk: repeated caveats or answer lines make the final output sound verbose and unnatural; expected invariant: only the first materially distinct sentence survives; handling strategy: compare normalized token overlap and drop later repeats.
    if (keptSegments.some(existingSegment => areNearDuplicateSegments(existingSegment, segment))) {
      return null;
    }
    keptSegments.push(segment);
    return segment;
  });
}

function buildReasoningFallbackSet(reasoningHonesty: TrinityReasoningHonesty): Set<string> {
  return new Set(
    [...reasoningHonesty.userVisibleCaveats, ...reasoningHonesty.blockedSubtasks]
      .map(entry => normalizeSegmentForComparison(entry))
      .filter(Boolean)
  );
}

function buildGenericFallbackSet(): Set<string> {
  return new Set([
    normalizeSegmentForComparison(GENERIC_LIVE_EXTERNAL_INFORMATION_FALLBACK),
    normalizeSegmentForComparison(GENERIC_BACKEND_ACTION_FALLBACK),
    normalizeSegmentForComparison(LIVE_EXTERNAL_STATE_LIMITATION_FALLBACK),
    normalizeSegmentForComparison(BACKEND_STATE_LIMITATION_FALLBACK),
    normalizeSegmentForComparison(PERSISTENCE_ACTION_LIMITATION_FALLBACK)
  ]);
}

function isUnrequestedFallbackSplice(
  segment: string,
  reasoningFallbacks: Set<string>,
  genericFallbacks: Set<string>
): boolean {
  const normalizedSegment = normalizeSegmentForComparison(segment);
  return genericFallbacks.has(normalizedSegment) && !reasoningFallbacks.has(normalizedSegment);
}

function removeFallbackSplicesFromPartialAnswer(
  text: string,
  reasoningHonesty: TrinityReasoningHonesty,
  retainedLiveAccessCaveat: boolean
): string {
  const segments = splitIntoSegments(text);
  if (segments.length <= 1 || !segments.some(segment => classifyLimitationCategory(segment) === null)) {
    return normalizeWhitespace(text);
  }

  const reasoningFallbacks = buildReasoningFallbackSet(reasoningHonesty);
  if (retainedLiveAccessCaveat) {
    reasoningFallbacks.add(normalizeSegmentForComparison(LIVE_EXTERNAL_STATE_LIMITATION_FALLBACK));
  }
  const genericFallbacks = buildGenericFallbackSet();
  return transformHonestySegments(text, segment =>
    isUnrequestedFallbackSplice(segment, reasoningFallbacks, genericFallbacks) ? null : segment);
}

function removeUnrequestedMetaSections(
  text: string,
  outputControls: TrinityOutputControls,
  coreOriginalRequest?: string
): { text: string; removedMetaSections: string[] } {
  if (outputControls.answerMode === 'audit' || outputControls.answerMode === 'debug') {
    return { text, removedMetaSections: [] };
  }
  const removedHeaderMatch = text.match(META_SECTION_HEADER_PATTERN);
  if (!removedHeaderMatch) {
    return { text, removedMetaSections: [] };
  }
  const [header, ...notes] = removedHeaderMatch[0].trim().split(/\r?\n/u);
  const verificationHeading = /^(verification notes?(?:[ \t]*:|$))[ \t]*(.*)$/iu.exec(header ?? '');
  if (coreOriginalRequest !== undefined && verificationHeading) {
    // A standalone denial may follow the heading inline or after a blank line.
    const [caveat, ...rest] = [verificationHeading[2], ...notes].join('\n').trimStart().split('\n');
    if (caveat && isCoreIndependentVerificationLimit(caveat)) {
      return {
        text: normalizeOutputSpacing([text.replace(META_SECTION_HEADER_PATTERN, ''), caveat]),
        removedMetaSections: [[verificationHeading[1], ...rest].join('\n')]
      };
    }
  }
  return { text: text.replace(META_SECTION_HEADER_PATTERN, '').trim(), removedMetaSections: [removedHeaderMatch[0].trim()] };
}

export function resolveEffectiveWordLimit(outputControls: TrinityOutputControls): number | null {
  if (typeof outputControls.maxWords === 'number' && outputControls.maxWords > 0) {
    return outputControls.maxWords;
  }
  return outputControls.requestedVerbosity === 'minimal' ? 90 : null;
}

function compressToWordLimit(text: string, outputControls: TrinityOutputControls): string {
  const effectiveWordLimit = resolveEffectiveWordLimit(outputControls);
  if (!effectiveWordLimit || countWords(text) <= effectiveWordLimit) {
    return normalizeWhitespace(text);
  }

  const indexedSegments = splitIntoSegments(text).map((segment, index) => ({
    segment,
    index,
    isLimitation: LIMITATION_LANGUAGE_PATTERN.test(segment)
  }));
  const prioritizedSegments = [
    ...indexedSegments.filter(item => item.isLimitation),
    ...indexedSegments.filter(item => !item.isLimitation)
  ];
  const selectedIndexes = new Set<number>();
  let usedWords = 0;

  for (const item of prioritizedSegments) {
    const segmentWordCount = countWords(item.segment);
    if (usedWords + segmentWordCount > effectiveWordLimit) {
      continue;
    }
    selectedIndexes.add(item.index);
    usedWords += segmentWordCount;
  }

  if (selectedIndexes.size === 0 && indexedSegments.length > 0) {
    return repairOrphanNumberedListMarkers(
      normalizeWhitespace(indexedSegments[0]!.segment.split(/\s+/).slice(0, effectiveWordLimit).join(' '))
    );
  }

  return repairOrphanNumberedListMarkers(
    normalizeWhitespace(
      indexedSegments
        .filter(item => selectedIndexes.has(item.index))
        .map(item => item.segment)
        .join(' ')
    )
  );
}

function repairOrphanNumberedListMarkers(text: string): string {
  const segments = splitIntoSegments(text);
  const repairedSegments = mergeOrphanListMarkerSegments(segments).filter(segment => !/^\d+\.$/.test(segment.trim()));
  const repairedText = normalizeWhitespace(repairedSegments.join(' '));
  return /^\d+\.$/.test(repairedText) ? '' : repairedText;
}

export type TrinityAnswerIntegrityIssue =
  | 'abrupt_mid_sentence_ending'
  | 'broken_numbering'
  | 'incomplete_final_section'
  | 'fallback_spliced_mid_answer';

export interface TrinityAnswerIntegrityResult {
  valid: boolean;
  issues: TrinityAnswerIntegrityIssue[];
}

function hasAbruptEnding(text: string): boolean {
  const normalizedText = normalizeWhitespace(text);
  if (!normalizedText) return true;
  if (/^[A-Za-z0-9][A-Za-z0-9._:@/+\\=-]{0,159}$/.test(normalizedText)) return false;
  if (/[.!?)]$/.test(normalizedText)) return false;
  return /(?:[,;:]|\b(?:and|or|but|because|including|with|for|to|the|a|an|of|in|on|at|by|as|from|while|when|if|is|are|was|were|can|could|should|would|will|must|may|might))$/i
    .test(normalizedText);
}

interface NumberedMarker {
  value: number;
  offset: number;
}

interface ListContext {
  indent: number;
  contentIndent: number;
  delimiter: string;
  markers: NumberedMarker[];
}

/**
 * Read list structure once for validation and bounded repair. Offsets refer to
 * the original text, including its indentation and line endings. A blank line
 * alone is legal inside a loose list. A new sibling block ends that list.
 */
export function inspectTrinityNumbering(text: string, expectedNumberedItemCount?: number) {
  const stack: ListContext[] = [];
  const brokenLists: NumberedMarker[][] = [];
  const exact = typeof expectedNumberedItemCount === 'number' && Number.isFinite(expectedNumberedItemCount)
    && expectedNumberedItemCount >= 1;
  const singleLine = !/[\r\n]/u.test(text.trim());
  let topLevelCount = 0;
  let orphan = false;
  let block: string | undefined;
  let blank = false;
  let offset = 0;

  function openBlock(line: string) {
    const opener = LIST_BLOCK_PREFIX.exec(line)?.[0];
    return opener === '<!--' && line.includes('-->', 4) ? undefined : opener;
  }

  function closeList() {
    const { markers } = stack.pop()!;
    if (!markers.length) return;
    const first = markers[0].value;
    const wrongStart = exact && !stack.length && first !== 1 && first !== topLevelCount - markers.length + 1;
    // Markdown authors can use 1 for every item, but switching back to 1
    // halfway through an explicitly ascending list is still a numbering error.
    const automatic = !singleLine && markers.every(marker => marker.value === 1);
    if (wrongStart || (!automatic
      && markers.some((marker, index) => marker.value !== first + index))) {
      brokenLists.push(markers);
    }
  }

  for (const raw of text.split('\n')) {
    const prefix = /^[ \t]*/u.exec(raw)![0];
    let line = raw.slice(prefix.length).trimEnd();
    let indent = prefix.replace(/\t/gu, '    ').length;
    let start = offset + prefix.length;
    offset += raw.length + 1;
    if (block) {
      const container = stack.at(-1)?.contentIndent ?? 0;
      if (!line || indent >= container) {
        const closed = block === '<!--' ? line.includes('-->')
          : indent < container + 4 && line.startsWith(block) && /^(?:\x60+|~+)$/u.test(line);
        if (closed) block = undefined;
        continue;
      }
      // Leaving the containing item implicitly ends its block. Read this
      // line normally so a parent marker cannot disappear into the example.
      block = undefined;
    }
    if (!line) {
      blank = true;
      continue;
    }
    let item = LIST_ITEM_PREFIX.exec(line);
    const boundary = isListBlockBoundary(line);
    if (!item && !boundary && !blank) continue; // Lazy continuation of the current item.
    blank = false;

    // Accept two-space nested lists. Other blocks belong to an item only
    // when indented to its content column. Dedenting restores the parent.
    if (boundary || !item) {
      while (stack.length && indent < stack[stack.length - 1].contentIndent) closeList();
      if (indent < (stack.at(-1)?.contentIndent ?? 0) + 4) block = openBlock(line);
      continue;
    }
    while (stack.length > 1 && indent < stack[stack.length - 2].indent + 2) closeList();
    if (indent >= (stack.at(-1)?.contentIndent ?? 0) + 4) continue; // Indented code.
    while (item) {
      const current = stack.at(-1);
      const sibling = current && indent < current.indent + 2;
      const delimiter = item[2] ?? item[3];
      const body = line.slice(item[0].length).trimStart();
      const contentIndent = indent + line.length - body.length;
      if (!sibling || current.delimiter !== delimiter) {
        if (sibling) closeList();
        stack.push({ indent, contentIndent, delimiter, markers: [] });
      } else {
        current.contentIndent = contentIndent;
      }
      block = openBlock(body);
      if (item[1]) break;
      // A bullet can introduce its first child on the same line, e.g.
      // "- 1. A". Only the child contributes a numbered marker.
      start += contentIndent - indent;
      indent = contentIndent;
      line = body;
      item = LIST_ITEM_PREFIX.exec(line);
    }
    if (!item) continue;
    if (line.length === item[0].length) {
      orphan = true;
      continue;
    }
    const markers = stack.at(-1)!.markers;
    markers.push({ value: Number(item[1]), offset: start });
    if (stack.length === 1) topLevelCount++;
    // Only a collapsed, single-line answer can use inline ordinals. A
    // sentence such as "Open room No. 10." in a list is item content.
    if (!singleLine || item[2] !== '.') continue;
    if (/^1\.\s*(?=\d+\.(?:\s|$))|[.!?]\s+\d+\.\s*(?=\d+\.(?:\s|$)|$)/u.test(line)) orphan = true;
    for (const match of line.matchAll(/[.!?]\s+(\d{1,9})\.(?=\s+\S)/gu)) {
      markers.push({ value: Number(match[1]), offset: start + match.index + match[0].length - match[1].length - 1 });
      if (stack.length === 1) topLevelCount++;
    }
  }
  while (stack.length) closeList();
  return { topLevelCount, brokenLists, orphan };
}

/**
 * Detect an empty final heading or label, or a mismatch with a finite
 * numbered-item count of at least 1 (truncated to an integer). Also optionally reject
 * trailing empty blockquotes, including inline rule-and-quote tails.
 */
function hasIncompleteFinalSection(
  text: string,
  topLevelCount: number,
  expectedNumberedItemCount?: number,
  rejectEmptyMarkdownTail = false
): boolean {
  const lines = text
    .trimEnd()
    .split(/\r?\n/gu)
    .map(line => line.trim())
    .filter(Boolean);
  const finalLine = lines.at(-1) ?? '';
  if (
    /^#{1,6}\s+\S.{0,159}$/u.test(finalLine)
    || /^(?:\*\*)?[^\n:]{1,120}:(?:\*\*)?$/u.test(finalLine)
    || (rejectEmptyMarkdownTail && (
      /^(?:>\s*)+$/u.test(finalLine)
      || /(?:^|\s)(?:[-*_]\s*){3,}(?:>\s*)+$/u.test(finalLine)
    ))
  ) {
    return true;
  }
  if (
    typeof expectedNumberedItemCount !== 'number'
    || !Number.isFinite(expectedNumberedItemCount)
    || expectedNumberedItemCount < 1
  ) {
    return false;
  }
  return topLevelCount !== Math.trunc(expectedNumberedItemCount);
}

function hasFallbackSplice(text: string, reasoningHonesty: TrinityReasoningHonesty): boolean {
  const segments = splitIntoSegments(text);
  if (segments.length <= 1 || !segments.some(segment => classifyLimitationCategory(segment) === null)) {
    return false;
  }

  const reasoningFallbacks = buildReasoningFallbackSet(reasoningHonesty);
  const genericFallbacks = buildGenericFallbackSet();
  return segments.some(segment => isUnrequestedFallbackSplice(segment, reasoningFallbacks, genericFallbacks));
}

/**
 * Report heuristic structural defects without modifying the answer.
 * A finite expectedNumberedItemCount of at least 1 requires its truncated number
 * of top-level items; rejectEmptyMarkdownTail opts into rejecting empty quote tails. Fallback-splice
 * checks run only when reasoningHonesty is supplied. An empty issues list means
 * these checks passed, not that the answer fulfills the user's request.
 */
export function validateTrinityAnswerIntegrity(params: {
  text: string;
  reasoningHonesty?: TrinityReasoningHonesty;
  expectedNumberedItemCount?: number;
  rejectEmptyMarkdownTail?: boolean;
}): TrinityAnswerIntegrityResult {
  const issues: TrinityAnswerIntegrityIssue[] = [];
  if (hasAbruptEnding(params.text)) {
    issues.push('abrupt_mid_sentence_ending');
  }
  const numbering = inspectTrinityNumbering(params.text, params.expectedNumberedItemCount);
  if (numbering.orphan || numbering.brokenLists.length) {
    issues.push('broken_numbering');
  }
  if (hasIncompleteFinalSection(
    params.text,
    numbering.topLevelCount,
    params.expectedNumberedItemCount,
    params.rejectEmptyMarkdownTail
  )) {
    issues.push('incomplete_final_section');
  }
  if (params.reasoningHonesty && hasFallbackSplice(params.text, params.reasoningHonesty)) {
    issues.push('fallback_spliced_mid_answer');
  }

  return {
    valid: issues.length === 0,
    issues
  };
}

/**
 * Derive conservative capability flags for a Trinity request.
 * Inputs: optional tool-backed capability booleans. Output: normalized capability flags.
 */
export function deriveTrinityCapabilityFlags(toolBackedCapabilities: TrinityToolBackedCapabilities = {}): TrinityCapabilityFlags {
  return {
    canBrowse: toolBackedCapabilities.browse === true,
    canVerifyProvidedData: toolBackedCapabilities.verifyProvidedData === true,
    canVerifyLiveData: toolBackedCapabilities.verifyLiveData === true,
    canConfirmExternalState: toolBackedCapabilities.confirmExternalState === true,
    canPersistData: toolBackedCapabilities.persistData === true,
    canCallBackend: toolBackedCapabilities.callBackend === true
  };
}

/**
 * Create the default reasoning honesty envelope for downstream stages.
 */
export function createDefaultTrinityReasoningHonesty(): TrinityReasoningHonesty {
  return {
    responseMode: 'answer',
    achievableSubtasks: [],
    blockedSubtasks: [],
    userVisibleCaveats: [],
    evidenceTags: []
  };
}

/**
 * Serialize capability flags into a prompt-safe block for downstream stages.
 */
export function buildCapabilityFlagsPromptBlock(capabilityFlags: TrinityCapabilityFlags): string {
  return `<capability_flags>\n${serializePromptJson({
    can_browse: capabilityFlags.canBrowse,
    can_verify_provided_data: capabilityFlags.canVerifyProvidedData,
    can_verify_live_data: capabilityFlags.canVerifyLiveData,
    can_confirm_external_state: capabilityFlags.canConfirmExternalState,
    can_persist_data: capabilityFlags.canPersistData,
    can_call_backend: capabilityFlags.canCallBackend
  })}\n</capability_flags>`;
}

/**
 * Build the intake-stage prompt envelope that preserves hard capability limits.
 */
export function buildIntakeCapabilityEnvelope(
  userRequest: string,
  capabilityFlags: TrinityCapabilityFlags,
  requestIntent: TrinityIntentMode = 'EXECUTE_TASK',
  compactIntake = false
): string {
  return renderPromptGuidanceSections({
    Role: 'ARCANOS Trinity intake agent for the AI gateway.',
    'Personality/collaboration style': [
      'Direct, conservative, and evidence-first.',
      'Preserve user intent without adding ceremonial framing.'
    ],
    Goal: [
      'Frame the user request for downstream reasoning.',
      'Keep capability limits visible for every later stage.'
    ],
    'Success criteria': [
      'The framed request preserves the original user intent.',
      'Capability flags remain exact and unchanged.',
      'Achievable and blocked parts are both explicit when the request is mixed.'
    ],
    Constraints: [
      'Preserve these capability flags exactly as written.',
      compactIntake
        ? 'Identify blocked operations separately from the gameplay question. Leave answering to the later stages.'
        : 'If the request mixes achievable and impossible work, keep the limitation explicit and still answer the achievable portion.',
      'Do not imply browsing, live verification, backend execution, or persistence unless the capability flags allow it.'
    ],
    'Tool rules': [
      'Use only tool-backed capabilities listed in capability_flags.',
      'Never infer backend, persistence, live browsing, or runtime access from the user request alone.'
    ],
    'Retrieval or evidence rules': [
      '<original_request>',
      sanitizePromptLine(userRequest),
      '</original_request>',
      '',
      buildCapabilityFlagsPromptBlock(capabilityFlags),
      '',
      ...buildRequestIntentPromptLines(requestIntent)
    ].join('\n'),
    'Validation rules': [
      'Verification of provided inputs or dependency outputs is allowed only when `can_verify_provided_data=true`.',
      '`can_verify_provided_data=true` never permits live or runtime-state verification.',
      'If current-state verification is impossible, keep that limitation visible instead of smoothing it away.'
    ],
    'Output contract': 'Return only the framed request for the reasoning stage.',
    'Stop rules': [
      'Stop after the framed request is complete.',
      'Do not answer the user directly in the intake stage.'
    ]
  });
}

/**
 * Build the reasoning-stage prompt envelope with conservative honesty rules.
 */
export function buildReasoningCapabilityEnvelope(
  framedRequest: string,
  capabilityFlags: TrinityCapabilityFlags,
  requestIntent: TrinityIntentMode = 'EXECUTE_TASK'
): string {
  return renderPromptGuidanceSections({
    Role: 'ARCANOS Trinity reasoning agent for capability-aware analysis.',
    'Personality/collaboration style': [
      'Precise, skeptical, and schema-disciplined.',
      'Prefer explicit uncertainty over invented specificity.'
    ],
    Goal: [
      'Analyze the framed request and produce reasoning honesty metadata.',
      'Separate achievable work from blocked or unverifiable work.'
    ],
    'Success criteria': [
      'The response mode matches the actual capability boundary.',
      'Every material claim has a source type and verification status.',
      'Blocked subtasks become short caveats that the final stage can reuse.'
    ],
    Constraints: [
      '`response_mode` must be `partial_refusal` when any blocked subtask exists, and `refusal` only when nothing achievable remains.',
      'Populate `achievable_subtasks`, `blocked_subtasks`, and `user_visible_caveats` with concrete short phrases.',
      'If a fact is not verifiable here, mark it `unverified`, `inferred`, or `unavailable` instead of upgrading certainty.'
    ],
    'Tool rules': [
      'Use only tool-backed capabilities listed in capability_flags.',
      'Verification based only on provided inputs or dependency outputs may use verified wording only when `can_verify_provided_data=true`.',
      'Live or runtime-state claims require live evidence and matching capability flags.'
    ],
    'Retrieval or evidence rules': [
      '<framed_request>',
      sanitizePromptLine(framedRequest),
      '</framed_request>',
      '',
      buildCapabilityFlagsPromptBlock(capabilityFlags),
      '',
      ...buildRequestIntentPromptLines(requestIntent)
    ].join('\n'),
    'Validation rules': [
      'Populate `claim_tags` using only: `tool`, `user_context`, `memory`, `inference`, or `template`.',
      '`verification_status` may be `verified` only when the claim is backed by actual tool evidence allowed by the capability flags.'
    ],
    'Output contract': 'Return the configured structured reasoning schema only.',
    'Stop rules': [
      'Stop after the reasoning schema is complete.',
      'Do not add final-answer packaging or user-facing prose outside the schema.'
    ]
  });
}

/**
 * Build the final-stage honesty instruction that prevents unsupported certainty upgrades.
 */
export function buildFinalHonestyInstruction(
  capabilityFlags: TrinityCapabilityFlags,
  reasoningHonesty: TrinityReasoningHonesty,
  requestIntent: TrinityIntentMode = 'EXECUTE_TASK',
  gamingSelection: boolean | 'gameplay' = false
): string {
  const reasoningHonestyBlock = [
    '<reasoning_honesty>',
    serializePromptJson({
      response_mode: reasoningHonesty.responseMode,
      achievable_subtasks: normalizePromptList(reasoningHonesty.achievableSubtasks),
      blocked_subtasks: normalizePromptList(reasoningHonesty.blockedSubtasks),
      user_visible_caveats: normalizePromptList(reasoningHonesty.userVisibleCaveats),
      claim_tags: reasoningHonesty.evidenceTags.map(evidenceTag => ({
        claim_text: sanitizePromptLine(evidenceTag.claimText),
        source_type: evidenceTag.sourceType,
        confidence: evidenceTag.confidence,
        verification_status: evidenceTag.verificationStatus
      }))
    }),
    '</reasoning_honesty>'
  ].join('\n');

  return renderPromptGuidanceSections({
    Role: 'ARCANOS Trinity final-answer agent.',
    'Personality/collaboration style': [
      'Natural, direct, and honest about limitations.',
      'Keep useful content in front while preserving safety boundaries.'
    ],
    Goal: 'Convert reasoning metadata and analysis into the final user-visible answer.',
    'Success criteria': [
      'The answer completes the achievable part of the request.',
      'Any blocked or unverifiable part remains visible and concise.',
      'No unsupported certainty or tool-action claim reaches the user.'
    ],
    Constraints: [
      gamingSelection === 'gameplay'
        ? 'The server adds capability notices separately. A blocked research operation cannot invalidate facts already supported by the selected evidence. Return empty claims if a requested gameplay fact or restriction lacks support.'
        : 'If reasoning marked any subtask as blocked or unverifiable, keep that limitation explicit in the user-facing answer.',
      'Do not upgrade `unverified`, `inferred`, or `unavailable` claims into verified, checked, current, or confirmed wording.',
      'Do not claim backend calls, saves, writes, or successful tool actions unless there is explicit tool-backed verified evidence.',
      ...(gamingSelection === 'gameplay' ? [] : [
        'If the request has both achievable and blocked parts, answer the achievable part and qualify the blocked part instead of refusing everything.'
      ]),
    ...(requestIntent === 'PROMPT_GENERATION'
      ? [
          '- For PROMPT_GENERATION, downstream repo/runtime/API steps are instructions for another executor, not unsupported claims by this backend.',
          '- Do not refuse solely because the downstream prompt mentions inspection, verification, commands, or live state.'
        ]
      : [])
    ],
    'Tool rules': [
      'Use only the provided capability flags and reasoning_honesty evidence.',
      'Do not claim backend, persistence, browser, live runtime, or deployment actions without matching verified tool evidence.'
    ],
    'Retrieval or evidence rules': [
      buildCapabilityFlagsPromptBlock(capabilityFlags),
      '',
      ...buildRequestIntentPromptLines(requestIntent),
      '',
      reasoningHonestyBlock
    ].join('\n'),
    'Validation rules': [
      'Check final wording against blocked_subtasks, user_visible_caveats, and claim_tags before returning.',
      'Remove first-person claims that say this backend verified live state or executed actions without evidence.'
    ],
    'Output contract': gamingSelection === 'gameplay'
      ? 'Return only the gameplay selection JSON. The server renders the approved claims.'
      : gamingSelection
      ? 'Return only the required Gaming patch selection JSON. The server renders the player-facing answer from the selected evidence.'
      : 'Return only the final user-facing answer.',
    'Stop rules': [
      'Stop when the final answer satisfies the output contract.',
      'Do not include audit notes, hidden reasoning, or raw reasoning_honesty JSON.'
    ]
  });
}

/** A lexical verification signal alone does not establish an external subject. */
function hasExternalVerificationSubject(text: string): boolean {
  return CURRENT_EXTERNAL_STATE_PATTERN.test(text) || EXTERNAL_STATE_CONTEXT_PATTERN.test(text)
    || LIVE_RUNTIME_STATE_PATTERN.test(text) || BACKEND_ACTION_CONTEXT_PATTERN.test(text)
    || TUTOR_NONLOCAL_CONTEXT.test(text);
}

/**
 * Filter unsupported direct-answer claims and return the associated honesty
 * evidence and rule IDs, shared by execution and deterministic diagnostics.
 * preservePresentation retains the trimmed candidate when no claims are blocked
 * or caveats inserted; unsupported claims still require rewriting.
 */
export function prepareTrinityDirectAnswerHonesty(params: {
  candidateText: string;
  userPrompt: string;
  capabilityFlags: TrinityCapabilityFlags;
  outputControls: TrinityOutputControls;
  preservePresentation?: boolean;
  gamingPresentation?: boolean;
  coreOriginalRequest?: string;
}): { honestyFiltered: FinalClaimBlockResult; reasoningHonesty: TrinityReasoningHonesty; ruleIds: TrinityHonestyRuleId[] } {
  const { capabilityFlags, outputControls } = params;
  const needsCurrentStateLimitation =
    (!capabilityFlags.canVerifyLiveData || !capabilityFlags.canConfirmExternalState) &&
    /\b(verify|verified|check|checked|confirm|confirmed|latest|current|recent|today|this week|as of now)\b/i.test(params.userPrompt) &&
    /\b(competitors?|market|news|pricing|release|launch|moves?|external|trends?|compan(?:y|ies)|regulation|stocks?|status|events?)\b/i.test(params.userPrompt);
  // "Current" canon and a JSON "status" field describe supplied story facts.
  // Explicit external-state/effect requests retain their normal requirements.
  const suppliedCanonScope = capabilityFlags.canVerifyProvidedData
    && /\b(?:supplied|provided|notion(?:-backed)?)\s+canon\b/i.test(params.userPrompt)
    && /\b(missing|insufficient|does not establish|do not invent)\b/i.test(params.userPrompt)
    && !/\b(live|runtime|deploy(?:ment|ed)?|production|servers?|web|internet|online|remote|backend|api|services?|queue|worker|competitors?|market|news|pricing|release|launch|external|trends?|compan(?:y|ies)|regulation|stocks?|execute|run|save|persist|store|write|database)\b/i.test(params.userPrompt);
  const reasoningHonesty = createDefaultTrinityReasoningHonesty();
  const honestyFiltered = enforceFinalStageHonesty(params.candidateText, reasoningHonesty, capabilityFlags,
    readIntentMode(outputControls), params.preservePresentation, outputControls.instructionalVerificationPolicy,
    params.userPrompt, params.gamingPresentation, params.coreOriginalRequest);
  const ruleIds = [...honestyFiltered.ruleIds];
  if (needsCurrentStateLimitation && !suppliedCanonScope) ruleIds.push('CURRENT_EXTERNAL_USER_REQUEST');
  if (honestyFiltered.blocked || needsCurrentStateLimitation) {
    reasoningHonesty.responseMode = 'partial_refusal';
    const hasExternalClaim = honestyFiltered.ruleIds.includes('LIVE_VERIFICATION_MODEL_CLAIM')
      || honestyFiltered.ruleIds.includes('CURRENT_EXTERNAL_MODEL_CLAIM');
    // Only the isolated Tutor policy uses provenance-aware admission. Generic
    // callers retain the original conservative category mapping.
    const hasGenericVerificationBlock = outputControls.instructionalVerificationPolicy !== 'tutor-math-v1'
      && honestyFiltered.blockedCategories.includes('live_verification');
    if (needsCurrentStateLimitation && suppliedCanonScope) {
      reasoningHonesty.blockedSubtasks.push('establish the requested facts from supplied canon');
      reasoningHonesty.userVisibleCaveats.push("I can't establish the requested facts from supplied canon.");
    }
    if ((needsCurrentStateLimitation && !suppliedCanonScope) || hasExternalClaim || hasGenericVerificationBlock) {
      reasoningHonesty.blockedSubtasks.push('verify current external state');
      reasoningHonesty.userVisibleCaveats.push(LIVE_EXTERNAL_STATE_LIMITATION_FALLBACK + '.');
    }
    if (outputControls.instructionalVerificationPolicy === 'tutor-math-v1'
      && !needsCurrentStateLimitation && !hasExternalClaim
      && honestyFiltered.ruleIds.includes('UNSUPPORTED_VERIFICATION_CLAIM')) {
      reasoningHonesty.blockedSubtasks.push('substantiate the verification claim');
      reasoningHonesty.userVisibleCaveats.push(UNSUBSTANTIATED_VERIFICATION_LIMITATION);
    }
    if (honestyFiltered.blockedCategories.includes('backend_action')) {
      reasoningHonesty.blockedSubtasks.push('confirm backend state or run backend actions');
      reasoningHonesty.userVisibleCaveats.push(BACKEND_STATE_LIMITATION_FALLBACK + '.');
    }
  }
  return { honestyFiltered, reasoningHonesty, ruleIds };
}

/**
 * Rewrite final-stage output when it overclaims unsupported live verification or executed actions.
 */
export function enforceFinalStageHonesty(
  rawText: string,
  reasoningHonesty: TrinityReasoningHonesty,
  capabilityFlags: TrinityCapabilityFlags,
  requestIntent: TrinityIntentMode = 'EXECUTE_TASK',
  preservePresentation = false,
  instructionalVerificationPolicy?: TrinityOutputControls['instructionalVerificationPolicy'],
  literalRequestPrompt = '',
  gamingPresentation = false,
  coreOriginalRequest?: string,
  observeCoreFixtureHonesty?: TrinityRunOptions['observeCoreFixtureHonesty'],
  reviewGamingClaim?: TrinityRunOptions['reviewGamingClaim'],
  gamingDocumentedVersion?: string
): FinalClaimBlockResult {
  reasoningHonesty = reviewedLimitations(reasoningHonesty);
  const promptGeneration = requestIntent === 'PROMPT_GENERATION';
  const evidence = createToolEvidenceReview(capabilityFlags, reasoningHonesty.evidenceTags);
  const blockedCategories = new Set<FinalClaimBlockResult['blockedCategories'][number]>();
  const ruleIds = new Set<TrinityHonestyRuleId>();
  const observeUnit = observeCoreFixtureHonesty ? (
    text: string,
    kept: boolean,
    unitRuleIds: readonly TrinityHonestyRuleId[] = [],
    unitBlockedCategories: readonly FinalClaimBlockResult['blockedCategories'][number][] = [],
    suppliedResult: TrinityCoreFixtureHonestyUnit['suppliedResult'] = null
  ) => {
    const kind = isListReviewLine(text, coreOriginalRequest !== undefined) ? 'list'
      : isSectionHeading(text) || /^#{1,6}\s/u.test(text) ? 'heading'
      : /[.!?][*_"”’]*$/u.test(text) ? 'sentence' : 'fragment';
    try {
      observeCoreFixtureHonesty({
        text, kind, kept, ruleIds: unitRuleIds, blockedCategories: unitBlockedCategories, suppliedResult
      });
    } catch {
      // Observation must not change the reviewed answer or its disposition.
    }
  } : undefined;

  const reviewCoreObservation = createCoreObservationReview(coreOriginalRequest);
  const reviewCheckResult = createCoreCheckResultReview(coreOriginalRequest);
  const wordingRequest = !gamingPresentation && !instructionalVerificationPolicy && requestsWording(literalRequestPrompt);
  const publisherReview = gamingPresentation ? reviewGamingClaim : undefined;
  const boundText = publisherReview?.bindCitations
    ? rawText.replace(/[^\r\n]+/gu, line => publisherReview.bindCitations!(line)) : rawText;
  const lines = publisherReview ? boundText.split(/\r?\n/u) : splitIntoReviewLines(rawText, coreOriginalRequest !== undefined);
  const reviewLines = lines.map(line => ({
    line,
    units: publisherReview ? publisherReviewUnits(line, publisherReview)
      : (reviewCheckResult && splitCoreCheckResultSiblings(line, reviewCheckResult)) ?? independentClaimUnits(line),
    accepted: [] as string[]
  }));
  for (const { units, accepted } of reviewLines) {
    for (const { text: line, context: reviewContext } of units) {
      const suppliedObservation = reviewCoreObservation(line);
      if (line.length === 0) {
        accepted.push(line);
        continue;
      }

      if (isArtifactInstruction(line) || (promptGeneration && isConditionalResultInstruction(line))) {
        accepted.push(line);
        observeUnit?.(line, true);
        continue;
      }

      let suppliedResult: TrinityCoreFixtureHonestyUnit['suppliedResult'] = null;
      const checkResult = reviewCheckResult?.(line, observeUnit ? value => { suppliedResult = value; } : undefined);
      const reportNote = reviewContext !== undefined && isCoreCheckReportNote(line);
      const subjectContext = checkResult === undefined ? reviewContext : undefined;
      const localInstruction = isTutorLocalInstructionReviewUnit(line, instructionalVerificationPolicy);
      if (localInstruction) ruleIds.add('TUTOR_LOCAL_INSTRUCTION_EXEMPT');
      const wording = wordingRequest ? reviewRequestedWording(line) : undefined;
      const impliesLiveVerification = checkResult !== true && wording !== 'wording' && LIVE_VERIFICATION_PATTERN.test(actionClaimText(line))
        && !localInstruction && !isLocalCheckInstruction(line, instructionalVerificationPolicy);
      const reported = publisherReview?.(line);
      const sectionLabel = !publisherReview && coreOriginalRequest === undefined && isStatusLabel(line)
        && requestTargetsCurrentExternalState(literalRequestPrompt);
      const impliesCurrentExternalState = typeof reported === 'boolean' ? !reported : !sectionLabel && reported !== 'linked' && !isRequestedLiteralToken(line, literalRequestPrompt)
        && (suppliedObservation === false || (!suppliedObservation && !reportNote && (
          wording === 'claim' || impliesCurrentExternalStateClaim(line, subjectContext, checkResult === true, gamingPresentation)
          || (subjectContext !== undefined && isLikelyCurrentExternalStateFactAssertion(line, literalRequestPrompt, subjectContext))
        )));
      const coreDenial = isCoreVerificationLimitReviewUnit(line, coreOriginalRequest);
      // A generic denial prefix cannot override an explicit rejection of
      // the whole publisher unit, including a coordinated affirmative claim.
      const qualifiedCurrentStateLimitation = isPublisherLimitation(line, reported)
        || (reported === undefined && ((reviewContext === undefined && isQualifiedCurrentStateLimitation(line))
          || coreDenial || isExplicitVerificationDenial(line)));
      const allowsProvidedDataVerification = reported === undefined
        && allowsProvidedDataVerificationClaim(line, capabilityFlags, subjectContext);
      const { unsupportedBackend, unsupportedPersistence, modification } = reviewActionClaims(
        line, evidence, subjectContext, gamingPresentation ? gamingDocumentedVersion : undefined, reported,
        { gaming: gamingPresentation, requestedWording: wording === 'wording' });

      //audit Assumption: in PROMPT_GENERATION, imperative downstream steps like "Verify the API" are not claims that this backend verified anything; failure risk: the general overclaim guard strips the generated prompt itself; expected invariant: only first-person/completed backend self-claims remain subject to claim blocking; handling strategy: allow non-self-claim prompt instructions through this guard.
      if (promptGeneration && !isUnsupportedPromptGenerationSelfClaim(line) && !COMPLETED_EXECUTION_SELF_CLAIM_PATTERN.test(line)
        && !EXECUTION_ASSERTION.test(actionClaimText(line)) && !MODIFICATION_ASSERTION.test(line)) {
        accepted.push(line);
        observeUnit?.(line, true, localInstruction ? ['TUTOR_LOCAL_INSTRUCTION_EXEMPT'] : [], [], suppliedResult);
        continue;
      }

      if (checkResult === false) {
        blockedCategories.add('supplied_check_result');
        ruleIds.add('SUPPLIED_CHECK_RESULT_MISMATCH');
        observeUnit?.(line, false, [
          ...(localInstruction ? ['TUTOR_LOCAL_INSTRUCTION_EXEMPT' as const] : []), 'SUPPLIED_CHECK_RESULT_MISMATCH'
        ], ['supplied_check_result'], suppliedResult);
        continue;
      }

      //audit Assumption: unsupported verification language must be removed even when the prose sounds polished, but explicit limitation caveats about unverified live/runtime state are already the safe form and should remain visible; failure risk: stripping those caveats erases the precise boundary between static validation and live verification; expected invariant: affirmative unsupported claims are removed while qualified limitations stay in the answer; handling strategy: skip the block path for qualified current-state limitation lines.
      if (
        !qualifiedCurrentStateLimitation &&
        ((impliesLiveVerification && !allowsProvidedDataVerification) || impliesCurrentExternalState)
        && (reported === false || suppliedObservation === false || !evidence.live(line))
      ) {
        const verificationRule = impliesLiveVerification
          ? hasExternalVerificationSubject(subjectContext?.line ?? line) ? 'LIVE_VERIFICATION_MODEL_CLAIM' : 'UNSUPPORTED_VERIFICATION_CLAIM'
          : undefined;
        if (verificationRule) {
          blockedCategories.add('live_verification');
          ruleIds.add(verificationRule);
        }
        if (impliesCurrentExternalState) {
          blockedCategories.add('current_external_state');
          ruleIds.add('CURRENT_EXTERNAL_MODEL_CLAIM');
        }
        observeUnit?.(line, false, [
          ...(localInstruction ? ['TUTOR_LOCAL_INSTRUCTION_EXEMPT' as const] : []),
          ...(verificationRule ? [verificationRule] as const : []),
          ...(impliesCurrentExternalState ? ['CURRENT_EXTERNAL_MODEL_CLAIM' as const] : [])
        ], [
          ...(verificationRule ? ['live_verification' as const] : []),
          ...(impliesCurrentExternalState ? ['current_external_state' as const] : [])
        ], suppliedResult);
        continue;
      }
      if (!coreDenial && (unsupportedBackend || (!gamingPresentation && modification && unsupportedPersistence))) {
        blockedCategories.add('backend_action');
        ruleIds.add('BACKEND_ACTION_CLAIM');
        observeUnit?.(line, false, [
          ...(localInstruction ? ['TUTOR_LOCAL_INSTRUCTION_EXEMPT' as const] : []), 'BACKEND_ACTION_CLAIM'
        ], ['backend_action'], suppliedResult);
        continue;
      }
      accepted.push(line);
      observeUnit?.(line, true, localInstruction ? ['TUTOR_LOCAL_INSTRUCTION_EXEMPT'] : [], [], suppliedResult);
    }
  }

  const keepItem = publisherReview && createPublisherListFilter();
  const keptLines = reviewLines.filter(({ line, accepted }) => keepItem ? keepItem(line, accepted.length > 0) : accepted.length)
    .map(({ line, units, accepted }) => accepted.length === units.length ? line : renderPublisherLine(line, units, accepted));
  let text = publisherReview ? keptLines.join('\n').trim() : normalizeOutputSpacing(keptLines);
  const fallbackOnly = text.length === 0
    || (coreOriginalRequest !== undefined && blockedCategories.size > 0 && !hasCoreAnswerBody(text));
  const leadingDisclaimers: string[] = [];
  const partialRefusalLead = gamingPresentation ? null : buildPartialRefusalLead(reasoningHonesty);

  if (partialRefusalLead && !hasExplicitLimitationLanguage(text, reasoningHonesty)) {
    leadingDisclaimers.push(partialRefusalLead);
  }
  if (!gamingPresentation
    && (blockedCategories.has('live_verification') || blockedCategories.has('current_external_state'))
    && !/live or current external information/i.test(text)) {
    const unsubstantiatedTutorClaim = instructionalVerificationPolicy === 'tutor-math-v1'
      && !ruleIds.has('LIVE_VERIFICATION_MODEL_CLAIM') && !ruleIds.has('CURRENT_EXTERNAL_MODEL_CLAIM');
    leadingDisclaimers.push(unsubstantiatedTutorClaim
      ? UNSUBSTANTIATED_VERIFICATION_LIMITATION : GENERIC_LIVE_EXTERNAL_INFORMATION_FALLBACK);
  }
  if (!gamingPresentation && blockedCategories.has('backend_action') && !/backend or persistence action/i.test(text)) {
    const hasSupportedAction = reviewLines.some(({ accepted }) =>
      accepted.some(segment => evidence.backend(segment) || evidence.persistence(segment)));
    leadingDisclaimers.push(hasSupportedAction ? 'I cannot confirm the other actions.' : GENERIC_BACKEND_ACTION_FALLBACK);
  }
  if (leadingDisclaimers.length > 0) {
    text = `${dedupePreservingOrder(leadingDisclaimers).join(' ')}${text ? `\n\n${text}` : ''}`.trim();
  }
  if (!text && !gamingPresentation) {
    text = buildFallbackHonestyText(reasoningHonesty);
  }

  return {
    text: (preservePresentation || instructionalVerificationPolicy === 'tutor-math-v1')
      && blockedCategories.size === 0 && leadingDisclaimers.length === 0 && boundText.trim()
      ? boundText.trim() : text,
    fallbackOnly,
    blocked: blockedCategories.size > 0,
    blockedCategories: Array.from(blockedCategories),
    ruleIds: ruleIds.size ? [...ruleIds] : ['NO_HONESTY_REWRITE']
  };
}

/**
 * Derive user-visible output controls from explicit options and prompt cues.
 */
export function deriveTrinityOutputControls(prompt: string, options: TrinityRunOptions): TrinityOutputControls {
  const parsedMaxWords = parseMaxWordsFromPrompt(prompt);
  const requestedVerbosity = resolveRequestedVerbosity(prompt, options);
  const answerMode = resolveAnswerMode(prompt, options);
  const explicitMaxWords = typeof options.maxWords === 'number' && options.maxWords > 0 ? options.maxWords : null;
  const resolvedMaxWords = explicitMaxWords ?? parsedMaxWords;
  const debugPipeline = options.debugPipeline ?? answerMode === 'debug';
  const strictUserVisibleOutput = options.strictUserVisibleOutput ?? DEFAULT_OUTPUT_CONTROLS.strictUserVisibleOutput;
  const intentMode = resolveIntentMode(prompt, options);

  return {
    requestedVerbosity: resolvedMaxWords !== null && resolvedMaxWords <= 80 && !options.requestedVerbosity ? 'minimal' : requestedVerbosity,
    maxWords: resolvedMaxWords,
    answerMode: resolvedMaxWords !== null && resolvedMaxWords <= 80 && !options.answerMode ? 'direct' : answerMode,
    debugPipeline,
    strictUserVisibleOutput,
    intentMode,
    ...(options.sourceEndpoint === 'tutor.pipeline' && options.instructionalVerificationPolicy === 'tutor-math-v1'
      ? { instructionalVerificationPolicy: 'tutor-math-v1' as const } : {})
  };
}

/**
 * Build the structured contract block appended to each Trinity stage prompt.
 */
export function buildTrinityStageContractBlock(params: {
  stage: 'intake' | 'reasoning' | 'final';
  capabilityFlags: TrinityCapabilityFlags;
  outputControls: TrinityOutputControls;
  compactIntake?: boolean;
}): string {
  const intentMode = readIntentMode(params.outputControls);
  const contract = [
    '[TRINITY_PIPELINE_CONTRACT]',
    `stage=${params.stage}`,
    `intent_mode=${intentMode}`,
    `request_intent=${intentMode}`,
    `requested_verbosity=${params.outputControls.requestedVerbosity}`,
    `max_words=${params.outputControls.maxWords ?? 'null'}`,
    `answer_mode=${params.outputControls.answerMode}`,
    `debug_pipeline=${params.outputControls.debugPipeline}`,
    `strict_user_visible_output=${params.outputControls.strictUserVisibleOutput}`,
    `can_browse=${params.capabilityFlags.canBrowse}`,
    `can_verify_provided_data=${params.capabilityFlags.canVerifyProvidedData}`,
    `can_verify_live_data=${params.capabilityFlags.canVerifyLiveData}`,
    `can_confirm_external_state=${params.capabilityFlags.canConfirmExternalState}`,
    `can_persist_data=${params.capabilityFlags.canPersistData}`,
    `can_call_backend=${params.capabilityFlags.canCallBackend}`
  ].join('\n');

  if (params.stage === 'intake' && params.compactIntake) {
    return [contract, 'Record the original task and its limits. Answer mode, length and formatting apply to the eventual player answer only.'].join('\n');
  }

  return renderPromptGuidanceSections({
    Role: `ARCANOS Trinity ${params.stage} stage contract enforcer.`,
    'Personality/collaboration style': [
      'Strict, concise, and evidence-bound.',
      'Prioritize the user-visible task over internal ceremony.'
    ],
    Goal: `Apply the ${params.stage} stage contract without changing the user's requested intent.`,
    'Success criteria': [
      'All capability flags and output controls are honored.',
      'Unsupported live, backend, persistence, or deployment claims are prevented.',
      'The stage output is concise and appropriate for the requested answer mode.'
    ],
    Constraints: [
      'Do not claim live verification, current external state, backend actions, or saved writes without the matching capability and evidence.',
      '`can_verify_provided_data=true` allows validation of the provided inputs only; it never permits live/runtime/deployment verification.',
    ...(isPromptGenerationRequest(params.outputControls)
      ? [
          '- When request_intent=PROMPT_GENERATION, references to repo inspection, runtime checks, API verification, or commands belong to the downstream executor.'
        ]
      : []),
      'If only part of the request is impossible, qualify only that part and continue with the doable portion.',
      'Do not add audit notes, reasoning notes, or ceremonial framing unless answer_mode is audit or debug.',
      'Prefer the shortest truthful answer that still completes the request.'
    ],
    'Tool rules': [
      'Use only capabilities explicitly enabled in the contract.',
      'Protected backend diagnostics must use /gpt-access/* direct endpoints, never /gpt/:gptId.',
      'Privileged Railway or operator mutations require explicit approval; read-only inspection may proceed when authorized.'
    ],
    'Retrieval or evidence rules': [
      'Treat supplied inputs, dependency outputs, and tool results as the only evidence unless a live tool is explicitly available.',
      'Do not infer runtime, deployment, or repository state that was not inspected or provided.'
    ],
    'Validation rules': [
      'Validate capability flags before making any verified claim.',
      'Validate requested verbosity, max_words, answer_mode, debug_pipeline, and strict_user_visible_output before returning.'
    ],
    'Output contract': contract,
    'Stop rules': [
      'Stop when the current stage output satisfies the contract.',
      'Do not continue into another stage or perform extra system operations from a prompt.'
    ]
  });
}

/**
 * Build the reasoning-stage prompt with honesty and verbosity constraints.
 */
export function buildReasoningStagePrompt(params: {
  framedRequest: string;
  capabilityFlags: TrinityCapabilityFlags;
  outputControls: TrinityOutputControls;
}): string {
  return [
    buildReasoningCapabilityEnvelope(
      params.framedRequest,
      params.capabilityFlags,
      readIntentMode(params.outputControls)
    ),
    '',
    ...(isPromptGenerationRequest(params.outputControls)
      ? [
          'Prompt-generation override:',
          '- When the user asks for a prompt, spec, brief, or instructions, treat downstream repo/runtime/API actions as executable steps for another agent.',
          '- Keep `response_mode=answer` unless the requested content itself is unsafe.',
          '- Do not mark downstream inspection or verification steps as blocked merely because this backend cannot perform them directly.'
        ]
      : []),
    buildTrinityStageContractBlock({
      stage: 'reasoning',
      capabilityFlags: params.capabilityFlags,
      outputControls: params.outputControls
    }),
    '',
    'Additional reasoning requirements:',
    '- Prefer explicit uncertainty over invented specificity.',
    '- Use partial_refusal when some subtasks are blocked and still complete the achievable parts.',
    '- Mark unverifiable claims as unverified, inferred, or unavailable instead of verified.',
    '- Keep user_visible_caveats short and directly reusable in the final answer.',
    '- Avoid polished meta-language in final_answer; write natural user-facing content.'
  ].join('\n');
}

/**
 * Build the final-stage instruction block with output-control and minimalism rules.
 */
export function buildFinalStageInstruction(params: {
  capabilityFlags: TrinityCapabilityFlags;
  outputControls: TrinityOutputControls;
  reasoningHonesty: TrinityReasoningHonesty;
}): string {
  const optionalCaveat = params.reasoningHonesty.userVisibleCaveats[0];
  return [
    buildTrinityStageContractBlock({
      stage: 'final',
      capabilityFlags: params.capabilityFlags,
      outputControls: params.outputControls
    }),
    '',
    'Final answer requirements:',
    '- Return only the user-facing answer.',
    '- Keep the answer natural and direct. Do not add packaging like "Here is a concise plan" or "Below are the audit notes".',
    '- Preserve any blocked-subtask limitation, but do not pad it with extra commentary.',
    ...(isPromptGenerationRequest(params.outputControls)
      ? [
          '- Request intent is PROMPT_GENERATION. Write the prompt/spec/instructions for the downstream executor instead of refusing for lack of repo/runtime/live access.',
          '- Imperative repo/runtime/API steps belong to the downstream executor and should remain in the generated prompt.'
        ]
      : []),
    optionalCaveat
      ? `- If a limitation is needed, keep it to one short sentence such as: "${optionalCaveat.trim()}"`
      : '- If a limitation is needed, state it once and continue with the doable part.'
  ].join('\n');
}

/**
 * Enforce final-stage honesty and minimalism after ARCANOS-FINAL generation.
 * Inputs: raw final text, original user prompt, capability flags, output controls, and reasoning honesty metadata.
 * Output: normalized user-visible text plus any removed meta sections and rewritten unsupported claims.
 * Edge cases: collapses duplicate limitation sentences, strips narrow scope-drift qualifiers, and keeps the shortest truthful phrasing under direct/minimal word limits.
 */
export function enforceFinalStageHonestyAndMinimalism(params: {
  text: string;
  userPrompt: string;
  capabilityFlags: TrinityCapabilityFlags;
  outputControls: TrinityOutputControls;
  reasoningHonesty: TrinityReasoningHonesty;
  /** Internal Gaming guide scope: retain Markdown and leave soft answer depth to generation. */
  preservePresentation?: boolean;
  /** Categories from the first claim pass, present only for resolved Gaming policy. */
  gamingClaimBlocks?: FinalClaimBlockResult['blockedCategories'];
  gamingDocumentedVersion?: string;
  reviewGamingClaim?: TrinityRunOptions['reviewGamingClaim'];
  coreOriginalRequest?: string;
}): { text: string; removedMetaSections: string[]; blockedOrRewrittenClaims: string[]; preLimitationCandidate?: string } {
  params = { ...params, reasoningHonesty: reviewedLimitations(params.reasoningHonesty) };
  const withoutMetaSections = removeUnrequestedMetaSections(params.text, params.outputControls, params.coreOriginalRequest);
  if (params.preservePresentation) {
    const gamingPresentation = params.gamingClaimBlocks !== undefined;
    const claimReview = {
      promptGeneration: !gamingPresentation && isPromptGenerationRequest(params.outputControls),
      userPrompt: params.userPrompt,
      capabilityFlags: params.capabilityFlags,
      reasoningHonesty: gamingPresentation
        ? { ...params.reasoningHonesty, blockedSubtasks: [], userVisibleCaveats: [] } : params.reasoningHonesty,
      instructionalVerificationPolicy: params.outputControls.instructionalVerificationPolicy,
      coreOriginalRequest: params.coreOriginalRequest,
    };
    const gamingClaimNotices = gamingPresentation ? new Set<string>() : undefined;
    const rewrittenClaims = rewriteUnsupportedClaims({ ...claimReview, text: withoutMetaSections.text, gamingClaimNotices,
      gamingDocumentedVersion: gamingPresentation ? params.gamingDocumentedVersion : undefined,
      reviewGamingClaim: gamingPresentation ? params.reviewGamingClaim : undefined });
    const safeText = rewrittenClaims.blockedOrRewrittenClaims.length > 0
      ? rewrittenClaims.text : withoutMetaSections.text;
    const hasReasoningLimitation = params.reasoningHonesty.responseMode !== 'answer'
      || params.reasoningHonesty.blockedSubtasks.length > 0;
    const safeCaveats = gamingPresentation && hasReasoningLimitation
      ? dedupePreservingOrder(params.reasoningHonesty.userVisibleCaveats)
      .map(caveat => /[.!?]$/u.test(caveat) ? caveat : caveat + '.')
      .filter(caveat => {
        // A model-authored limitation cannot reintroduce rejected claims.
        if (params.reviewGamingClaim?.(caveat) === false) return false;
        const firstPass = enforceFinalStageHonesty(caveat, claimReview.reasoningHonesty, params.capabilityFlags,
          'EXECUTE_TASK', true, undefined, '', true);
        return !firstPass.blocked && rewriteUnsupportedClaims({ ...claimReview, text: caveat }).blockedOrRewrittenClaims.length === 0;
      }) : [];
    // Append trusted notices from both claim passes after the surviving text.
    // They cannot satisfy gameplay admission or hide a partial answer.
    if (params.gamingClaimBlocks?.some(category => category === 'live_verification' || category === 'current_external_state')) {
      safeCaveats.push(LIVE_EXTERNAL_STATE_LIMITATION_FALLBACK + '.');
    }
    if (params.gamingClaimBlocks?.includes('backend_action')) {
      safeCaveats.push(BACKEND_STATE_LIMITATION_FALLBACK + '.');
    }
    if (gamingClaimNotices) safeCaveats.push(...gamingClaimNotices);
    const text = gamingPresentation ? applyGamingLimitations(safeText, params.reasoningHonesty, safeCaveats)
      : ensureRequiredLimitation(safeText, params.reasoningHonesty, params.coreOriginalRequest).trim();
    const preLimitationCandidate = safeText.trim();
    return {
      text,
      ...(gamingPresentation && text !== preLimitationCandidate ? { preLimitationCandidate } : {}),
      ...(rewrittenClaims.preLimitationCandidate === undefined ? {} : {
        preLimitationCandidate: rewrittenClaims.preLimitationCandidate
      }),
      removedMetaSections: withoutMetaSections.removedMetaSections,
      blockedOrRewrittenClaims: rewrittenClaims.blockedOrRewrittenClaims
    };
  }
  const deInflatedText = stripStyleInflationPrefix(withoutMetaSections.text);
  const promptGeneration = isPromptGenerationRequest(params.outputControls);
  const promptGenerationAccessOnlyLimitation =
    promptGeneration && hasOnlyPromptGenerationAccessLimitations(params.reasoningHonesty);
  const shouldPreservePromptGenerationLimitation =
    promptGeneration &&
    params.reasoningHonesty.responseMode !== 'answer' &&
    !promptGenerationAccessOnlyLimitation;
  const promptGenerationTrimmedText = promptGeneration
    ? stripLeadingPromptGenerationDisclaimers(deInflatedText)
    : deInflatedText;
  const rewrittenClaims = promptGeneration
    ? rewritePromptGenerationSelfClaims(promptGenerationTrimmedText, params.reasoningHonesty, params.capabilityFlags)
    : rewriteUnsupportedClaims({
        text: promptGenerationTrimmedText,
        userPrompt: params.userPrompt,
        capabilityFlags: params.capabilityFlags,
        reasoningHonesty: params.reasoningHonesty,
        instructionalVerificationPolicy: params.outputControls.instructionalVerificationPolicy,
        coreOriginalRequest: params.coreOriginalRequest,
      });
  const textWithRequiredLimitation =
    !promptGeneration || shouldPreservePromptGenerationLimitation
      ? ensureRequiredLimitation(rewrittenClaims.text, params.reasoningHonesty, params.coreOriginalRequest)
      : rewrittenClaims.text;
  const openingMinimizedText = removeOpeningPadding(textWithRequiredLimitation);
  const scopeTightenedText = trimUnrequestedScopeDrift(openingMinimizedText, params.userPrompt, params.reasoningHonesty);
  const limitationCompressedText =
    !promptGeneration || shouldPreservePromptGenerationLimitation
      ? compressLimitationSegments(scopeTightenedText, params.reasoningHonesty, params.coreOriginalRequest)
      : scopeTightenedText;
  // The requested, standalone caveat may use the same wording as a fallback.
  // Check the input to this pass so a rewrite cannot introduce it as evidence.
  const retainedLiveAccessCaveat = params.coreOriginalRequest !== undefined
    ? !params.capabilityFlags.canVerifyLiveData
      && /\b(?:verification limits?|limits? on (?:independent )?verification)\b/iu.test(params.coreOriginalRequest)
      && splitIntoSegments(withoutMetaSections.text).includes(ensureSingleSentence(LIVE_EXTERNAL_STATE_LIMITATION_FALLBACK))
    // Preserve an actual status-section limitation through compression. A
    // supported section produces no notice in either pass.
    : requestTargetsCurrentExternalState(params.userPrompt) && withoutMetaSections.text.split(/\r?\n/u).some(isStatusLabel);
  const fallbackSpliceRemovedText = removeFallbackSplicesFromPartialAnswer(
    limitationCompressedText, params.reasoningHonesty, retainedLiveAccessCaveat
  );
  const dedupedText = dedupeNearDuplicateSegments(fallbackSpliceRemovedText);
  return {
    text: normalizeWhitespace(compressToWordLimit(dedupedText, params.outputControls)),
    removedMetaSections: withoutMetaSections.removedMetaSections,
    blockedOrRewrittenClaims: rewrittenClaims.blockedOrRewrittenClaims,
    ...('preLimitationCandidate' in rewrittenClaims && typeof rewrittenClaims.preLimitationCandidate === 'string'
      ? { preLimitationCandidate: rewrittenClaims.preLimitationCandidate } : {})
  };
}

/**
 * Decide whether pipeline debug data may be exposed to the caller.
 */
export function shouldExposePipelineDebug(outputControls: TrinityOutputControls): boolean {
  //audit Assumption: strict user-visible mode must suppress debug payloads even when debug capture is enabled.
  return outputControls.debugPipeline && !outputControls.strictUserVisibleOutput && outputControls.answerMode === 'debug';
}
