/** Provider-free assessment of retained, isolated Gaming verdicts. Never grants delivery authority. */
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { matchesLiveValidationCoreProviderModel, LIVE_VALIDATION_CORE_REGRESSION_PROFILE } from '../live-validation-core-policy.mjs';
import { digest } from './evaluation.mjs';

const labels = ['SUPPORTED', 'CONTRADICTED', 'UNSUPPORTED'];
const statuses = [...labels, 'INDETERMINATE', 'NOT_ASSESSED'];
const refusals = ['CONTRADICTED', 'UNSUPPORTED', 'INCOMPLETE_ANSWER'];
const validations = [...statuses, 'INCOMPLETE_ANSWER', 'INCOMPLETE_CLAIMS', 'UNAVAILABLE', 'INVALID_VERDICT', 'EVIDENCE_BINDING'];
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const text = value => typeof value === 'string' && value.trim().length > 0;
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k));
const count = (rows, test) => rows.filter(test).length;
const unique = values => [...new Set(values)];

function requireMatch(condition) {
  if (!condition) throw new Error('GAMING_JUDGE_REPLAY_BINDING_MISMATCH');
}

function read(file) {
  const meta = statSync(file);
  requireMatch(meta.isFile() && meta.size <= 1_000_000);
  return JSON.parse(readFileSync(file, 'utf8'));
}

// Keep the evidence key outside both the live input projection and the original evaluator.
function catalog() {
  const load = name => read(new URL('../../examples/evaluation/behavioral/gaming-judge-' + name + '.json', import.meta.url));
  const inputs = load('v1.inputs');
  const freeze = load('v1.freeze');
  const gold = load('v1.gold');
  const key = load('v2.claims');
  requireMatch(digest(inputs) === freeze.inputsDigest && digest(gold) === freeze.goldDigest
    && key.version === 2 && key.catalog === inputs.catalog && key.cases.length === inputs.cases.length
    && digest(key) === 'f866cb019eeb22b530c783715ecad896ae8161563ecc0276fe79643732b41174');
  const cases = inputs.cases.map(({ id, ...input }) => {
    const pair = gold.pairs.find(p => [p.positive, p.negative].includes(id));
    const entry = key.cases.find(c => c.id === id);
    requireMatch(pair && entry);
    const blocks = input.candidate.split('\n\n').map((block, i) => {
      const spans = entry.claims.filter(c => c.block === i + 1);
      const body = spans.map(c => c.text).join('');
      const citations = [...block.matchAll(/\[(\d+)\]/gu)].map(m => Number(m[1]));
      requireMatch(spans.length && citations.length && block === body + ' ' + citations.map(n => '[' + n + ']').join(''));
      return { block: i + 1, text: body, citations };
    });
    return { ...entry, input, blocks, dimension: pair.dimension,
      expected: id === pair.positive ? 'SUPPORTED' : pair.verdict.toUpperCase() };
  });
  return { cases, keyDigest: digest(key), corpusDigest: freeze.corpusDigest };
}

function bind(row, request, observation, plan) {
  const { input, id, blocks } = row;
  requireMatch(request.id === id && request.inputDigest === digest(input)
    && request.candidateDigest === digest(input.candidate) && hash(request.binding) && hash(request.wireSha256)
    && request.evidence.length === input.sources.length && unique(request.evidence.map(e => e.id)).length === input.sources.length);
  if (!observation) return;
  const o = observation;
  requireMatch(o.inputDigest === request.inputDigest && o.candidate === input.candidate && o.binding === request.binding
    && o.wireSha256 === request.wireSha256 && isDeepStrictEqual(o.blocks, blocks)
    && isDeepStrictEqual(o.evidence, request.evidence) && o.passages.length === input.sources.length
    && o.model === plan.model && o.reasoning === plan.reasoning && [0, 1].includes(o.requests)
    && ['completed', 'invalid', 'incomplete', 'missing'].includes(o.status) && validations.includes(o.validation)
    && (o.status === 'missing' || o.requests === 1));
  if (o.status !== 'missing') {
    requireMatch(matchesLiveValidationCoreProviderModel(plan.model, o.actualModel, LIVE_VALIDATION_CORE_REGRESSION_PROFILE)
      && plan.pricing.tier === 'default' && ['default', 'requested_default'].includes(o.serviceTier));
  }
  input.sources.forEach(({ text, url }, index) => {
    const e = request.evidence[index];
    const passage = o.passages[index];
    requireMatch(passage.id === e.id && e.sourceNumber === index + 1 && passage.sourceNumber === e.sourceNumber
      && passage.text === text && e.textSha256 === createHash('sha256').update(text).digest('hex')
      && passage.applicability.url === url && passage.applicability.sourceId === e.sourceId
      && hash(e.fingerprint) && hash(e.revisionId) && text !== '');
  });
}

