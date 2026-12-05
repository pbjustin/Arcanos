const LOOKUP_REQUEST = String.raw`^(?:(?:then|also)[,\s]+|(?:first|next),\s+)?(?:(?:can|could|will|would)\s+you\s+)?(?:please\s+)?`;
const LOOKUP_VERB = String.raw`(?:check(?:\s+on)?|fetch|get|inspect|look\s+up|lookup|poll|pull|read|retrieve|show)`;
const LOOKUP_QUESTION = String.raw`(?:what['’]s|what\s+is)`;
const OUTCOME = String.raw`(?:answer|completion|output|progress|response|result|state|status)`;
const JOB = String.raw`(?:(?:the|my|this|that)\s+)?(?:(?:current|last|latest|previous)\s+)?job\b(?!-)`;
const JOB_ROUTE_LOOKUP_RE = new RegExp(
  String.raw`${LOOKUP_REQUEST}(?:(?:${LOOKUP_VERB}|call|${LOOKUP_QUESTION})\s+(?:the\s+)?` +
    String.raw`(?:(?<outcome>${OUTCOME})\s+(?:at|for|from)\s+)?|(?<useGet>use)\s+(?=[\x60"'<]?GET\s))?` +
    String.raw`[\x60"'<]?(?:GET\s+[\x60"'<]?)?(?:https?://[^/\s]+)?/jobs/(?<jobId>[^/\s?#\x60"'<>]+)` +
    String.raw`(?:/(?<routeKind>result|stream)\b)?/?(?:[?#][^\s\x60"'<>),]*)?(?=$|[\s\x60"'<>),])`,
  'i'
);
const USE_GET_PURPOSE_RE = new RegExp(
  String.raw`^[\x60"'>]?\s*(?:please|to\s+${LOOKUP_VERB}\s+(?:(?:the|its)\s+)?(?<outcome>${OUTCOME})(?:\s+please)?)?\s*$`,
  'i'
);
const CONDITIONAL_LOOKUP_RE = new RegExp(
  String.raw`${LOOKUP_REQUEST}(?:check|inspect)\s+(?:if|whether)\s+${JOB}(?<target>.*)$`,
  'is'
);
const JOB_CONDITION_RE = new RegExp(
  String.raw`^[\x60"'’>)]?\s+(?:has\s+(?:(?:an?|the|its)\s+)?(?<outcome>${OUTCOME})|` +
    String.raw`(?:has|is)\s+(?:not\s+)?(?:cancelled|canceled|completed?|done|expired|failed|finished|pending|queued|running|succeeded))` +
    String.raw`(?:\s+(?:yet|now|please))?\s*$`,
  'i'
);
const OUTCOME_FIRST_LOOKUP_RE = new RegExp(
  String.raw`${LOOKUP_REQUEST}(?:(?:${LOOKUP_VERB}(?:\s+me)?|${LOOKUP_QUESTION})\s+)?(?:the\s+)?` +
    String.raw`(?<outcome>${OUTCOME})\s+(?:for|of|from)\s+${JOB}(?<target>.*)$`,
  'is'
);
const JOB_FIRST_LOOKUP_RE = new RegExp(
  String.raw`${LOOKUP_REQUEST}(?:(?<verb>${LOOKUP_VERB})(?:\s+me)?\s+|${LOOKUP_QUESTION}\s+)?${JOB}` +
    String.raw`(?:\s+(?<outcome>${OUTCOME})\b(?:\s+(?:for|of)(?:\s+${JOB})?)?)?(?<target>.*)$`,
  'is'
);
const JOB_REFERENCE_RE = /^\s*(?<label>(?:with\s+)?id\b(?!-)(?:\s+is\b)?\s*[:#=]?|[:#=])?\s*[\x60"'<(]?(?<jobId>[^\s\x60"'’<>()\[\],;!?]+)?/i;
const OUTCOME_AFTER_ID = new RegExp(
  String.raw`^(?:[\x60"'>)]|['’]s)?\s*(?:and\s+(?:return|show|tell\s+me|give\s+me)\s+(?:(?:its|the)\s+)?)?` +
    String.raw`(?<outcome>${OUTCOME})\b`,
  'i'
);
// Matches the identifier shape admitted by the canonical /jobs/:id routes.
const JOB_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Keep identifier-shaped input on the lookup guard even when it is not a UUID.
const JOB_IDENTIFIER_RE = /^(?=[a-z0-9._:-]*\d)[a-z0-9][a-z0-9._:-]*$/i;
const JOB_RESULT_CUE_RE = /^(?:answer|completion|output|response|result)$/i;
const CLAUSE_BREAK = String.raw`[.!?;](?=\s|$)\s*|\r?\n\s*`;
const CLAUSE_TOKEN_RE = new RegExp(
  String.raw`\\.|(?<quote>\x60+|~{3,}|"|“|”|‘|’(?!\w)|(?<!\w)'|'(?!\w))|(?<break>${CLAUSE_BREAK})|` +
    String.raw`(?<continuation>,[ \t]*(?=then[,\s]))`,
  'gi'
);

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
  const routeMatch = clause.match(JOB_ROUTE_LOOKUP_RE);
  const route = routeMatch?.groups;
  if (routeMatch && route) {
    const suffix = clause.slice(routeMatch[0].length);
    const wrapper = /^[\x60"']/.exec(clause)?.[0];
    if (wrapper) {
      // A leading quote can wrap a standalone command. Require it to close
      // after the route so a route at the start of quoted prose stays data.
      const closing = suffix.trimStart();
      if (closing[0] !== wrapper || /[\r\n]/.test(clause) || !USE_GET_PURPOSE_RE.test(closing.slice(1))) {
        return null;
      }
    }
    const purpose = route.useGet ? suffix.match(USE_GET_PURPOSE_RE) : null;
    if (route.useGet && !purpose) {
      return null;
    }
    const jobId = normalizeLookupJobId(route.jobId);
    const kind = resolveLookupKind(route.routeKind ?? route.outcome ?? purpose?.groups?.outcome);
    return jobId
      ? { ok: true, kind, jobId, source: 'jobs_route' }
      : { ok: false, kind, error: 'missing_job_id', source: 'jobs_route' };
  }

  const conditional = clause.match(CONDITIONAL_LOOKUP_RE)?.groups;
  if (conditional) {
    const reference = conditional.target.match(JOB_REFERENCE_RE);
    const rawJobId = reference?.groups?.jobId;
    const jobId = normalizeLookupJobId(rawJobId);
    const predicate = conditional.target.slice(reference?.[0].length ?? 0).match(JOB_CONDITION_RE);
    if (!predicate) {
      return null;
    }
    const kind = resolveLookupKind(predicate.groups?.outcome);
    if (jobId) {
      return { ok: true, kind, jobId, source: 'natural_language' };
    }
    return reference?.groups?.label || JOB_IDENTIFIER_RE.test(rawJobId ?? '')
      ? { ok: false, kind, error: 'missing_job_id', source: 'natural_language' }
      : null;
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
  const expectsIdentifier = outcome || request.verb;

  if (jobId && expectsIdentifier) {
    return { ok: true, kind, jobId, source: 'natural_language' };
  }

  // A missing coordinate still identifies an explicit retrieval request. Ordinary
  // words after "job" may be part of a noun phrase and are never coordinates.
  const hasMissingIdentifier = !request.target.trim() || Boolean(!rawJobId && suffixOutcome)
    || /^\s+please\s*$/i.test(request.target);
  const hasExplicitIdentifier = (reference?.groups?.label || JOB_IDENTIFIER_RE.test(rawJobId ?? ''))
    && (suffixOutcome || /^[\x60"'’>)]?\s*(?:please\s*)?$/i.test(suffix));
  if (expectsIdentifier && (hasExplicitIdentifier || hasMissingIdentifier)) {
    return { ok: false, kind, error: 'missing_job_id', source: 'natural_language' };
  }

  return null;
}

export function parseNaturalLanguageJobLookup(promptText: string | null): NaturalLanguageJobLookupIntent | null {
  const normalizedPrompt = promptText?.trim() ?? '';
  if (!normalizedPrompt) {
    return null;
  }

  // Split only outside quoted examples and Markdown fences. Standalone clauses
  // take precedence over a continuation after ", then", which requires a UUID.
  let clauseStart = 0;
  let continuationStart: number | undefined;
  let continuationLookup: NaturalLanguageJobLookupIntent | undefined;
  let closingQuote: string | undefined;
  let inFence = false;
  for (const token of normalizedPrompt.matchAll(CLAUSE_TOKEN_RE)) {
    const quote = token.groups?.quote;
    if (quote) {
      const prefix = normalizedPrompt.slice(Math.max(0, token.index - 4), token.index);
      const fenceMarker = quote.length >= 3 && /(?:^|\n) {0,3}$/.test(prefix);
      const closesFence = inFence && closingQuote && fenceMarker
        && quote[0] === closingQuote[0] && quote.length >= closingQuote.length
        && /^[ \t]*(?:\r?\n|$)/.test(normalizedPrompt.slice(token.index + quote.length));
      if (closesFence || (!inFence && closingQuote === quote
        && (quote !== "'" || !/\w/.test(normalizedPrompt[token.index + 1] ?? '')))) {
        closingQuote = undefined;
        inFence = false;
      } else if (!closingQuote && quote !== '”' && quote !== '’'
        && (quote[0] !== '~' || fenceMarker)
        && (quote !== '"' || !/\d/.test(normalizedPrompt[token.index - 1] ?? ''))
        && (quote !== "'" || !/\w/.test(normalizedPrompt[token.index - 1] ?? ''))) {
        closingQuote = quote === '“' ? '”' : quote === '‘' ? '’' : quote;
        inFence = fenceMarker;
      }
      continue;
    }
    if (closingQuote || (!token.groups?.break && !token.groups?.continuation)) {
      continue;
    }
    const nextStart = token.index + token[0].length;
    if (token.groups.break) {
      const lookup = parseLookupClause(normalizedPrompt.slice(clauseStart, token.index));
      if (lookup) {
        return lookup;
      }
      clauseStart = nextStart;
    }
    if (!continuationLookup && continuationStart !== undefined) {
      const lookup = parseLookupClause(normalizedPrompt.slice(continuationStart, token.index));
      if (lookup?.ok) {
        continuationLookup = lookup;
      }
    }
    continuationStart = token.groups.continuation ? nextStart : undefined;
  }
  const lookup = parseLookupClause(normalizedPrompt.slice(clauseStart));
  if (lookup) {
    return lookup;
  }
  if (continuationLookup || continuationStart === undefined) {
    return continuationLookup ?? null;
  }
  const continuation = parseLookupClause(normalizedPrompt.slice(continuationStart));
  return continuation?.ok ? continuation : null;
}
