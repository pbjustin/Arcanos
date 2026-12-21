import type { GamingEvidenceSelection } from '@core/logic/trinityTypes.js';

export const MAX_FACTS = 8;
export const MAX_CATALOG_CHARS = 4096;

/** The server refused the final selection. The provider did answer, so the
 * answer was rejected. It is not an outage. */
export const GAMING_SELECTION_REJECTED = 'GAMING_SELECTION_REJECTED';
export function gamingSelectionRejection(message: string): Error {
  return Object.assign(new Error(message), { code: GAMING_SELECTION_REJECTED });
}

/** The provider only nominates IDs. Revalidate the entire carrier locally,
 * including duplicate keys (JSON.parse alone silently keeps the last value). */
export function readGamingSelection(candidate: string, ids: readonly string[]): string[] {
  const invalid = gamingSelectionRejection('Invalid Gaming evidence selection');
  // Neither the sole key nor a catalog ID contains a colon. Each extra
  // property, even a duplicate with an escaped spelling, adds a separator.
  if (candidate.length > 1024 || candidate.split(':').length !== 2) throw invalid;
  let value: unknown;
  try { value = JSON.parse(candidate); } catch { throw invalid; }
  if (!value || typeof value !== 'object' || !('claims' in value)
    || !Object.hasOwn(value, 'claims') || !Array.isArray(value.claims)) throw invalid;
  const { claims } = value;
  if (!claims.length || claims.length > ids.length || new Set(claims).size !== claims.length
    || claims.some(id => !ids.includes(id))) throw invalid;
  return claims;
}

/** The same closed wire shape is used for both private final-stage selectors. */
export function gamingSelectionFormat(name: 'gaming_patch_selection_v1' | 'gaming_gameplay_selection_v1',
  ids: string[]): GamingEvidenceSelection['format'] {
  return { type: 'json_schema', json_schema: { name, strict: true,
    schema: { type: 'object', additionalProperties: false, required: ['claims'],
      properties: { claims: { type: 'array', items: { type: 'string', enum: [...ids] } } } } } };
}