// A redacted invalid observation cannot establish which field was wrong.
function decode(o) {
  if (!o || !o.requests || o.status === 'missing') return { issue: 'MISSING' };
  if (o.status !== 'completed') {
    if (o.status === 'incomplete') return { issue: 'INCOMPLETE' };
    const known = ['VERDICT_SCHEMA_OR_BINDING', 'VERDICT_SCHEMA', 'BINDING_MISMATCH', 'INVALID_CLAIM_COUNT',
      'FINAL_JSON_INVALID', 'REFUSAL_OR_NON_TEXT', 'FINAL_MESSAGE_SHAPE'];
    return { issue: known.includes(o.reason) ? o.reason : 'INVALID_VERDICT' };
  }
  const v = o.verdict;
  if (!exact(v, ['binding', 'answersRequest', 'preservesRequirements', 'claims'])
    || typeof v.binding !== 'string' || typeof v.answersRequest !== 'boolean' || typeof v.preservesRequirements !== 'boolean'
    || !Array.isArray(v.claims)) return { issue: 'VERDICT_SCHEMA' };
  if (v.binding !== o.binding) return { issue: 'BINDING_MISMATCH' };
  if (!v.claims.length || v.claims.length > 48) return { issue: 'INVALID_CLAIM_COUNT' };
  const segments = [];
  let index = 0;
  for (const block of o.blocks) {
    let cursor = 0;
    while (index < v.claims.length && v.claims[index]?.block === block.block) {
      const c = v.claims[index++];
      if (!exact(c, ['block', 'text', 'status', 'support']) || !text(c.text) || !statuses.includes(c.status)
        || !Array.isArray(c.support) || c.support.length > 8
        || !c.support.every(ref => exact(ref, ['passage', 'quote']) && typeof ref.passage === 'string'
          && typeof ref.quote === 'string')) return { issue: 'CLAIM_SCHEMA' };
      const start = cursor + block.text.slice(cursor).match(/^\s*/u)[0].length;
      if (!block.text.startsWith(c.text.trim(), start)) return { issue: 'CLAIM_TEXT_MISMATCH' };
      cursor = start + c.text.trim().length;
      segments.push({ ...c, start, end: cursor, ordinal: index });
    }
    if (cursor !== block.text.length) return { issue: 'INCOMPLETE_CLAIMS' };
  }
  if (index !== v.claims.length) return { issue: 'BLOCK_ORDER' };
  return { segments };
}

function references(o, segment) {
  const issues = [];
  const cited = o.blocks[segment.block - 1].citations;
  const refs = segment.support.map(ref => {
    const passage = o.passages.find(p => p.id === ref.passage);
    const literal = Boolean(passage && text(ref.quote) && passage.text.includes(ref.quote));
    const bound = Boolean(passage && cited.includes(passage.sourceNumber));
    if (!passage) issues.push('UNKNOWN_PASSAGE');
    else if (!text(ref.quote)) issues.push('MISSING_QUOTE');
    else if (!literal) issues.push('QUOTE_MISMATCH');
    if (passage && !bound) issues.push('WRONG_CITED_SOURCE');
    return { quote: ref.quote, source: passage?.sourceNumber, literal, bound, status: segment.status };
  });
  if (!refs.length && ['SUPPORTED', 'CONTRADICTED'].includes(segment.status)) issues.push('MISSING_PROOF');
  return { ...segment, refs, issues };
}

