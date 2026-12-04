const LOOKUP_REQUEST = String.raw`^(?:(?:then|also)[,\s]+|(?:first|next),\s+)?(?:(?:can|could|will|would)\s+you\s+)?(?:please\s+)?`;
const LOOKUP_VERB = String.raw`(?:check(?:\s+on)?|fetch|get|inspect|look\s+up|lookup|poll|pull|read|retrieve|show)`;
const LOOKUP_QUESTION = String.raw`(?:what['’]s|what\s+is)`;
const OUTCOME = String.raw`(?:answer|completion|output|progress|response|result|state|status)`;
const JOB = String.raw`(?:(?:the|my|this|that)\s+)?(?:(?:current|last|latest|previous)\s+)?job\b(?!-)`;
const JOB_ROUTE_LOOKUP_RE = new RegExp(
  String.raw`${LOOKUP_REQUEST}(?:(?:${LOOKUP_VERB}|call|${LOOKUP_QUESTION})\s+(?:the\s+)?` +
    String.raw`(?:(?<outcome>${OUTCOME})\s+(?:at|for|from)\s+)?)?` +
    String.raw`[\x60"'<]?(?:GET\s+[\x60"'<]?)?(?:https?://[^/\s]+)?/jobs/(?<jobId>[^/\s?#\x60"'<>]+)` +
    String.raw`(?:/(?<routeKind>result|stream)\b)?/?(?=$|[\s?#\x60"'<>),])`,
  'i'
);
const OUTCOME_FIRST_LOOKUP_RE = new RegExp(
  String.raw`${LOOKUP_REQUEST}(?:(?:${LOOKUP_VERB}(?:\s+me)?|${LOOKUP_QUESTION})\s+)?(?:the\s+)?` +
    String.raw`(?<outcome>${OUTCOME})\s+(?:for|of|from)\s+${JOB}(?<target>.*)$`,
  'i'
);
const JOB_FIRST_LOOKUP_RE = new RegExp(
  String.raw`${LOOKUP_REQUEST}(?:(?<verb>${LOOKUP_VERB})(?:\s+me)?\s+|${LOOKUP_QUESTION}\s+)?${JOB}` +
    String.raw`(?:\s+(?<outcome>${OUTCOME})\b(?:\s+(?:for|of)(?:\s+${JOB})?)?)?(?<target>.*)$`,
  'i'
);
const JOB_REFERENCE_RE = /^\s*(?<label>(?:with\s+)?id\b(?!-)(?:\s+is\b)?\s*[:#=]?|[:#=])?\s*[\x60"'<(]?(?<jobId>[^\s\x60"'’<>()\[\],;!?]+)?/i;
const OUTCOME_AFTER_ID = new RegExp(
  String.raw`^(?:[\x60"'>)]|['’]s)?\s*(?:and\s+(?:return|show|tell\s+me|give\s+me)\s+(?:(?:its|the)\s+)?)?` +
    String.raw`(?<outcome>${OUTCOME})\b`,
  'i'
);
// Matches the identifier shape admitted by the canonical /jobs/:id routes.
const JOB_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const JOB_RESULT_CUE_RE = /^(?:answer|completion|output|response|result)$/i;

export type NaturalLanguageJobLookupIntent =
  | {
      ok: true;
      kind: 'result' | 'status';
      jobId: string;
      source: 'jobs_route' | 'natural_language';
    }
  | {
      ok: false;
      kind: 'result' | 'status';
      error: 'missing_job_id';
      source: 'jobs_route' | 'natural_language';
    };

function resolveLookupKind(outcome: string | undefined): 'result' | 'status' {
  return outcome && JOB_RESULT_CUE_RE.test(outcome) ? 'result' : 'status';
}

function normalizeLookupJobId(rawJobId: string | undefined): string | null {
  const jobId = rawJobId?.replace(/[.,:;)]+$/g, '') ?? '';
  return JOB_UUID_RE.test(jobId) ? jobId : null;
}

function parseLookupClause(clause: string): NaturalLanguageJobLookupIntent | null {
  const route = clause.match(JOB_ROUTE_LOOKUP_RE)?.groups;
  if (route) {
    const jobId = normalizeLookupJobId(route.jobId);
    const kind = resolveLookupKind(route.routeKind ?? route.outcome);
    return jobId
      ? { ok: true, kind, jobId, source: 'jobs_route' }
      : { ok: false, kind, error: 'missing_job_id', source: 'jobs_route' };
  }

  const request = clause.match(OUTCOME_FIRST_LOOKUP_RE)?.groups ?? clause.match(JOB_FIRST_LOOKUP_RE)?.groups;
  if (!request) {
    return null;
  }

  const reference = request.target.match(JOB_REFERENCE_RE);
  const rawJobId = reference?.groups?.jobId;
  const jobId = normalizeLookupJobId(rawJobId);
  const suffix = request.target.slice(reference?.[0].length ?? 0);
  const suffixOutcome = suffix.match(OUTCOME_AFTER_ID)?.groups?.outcome;
  const outcome = request.outcome ?? suffixOutcome;
  const kind = resolveLookupKind(outcome);

  if (jobId && (outcome || request.verb)) {
    return { ok: true, kind, jobId, source: 'natural_language' };
  }

  // A missing coordinate still identifies an explicit retrieval request. Ordinary
  // words after "job" may be part of a noun phrase and are never coordinates.
  const hasMissingIdentifier = !request.target.trim() || Boolean(!rawJobId && suffixOutcome)
    || /^\s+please\s*$/i.test(request.target);
  const expectsIdentifier = outcome || request.verb?.toLowerCase() === 'poll';
  const hasExplicitIdentifier = reference?.groups?.label && (suffixOutcome || /^\s*(?:please\s*)?$/i.test(suffix));
  if ((hasExplicitIdentifier && (outcome || request.verb)) || (expectsIdentifier && hasMissingIdentifier)) {
    return { ok: false, kind, error: 'missing_job_id', source: 'natural_language' };
  }

  return null;
}

export function parseNaturalLanguageJobLookup(promptText: string | null): NaturalLanguageJobLookupIntent | null {
  const normalizedPrompt = promptText?.trim() ?? '';
  if (!normalizedPrompt) {
    return null;
  }

  // Match a request against its own words, never across sentences or lines.
  for (const clause of normalizedPrompt.split(/[.!?;](?=\s|$)\s*|\r?\n\s*/)) {
    const lookup = parseLookupClause(clause);
    if (lookup) {
      return lookup;
    }
  }
  return null;
}
