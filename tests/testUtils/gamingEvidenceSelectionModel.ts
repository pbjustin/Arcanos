/**
 * Simulated final-stage model for the closed Gaming evidence contract
 * (`gaming_evidence_claims_v1`).
 *
 * Under that contract the model sends no prose. It returns the IDs of the
 * offered passages that answer the question, and the server prints those
 * passages with their citations. A test that used to hand the pipeline
 * authored prose therefore has to hand it a selection instead. These helpers
 * build one the way a model would: from the catalog it was shown and the
 * answer it drafted. They never read server state the model cannot see.
 */

export interface OfferedGamingFact { relation: string; attribute: string; value: string; unit: string; condition: string }
export interface OfferedGamingPassage {
  id: string; subjectId: string; sourceNumber: number; text: string; facts: OfferedGamingFact[];
  /** Parts of the request this passage answers, where the server lists them. */
  covers?: string[];
}
export type GamingEvidenceClaim = OfferedGamingFact & { evidenceId: string; subjectId: string };
/** One part of the player's request. Its words are listed when they differ from its name. */
export interface OfferedGamingPart { part: string; words?: string }

const CATALOG_PREFIX = 'Verified claim evidence:\n';
const PARTS_PREFIX = '\nRequest parts:\n';
const STOP_WORDS = new Set(('a an and are as at be been but by can do does for from had has have if in into is it its not of on or '
  + 'so than that the their then there these they this those to was were when which while will with you your').split(' '));

/** Read the catalog exactly as the final stage shows it to the model. */
export function readOfferedGamingPassages(prompt: string): OfferedGamingPassage[] {
  const start = prompt.indexOf(CATALOG_PREFIX);
  if (start < 0) throw new Error('No evidence catalog was offered to the model.');
  const line = prompt.slice(start + CATALOG_PREFIX.length).split('\n')[0];
  return JSON.parse(line) as OfferedGamingPassage[];
}

/** Read the request parts as the final stage lists them. None are listed outside a general selection. */
export function readOfferedGamingParts(prompt: string): OfferedGamingPart[] {
  const start = prompt.indexOf(PARTS_PREFIX);
  return start < 0 ? [] : JSON.parse(prompt.slice(start + PARTS_PREFIX.length).split('\n')[0]) as OfferedGamingPart[];
}

/** A well-formed typed claim for one offered fact. */
export function gamingFactClaim(row: OfferedGamingPassage, fact: OfferedGamingFact): GamingEvidenceClaim {
  return { evidenceId: row.id, subjectId: row.subjectId, ...fact };
}

/** A well-formed selection of one complete offered passage. */
export function gamingPassageClaim(row: OfferedGamingPassage): GamingEvidenceClaim {
  return gamingFactClaim(row, { relation: 'passage', attribute: '', value: '', unit: '', condition: '' });
}

