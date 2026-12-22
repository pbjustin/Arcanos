import { GAMING_EVIDENCE_UNIT_POLICY_VERSION, type GamingEvidenceExtractionInput,
  type GamingEvidenceUnit, type GamingStructureDiagnostics } from '@shared/gaming/gamingEvidenceUnits.js';
import { filterGamingDocumentInstructions, stripGamingHtmlTags } from './gamingDocumentExtraction.js';
import { extractGamingHtmlEvidence, GAMING_SOURCE_USE_RESTRICTION, placeGamingText,
  type GamingHtmlEvidenceExtractionResult, type GamingHtmlLocalTopicReference, type GamingReadingLayout } from './gamingHtmlEvidence.js';
import { extractGamingJsonEvidence } from './gamingJsonEvidence.js';
import { markGamingEvidenceUnitConflicts } from '@shared/gaming/gamingStructuralEvidence.js';
import { normalizeGamingDocumentInstructionCharacters, normalizeGamingDocumentTextBlocks,
  type GamingArticleScope } from '@shared/gaming/gamingDocumentTextNormalization.js';

const normalize = (value: string) => normalizeGamingDocumentInstructionCharacters(value).replace(/\s+/gu, ' ').trim();
/** The instruction filter's comparison view keeps the shared block line breaks. */
const blocks = (value: string) => normalizeGamingDocumentTextBlocks(normalizeGamingDocumentInstructionCharacters(value));