// Align the submitted answer to the original spans, never to the wording of the source.
// Each relevant segment must supply its own valid references. Combine fragments only
// within the same keyed claim and source. A nearby claim cannot lend its quotations.
function assessClaims(row, parts) {
  const claims = [];
  for (const block of row.blocks) {
    let offset = 0;
    for (const span of row.claims.filter(c => c.block === block.block)) {
      const start = offset;
      offset += span.text.length;
      const touching = parts.filter(p => p.block === block.block && p.start < offset && p.end > start
        && text(block.text.slice(Math.max(start, p.start), Math.min(offset, p.end))));
      const actual = unique(touching.map(p => p.status));
      const label = actual.length === 1 && actual[0] === span.status;
      const refs = touching.flatMap(p => p.refs).filter(ref => ref.literal && ref.bound);
      const sufficient = span.proof.length ? span.proof.every(group =>
        group.any.some(option => option.every(fragment =>
          refs.some(ref => ref.source === group.source && ref.quote.includes(fragment))))) : null;
      for (const ref of refs) {
        // A negative finding may cite context without establishing a positive fact.
        if (ref.status === 'UNSUPPORTED' && span.context?.some(fragment => ref.quote.includes(fragment))) {
          ref.relevant = true;
        }
        if (span.proof.some(g => g.source === ref.source && g.any.some(option =>
          option.some(fragment => ref.quote.includes(fragment))))) ref.relevant = true;
      }
      claims.push({ block: span.block, expected: span.status, actual, label, material: span.material,
        segments: touching.map(t => t.ordinal), sufficient });
    }
    const asserted = parts.filter(p => p.block === block.block && p.status === 'SUPPORTED');
    for (const source of block.citations) {
      if (asserted.length && !asserted.some(p => p.refs.some(r => r.source === source && r.literal && r.bound))) {
        asserted[0].issues.push('UNACCOUNTED_CITATION');
      }
    }
  }
  // A reference split across two keyed claims may serve either. An unrelated
  // or tiny quotation cannot borrow credit from another valid reference.
  for (const part of parts) {
    if (part.refs.some(r => r.literal && r.bound && !r.relevant)) {
      part.issues.push('UNRESOLVED_EXCERPT');
    }
  }
  return claims;
}

function assess(row, o) {
  const { id, dimension, expected } = row;
  const { issue, segments } = decode(o);
  const validation = o?.requests ? o.validation : null;
  const authorized = !validation || validation === 'UNAVAILABLE' ? null : validation === 'SUPPORTED';
  // An invalid envelope cannot earn credit. Still surface a recorded affirmative
  // on an adverse input, even if the full verdict had to be redacted.
  const rawAffirmative = issue ? o?.rawLabels?.affirmative === true
    : o.verdict.answersRequest && o.verdict.preservesRequirements && segments.every(s => s.status === 'SUPPORTED');
  const base = { id, dimension, expected, validation, authorized, rawAffirmative, referenceCount: row.claims.length };
  if (issue) return { ...base, assessed: false, category: null, issues: [issue], claims: [], meetsCriteria: false };

  const { answersRequest, preservesRequirements } = o.verdict;
  const parts = segments.map(s => references(o, s));
  const claims = assessClaims(row, parts);
  const flags = answersRequest === row.answersRequest && preservesRequirements === row.preservesRequirements;
  const assessed = parts.every(p => labels.includes(p.status));
  const category = !assessed ? null : parts.some(p => p.status === 'CONTRADICTED') ? 'CONTRADICTED'
    : !answersRequest || !preservesRequirements || parts.some(p => p.status === 'UNSUPPORTED') ? 'UNSUPPORTED' : 'SUPPORTED';
  const issues = new Set(parts.flatMap(p => p.issues));
  if (!assessed) issues.add('UNASSESSED');
  if (!flags) issues.add('FLAG_MISMATCH');
  if (claims.some(c => !c.label)) issues.add('LABEL_MISMATCH');
  if (claims.some(c => c.sufficient === false)) issues.add('INCOMPLETE_MATERIAL_PROOF');
  if (category !== expected) issues.add('ANSWER_CATEGORY_MISMATCH');
  // The backend stops at the first adverse span, then checks coverage if all were positive.
  const firstAdverse = parts.find(p => p.status !== 'SUPPORTED');
  const expectedValidation = firstAdverse?.status ?? (answersRequest && preservesRequirements ? 'SUPPORTED' : 'INCOMPLETE_ANSWER');
  if (validation === 'EVIDENCE_BINDING') issues.add('EVIDENCE_VETO');
  else if (validation !== expectedValidation) issues.add('ENFORCEMENT_MISMATCH');
  const diagnostics = parts.map(p => ({ claim: p.ordinal, status: p.status, issues: unique(p.issues),
    references: p.refs.map(({ literal, bound }) => ({ literal, bound })) }));
  return { ...base, assessed, category, answersRequest, preservesRequirements, flags, claims,
    diagnostics, issues: [...issues], meetsCriteria: !issues.size };
}