function contentWords(text: string): string[] {
  return (text.toLowerCase().normalize('NFKD').match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter(word => !STOP_WORDS.has(word))
    .map(word => word.length > 4 ? word.replace(/(?:ing|ed|es|s)$/u, '') : word);
}

/** Statements of a drafted answer, each with the source number it cites. */
function draftedStatements(draft: string): Array<{ words: string[]; source?: number }> {
  return draft.split(/\r?\n+|(?<=[.!?])\s+(?=[^\s[(])/u).flatMap(statement => {
    const cited = /\[(\d+)\]/u.exec(statement);
    const words = contentWords(statement.replace(/\[\d+\](?:\([^)]*\))?/gu, ' ').replace(/https?:\/\/\S+/gu, ' '));
    return words.length >= 2 ? [{ words, ...(cited ? { source: Number(cited[1]) } : {}) }] : [];
  });
}

/**
 * Choose the offered passages that a drafted answer restates.
 *
 * A statement selects its best matching passage when at least `share` of its
 * content words occur there. A statement that no passage supports selects
 * nothing, so an unsupported draft yields an empty selection. Where the
 * catalog lists the request parts each passage answers, a model that has
 * found support then follows the instruction to select a passage for every
 * listed part.
 */
export function chooseDraftedGamingPassages(catalog: readonly OfferedGamingPassage[], draft: string, share = 0.6): OfferedGamingPassage[] {
  const offered = catalog.map(row => ({ row, words: new Set(contentWords(row.text)) }));
  const statements = draftedStatements(draft);
  const chosen: OfferedGamingPassage[] = [];
  for (const statement of statements) {
    let best: { row: OfferedGamingPassage; score: number } | undefined;
    for (const { row, words } of offered) {
      if (statement.source !== undefined && offered.some(item => item.row.sourceNumber === statement.source)
        && row.sourceNumber !== statement.source) continue;
      const score = statement.words.filter(word => words.has(word)).length / statement.words.length;
      if (!best || score > best.score) best = { row, score };
    }
    if (best && best.score >= share && !chosen.includes(best.row)) chosen.push(best.row);
  }
  if (!chosen.length) return chosen;
  const drafted = new Set(statements.flatMap(statement => statement.words));
  for (const part of new Set(catalog.flatMap(row => row.covers ?? []))) {
    if (chosen.some(row => row.covers?.includes(part))) continue;
    const [closest] = offered.filter(({ row }) => row.covers?.includes(part))
      .map(({ row, words }) => ({ row, shared: [...words].filter(word => drafted.has(word)).length }))
      .sort((left, right) => right.shared - left.shared);
    if (closest) chosen.push(closest.row);
  }
  return chosen;
}

/**
 * Which parts of the request a drafted answer leaves unanswered, for a
 * fixture that declares its answer partial.
 *
 * Whether a passage answers a part is the model's reading, and comparing
 * words cannot reproduce it: a passage that lists two spools and one patch
 * answers "how many to pack" without sharing a word with it. So a fixture
 * states that the answer is partial, and this only picks the part: one tied
 * to no passage whose own words the draft never uses, while the draft does
 * use the words of another part.
 */
export function unstatedDraftedGamingParts(catalog: readonly OfferedGamingPassage[], parts: readonly OfferedGamingPart[],
  draft: string): string[] {
  const drafted = new Set(draftedStatements(draft).flatMap(statement => statement.words));
  const words = new Map(parts.map(part => [part, contentWords(part.words ?? part.part)]));
  const judged = parts.filter(part => !catalog.some(row => row.covers?.includes(part.part))).map(part => {
    const own = words.get(part)!.filter(word => parts.every(other => other === part || !words.get(other)!.includes(word)));
    return { part: part.part, own, answered: own.some(word => drafted.has(word)) };
  });
  return judged.some(item => item.answered) ? judged.filter(item => item.own.length && !item.answered).map(item => item.part) : [];
}

/**
 * The JSON a model returns after drafting `draft` against `catalog`. Where
 * the final stage lists the request parts, pass them: the schema for that
 * stage then requires the reply to say which parts the evidence leaves
 * unanswered. This model reports none unless the test names them.
 */
export function selectDraftedGamingPassages(catalog: readonly OfferedGamingPassage[], draft: string, share?: number,
  parts: readonly OfferedGamingPart[] = [], notStated: readonly string[] = []): string {
  return JSON.stringify({ claims: chooseDraftedGamingPassages(catalog, draft, share).map(gamingPassageClaim),
    ...(parts.length ? { notStated } : {}) });
}

/** The JSON a model returns when it selects every offered passage. */
export function selectOfferedGamingPassages(catalog: readonly OfferedGamingPassage[]): string {
  return JSON.stringify({ claims: catalog.map(gamingPassageClaim) });
}

/** The passages the server prints for a selection, each with its own citation, in the selected order. */
export function printedGamingPassages(catalog: readonly OfferedGamingPassage[], selection: string): string[] {
  const { claims } = JSON.parse(selection) as { claims: Array<{ evidenceId: string }>; notStated?: string[] };
  return [...new Set(claims.flatMap(claim => {
    const row = catalog.find(candidate => candidate.id === claim.evidenceId);
    return row ? [row.text + ' [' + row.sourceNumber + ']'] : [];
  }))];
}

interface OfferedGamingSelection { sourceCatalog: string; render: (candidate: string) => string }

/**
 * For suites that replace the whole Trinity run: produce what Trinity returns
 * for the drafted answer. With the closed contract that is the server's
 * rendering of the passages the draft restates. Without it, the draft itself.
 * A rejected selection throws, as it does inside Trinity.
 */
export function deliverDraftedGamingAnswer(runOptions: { gamingEvidenceClaims?: OfferedGamingSelection } | undefined, draft: string,
  share?: number): string {
  const contract = runOptions?.gamingEvidenceClaims;
  return contract ? contract.render(selectDraftedGamingPassages(readOfferedGamingPassages(contract.sourceCatalog), draft, share,
    readOfferedGamingParts(contract.sourceCatalog))) : draft;
}