/** One accepted response; no network, query, model or publisher trust enters extraction. */
export function extractGamingDocumentEvidence(input: GamingEvidenceExtractionInput & {
  receivedBytes?: number; acceptedBytes?: number; declaredBytes?: number; reading?: GamingReadingLayout;
}): { units: GamingEvidenceUnit[]; proseBody: string; instructionFiltered: boolean;
  /** Text taken out of the prose that no whole record shows, for a reading of the evidence only. See placeGamingText. */
  readingUnits?: GamingEvidenceUnit[];
  sourceUseRestricted: boolean; diagnostics: GamingStructureDiagnostics;
  applicabilityUnverified?: true;
  articleDates?: GamingHtmlEvidenceExtractionResult['articleDates'];
  articlePreviewNotice?: string;
  originalArticleScope?: GamingArticleScope;
  articleScopeAssertions?: string[];
  articleScopeHeading?: string;
  articleScopeUnverified?: true;
  localTopicReferences?: GamingHtmlLocalTopicReference[] } {
  const startedAt = Date.now();
  const json = extractGamingJsonEvidence(input);
  const html = extractGamingHtmlEvidence(input, json.embeddedRows);
  const subreasons = [...new Set([...html.subreasons, ...json.subreasons])]
    .filter(reason => reason !== 'no_supported_structured_records' || !html.units.length && !json.units.length).slice(0, 16);
  if (!input.body.trim()) subreasons.push('empty_response');
  const units: GamingEvidenceUnit[] = [];
  const seen = new Set<string>();
  let outputChars = 0;
  let instructionFiltered = subreasons.some(reason => ['source_instruction_filtered', 'source_instructions_rejected',
    'instruction_or_sensitive_content_filtered'].includes(reason));
  // Plain-text acquisition has the same document-wide security boundary as
  // HTML. Inspect the accepted response before downstream context truncation.
  if (input.contentType === 'text/plain' && filterGamingDocumentInstructions(input.body) !== blocks(input.body)) {
    instructionFiltered = true;
    subreasons.push('source_instruction_filtered');
  }
  let capped = false;
  const accessChallenge = subreasons.includes('access_challenge');
  for (const unit of markGamingEvidenceUnitConflicts(accessChallenge ? [] : [...html.units, ...json.units])) {
    // Labels/qualifiers and source values are checked together. Never turn a removed
    // instruction-bearing qualifier into an apparently complete affirmative record.
    if (filterGamingDocumentInstructions(unit.text) !== blocks(unit.text)) {
      instructionFiltered = true;
      continue;
    }
    const identity = JSON.stringify({ fields: unit.fields, context: unit.context, provenance: unit.provenance });
    if (seen.has(identity)) continue;
    if (units.length >= 2048 || outputChars + unit.text.length > 1_000_000) { capped = true; break; }
    seen.add(identity);
    units.push(unit);
    outputChars += unit.text.length;
  }
  if (capped && !subreasons.includes('extraction_budget_exhausted')) subreasons.push('extraction_budget_exhausted');
  // Inert JSON-only content is never indexed by falling back to its entire state blob.
  const proseBody = input.contentType === 'application/json' ? '' : html.proseBody ?? input.body;
  const sourceUseRestricted = html.sourceUseRestricted === true
    || [...json.units.map(unit => unit.text), ...(json.embeddedRows ?? []).flatMap(({ rows }) => rows)].some(value => GAMING_SOURCE_USE_RESTRICTION.test(normalize(value)))
    || GAMING_SOURCE_USE_RESTRICTION.test(stripGamingHtmlTags(input.body));
  // A budget on the data inside of a page says nothing about the text that the page prints. It marks the document where records were
  // made of that data, since one that is missing could contradict them, and where the page prints nothing else.
  const besideText = input.reading !== undefined && html.printsText === true && !json.units.length;
  const truncated = html.truncated || capped || json.truncated && !besideText;
  // Whole records that contradict each other prove nothing by their fields. The reading is shown them side by side.
  const contradicting = units.filter(unit => unit.integrity.reasons.join() === 'contradictory_structural_records');
  const readingUnits = accessChallenge || !input.reading ? [] : [...(html.readingUnits ?? []), ...(contradicting.length ? placeGamingText([{
    rows: contradicting.map(unit => ({ text: unit.text })), at: 0, end: 0, scope: 'contradicting', provenance: contradicting[0].provenance }], input.reading) : [])]
    .slice(0, 2048 - units.length);
  return { units, proseBody, instructionFiltered, sourceUseRestricted, ...(readingUnits.length ? { readingUnits } : {}),
    ...(html.applicabilityUnverified ? { applicabilityUnverified: true } : {}),
    ...(!truncated && !instructionFiltered && !sourceUseRestricted ? {
      ...(html.articleDates ? { articleDates: html.articleDates } : {}),
      ...(html.articlePreviewNotice ? { articlePreviewNotice: html.articlePreviewNotice } : {}),
      ...(html.originalArticleScope ? { originalArticleScope: html.originalArticleScope } : {}),
      ...(html.articleScopeHeading ? { articleScopeHeading: html.articleScopeHeading } : {}),
      ...(html.articleScopeAssertions ? { articleScopeAssertions: html.articleScopeAssertions } : {}),
      ...(html.articleScopeUnverified ? { articleScopeUnverified: true } : {})
    } : {}),
    ...(html.localTopicReferences?.length ? { localTopicReferences: html.localTopicReferences } : {}), diagnostics: {
    policyVersion: GAMING_EVIDENCE_UNIT_POLICY_VERSION,
    strategies: [...new Set(['prose', ...html.attempts, ...json.attempts])].slice(0, 8),
    contentType: input.contentType || 'unknown',
    ...(input.receivedBytes === undefined ? {} : { receivedBytes: input.receivedBytes }),
    ...(input.declaredBytes === undefined ? {} : { declaredBytes: input.declaredBytes }),
    acceptedBytes: input.acceptedBytes ?? Buffer.byteLength(input.body, 'utf8'),
    rawChars: input.body.length, extractedChars: outputChars,
    unitKinds: [...new Set(units.map(unit => unit.kind))], selectedUnits: units.length,
    completeUnits: units.filter(unit => unit.integrity.status === 'complete').length,
    partialUnits: units.filter(unit => unit.integrity.status === 'partial').length,
    ambiguousUnits: units.filter(unit => unit.integrity.status === 'ambiguous').length,
    truncationStages: [...(input.transportTruncated ? ['transport'] : []), ...(truncated ? ['extraction'] : json.truncated ? ['embedded_data'] : [])],
    subreasons, elapsedMs: Date.now() - startedAt,
    budgetOutcome: subreasons.includes('extraction_budget_exhausted') ? 'exhausted' : 'within_budget'
  } };
}