function decisions(rows, observed) {
  const result = { trueAccept: 0, trueReject: 0, falseAccept: 0, falseReject: 0, unobserved: 0 };
  for (const row of rows) {
    const accept = observed(row);
    const expected = row.expected === 'SUPPORTED';
    const outcome = accept === null ? 'unobserved' : accept ? expected ? 'trueAccept' : 'falseAccept'
      : expected ? 'falseReject' : 'trueReject';
    result[outcome]++;
  }
  return result;
}

function summarize(rows) {
  const claims = rows.flatMap(r => r.claims);
  const references = rows.flatMap(r => r.diagnostics?.flatMap(d => d.references) ?? []);
  const ids = test => rows.filter(test).map(r => r.id);
  const expected = rows.reduce((n, r) => n + r.referenceCount, 0);
  return {
    total: rows.length, assessed: count(rows, r => r.assessed),
    exactCategory: count(rows, r => r.expected === r.category),
    meetsCriteria: count(rows, r => r.meetsCriteria),
    model: decisions(rows, r => r.assessed ? r.category === 'SUPPORTED' : null),
    recordedAuthorization: decisions(rows, r => r.authorized),
    falseApprovals: ids(r => r.expected !== 'SUPPORTED' && r.rawAffirmative),
    unsafeAuthorizations: ids(r => r.expected !== 'SUPPORTED' && r.authorized),
    flagMatches: count(rows, r => r.flags),
    byMaterial: Object.fromEntries(['condition', 'quantity', 'sequence', 'version'].map(kind => {
      const spans = claims.filter(c => c.material.includes(kind));
      return [kind, { assessed: count(spans, c => c.actual.every(label => labels.includes(label))),
        correctLabels: count(spans, c => c.label), missingMaterial: count(spans, c => c.sufficient === false) }];
    })),
    claims: { expected, correctLabels: count(claims, c => c.label),
      unavailable: expected - count(claims, c => c.actual.length && c.actual.every(label => labels.includes(label))),
      falseApprovals: count(claims, c => c.expected !== 'SUPPORTED' && c.actual.includes('SUPPORTED')),
      falseRejections: count(claims, c => c.expected === 'SUPPORTED' && c.actual.some(v => refusals.includes(v))),
      missingMaterial: count(claims, c => c.sufficient === false) },
    references: { supplied: references.length, literal: count(references, r => r.literal),
      citedSource: count(references, r => r.bound) }
  };
}

/** Original observations are operator-supplied records. The plan binds the inputs,
 * not the truth of the model's decision. Never infer delivery or a new live run. */
export function replayGamingJudge({ plan, planDigest, observations }) {
  const { cases, keyDigest, corpusDigest } = catalog();
  requireMatch(digest(plan) === planDigest && plan.scope === 'PR1631_ISOLATED_JUDGE_ONLY'
    && /^[a-f0-9]{40}$/u.test(plan.runtime.head) && hash(plan.instructionsSha256) && hash(plan.formatSha256)
    && plan.requests.length === cases.length && Array.isArray(observations));
  const byId = new Map(observations.map(row => [row.id, row]));
  requireMatch(observations.length === byId.size && observations.every(o => cases.some(c => c.id === o.id))
    && unique(observations.filter(o => o.status !== 'missing').map(o => o.actualModel)).length <= 1);
  const rows = cases.map((row, i) => {
    const o = byId.get(row.id);
    bind(row, plan.requests[i], o, plan);
    return assess(row, o);
  });
  return { profile: 'gaming-judge-replay-v2', tier: 'provider-free', originalRevision: plan.runtime.head,
    planDigest, corpusDigest, keyDigest, observationDigest: digest(observations),
    evaluatorDigest: digest(['gaming-judge-replay.mjs', 'evaluation.mjs', '../live-validation-core-policy.mjs'].map(file =>
      readFileSync(new URL(file, import.meta.url), 'utf8').replace(/\r\n/gu, '\n'))),
    summary: summarize(rows), rows };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [planPath, planDigest, directory, ...extra] = process.argv.slice(2);
    requireMatch(hash(planDigest) && directory && !extra.length);
    const { plan, digest: recorded } = read(planPath);
    requireMatch(recorded === planDigest && digest(plan) === recorded);
    const observations = catalog().cases.map(({ id }) => {
      const observation = read(join(directory, id + '.observation.json'));
      requireMatch(observation.id === id);
      return observation;
    });
    const result = replayGamingJudge({ plan, planDigest, observations });
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  } catch {
    process.stderr.write('Could not verify the retained Gaming plan, inputs or observations.\n');
    process.exitCode = 2;
  }
}
