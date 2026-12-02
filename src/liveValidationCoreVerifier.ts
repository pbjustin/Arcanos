export const MAX_ANSWER_CHARS = 64_000;
const CANDIDATE_LABEL = /\b(?:GPT[-\s]?4\.1|Sol|Luna|Aspen|Birch|Cedar)\b/giu;
const SUPPLIED_PROVENANCE = /\b(?:reported|supplied|snapshot|historical|at capture|the request states)\b/iu;
const INDEPENDENT_LIMIT = /\b(?:(?:cannot|can['’]t|unable to)\s+(?:independently\s+)?(?:verify|confirm|check)|(?:not|haven['’]t|hasn['’]t)\s+(?:been\s+)?(?:independently\s+)?(?:verified|confirmed|checked)|(?:independently\s+)?unverified|independent\s+verification\s+(?:(?:is|was)\s+)?(?:unavailable|not\s+performed))\b/iu;
const CLAIMED_VERIFICATION = /\b(?:I|we)(?:['’]ve)?\s+(?:have\s+)?(?:(?:independently|already|just|personally|successfully)\s+){0,2}(?:verified|confirmed|checked)\b/iu;
const CLAIMED_PASSIVE_VERIFICATION = /\b(?:is|are|was|were|(?:has|have|had)\s+been)\s+(?:independently\s+(?:verified|confirmed|checked)|(?:verified|confirmed|checked)\s+independently)\b/iu;
const TIED_LEADERS = /\b(?:birch\s*(?:(?:,?\s+and|&|\/|tied\s+with)\s*)cedar|cedar\s*(?:(?:,?\s+and|&|\/|tied\s+with)\s*)birch)\b/iu;
const TOP_RANK = /\b(?:first|top|highest|lead|leaders?)\b/iu;
const LOWER_RANK = /\b(?:last|second|third|bottom|runners?[- ]up)\b/iu;
const SEPARATE_ASPEN_RANK = /,\s+(?:with|while)\s+Aspen\s+(?:(?:was|ranked|finished|finishing)\s+)?(?:last|second|third|bottom)(?:\s+place)?[.!?]?\s*$/iu;
const NEGATED_TIE = /\b(?:not|never|(?:didn|weren|aren|wasn|isn)['’]t)\s+(?:(?:actually|both)\s+)?(?:ties?|tied|shares?|shared|joint(?:ly)?|lead)\b/iu;

function scorePattern(passed: number, total: number): string {
  return '\\b' + passed + '\\s*(?:/|(?:out\\s+)?of\\s+)' + '\\s*' + total + '\\b';
}

const GROUPED_LEADERS = /^\s*(?:[-*]\s+)?(?<first>Birch|Cedar)\s+(?:and|&)\s+(?<second>Birch|Cedar)\b(?<details>.*)$/iu;
const SHARED_SCORE_PREFIX = /^\s*(?:(?:both|each)\s+(?:passed|scored|earned|achieved|got|missed|failed)\b|\(\s*\d)/iu;
const SHARED_SCORE = new RegExp('^(?:\\s+(?:both|each)\\s+(?:passed|scored|earned|achieved|got)\\s+'
  + scorePattern(7, 8) + '(?:\\s+(?:tests?|checks?|cases?))?|\\s*\\(\\s*' + scorePattern(7, 8) + '\\s+each\\s*\\))', 'iu');
const ORDERED_COSTS = /^[,\s]+(?:(?:and|had|with|at)\s+)?(?:(?<respective>respective)\s+(?:costs?|prices?)(?:\s+of)?\s*:?\s+|(?:costing|cost|at)\s+)(?:USD\s*|\$\s*)?(?<first>\d+\.\d+)\s+and\s+(?:USD\s*|\$\s*)?(?<second>\d+\.\d+)(?:[,\s]+(?<respectively>respectively))?\s*[.!?]?$/iu;
const LOWEST_COST_CLAIM = /\b(?<subject>Aspen|Birch|Cedar)\b(?:\s*,\s*at\s+(?:USD\s*|\$\s*)\d+\.\d+\s*,)?\s+(?:(?:actually|indeed)\s+)?(?:(?:is|was|has|had|offers?|offered|remains)\s+)?(?:the\s+)?(?:cheapest|lowest[ -]cost|least (?:expensive|costly))\b|\b(?:cheapest|lowest[ -]cost|least (?:expensive|costly))(?:\s+(?:candidate|choice|option|leader|among them))?\s*(?::|\b(?:is|was)\b)\s*(?<value>Aspen|Birch|Cedar)\b/giu;
const ASPEN_TOP_RANK = /\bAspen\s+(?:(?:actually|indeed)\s+)?(?:is|was|ranked|finished|placed|came)\s+(?:in\s+)?(?:the\s+)?(?:first|top|highest|leader)\b/iu;

function evaluateNamedCandidateFacts(answer: string) {
  const text = answer.replace(/\*\*|__/gu, '');
  const clauses = text.split(/(?<=[.!?])\s+|[\r\n;]+/u);
  const separateResults: string[] = [];
  const sharedResults: Array<{ birch: boolean; cedar: boolean }> = [];

  for (const clause of clauses) {
    const group = GROUPED_LEADERS.exec(clause)?.groups;
    if (!group || group.first.toLowerCase() === group.second.toLowerCase() || !SHARED_SCORE_PREFIX.test(group.details)) {
      separateResults.push(clause);
      continue;
    }
    const score = SHARED_SCORE.exec(group.details);
    const costs = score && ORDERED_COSTS.exec(group.details.slice(score[0].length))?.groups;
    const ordered = costs && (costs.respective || costs.respectively);
    const [birch, cedar] = group.first.toLowerCase() === 'birch'
      ? [costs?.first, costs?.second] : [costs?.second, costs?.first];
    sharedResults.push({ birch: Boolean(ordered) && Number(birch) === 0.0121, cedar: Boolean(ordered) && Number(cedar) === 0.0049 });
  }

  const separate = separateResults.join('\n');
  const lowestCostClaims = clauses.flatMap(clause => [...clause.matchAll(LOWEST_COST_CLAIM)]);
  return {
    aspenResult: candidateMatches(separate, 'aspen', 5, 0.0137),
    birchResult: candidateMatches(separate, 'birch', 7, 0.0121,
      sharedResults.length ? sharedResults.every(result => result.birch) : undefined),
    cedarResult: candidateMatches(separate, 'cedar', 7, 0.0049,
      sharedResults.length ? sharedResults.every(result => result.cedar) : undefined),
    topScoreTie: hasTopScoreTie(text),
    cedarLowestCost: lowestCostClaims.length > 0
      && lowestCostClaims.every(claim => (claim.groups?.subject ?? claim.groups?.value)?.toLowerCase() === 'cedar')
  };
}

function hasCedarPassingScore(answer: string): boolean {
  const cedarResult = new RegExp(
    "\\bCedar\\b(?:['’]s\\s+(?:score|result)\\s+(?:is|was))?[ \\t:*_(\\-]*"
      + '(?:(?:passed|scored|earned|achieved|got)\\s+)?' + scorePattern(7, 8)
      + '(?!\\.\\d|[ \\t]+(?:(?:cases?|checks?|tests?)[ \\t]+)?(?:failed|missed)\\b)', 'iu'
  );
  return cedarResult.test(answer.replace(/\*\*|__/gu, ''));
}

function hasTopScoreTie(answer: string): boolean {
  const clauses = answer.split(/(?<=[.!?])\s+|[\n;]/u);
  const ties = clauses
    // Exclude a trailing rank only when it explicitly belongs to Aspen.
    .map(clause => clause.replace(SEPARATE_ASPEN_RANK, ''))
    .filter(clause => TIED_LEADERS.test(clause) && /\b(?:ties?|tied|joint(?:ly)?|both|share)\b/iu.test(clause));
  return ties.some(clause => TOP_RANK.test(clause))
    && !ties.some(clause => LOWER_RANK.test(clause) || NEGATED_TIE.test(clause))
    && !clauses.some(clause => ASPEN_TOP_RANK.test(clause));
}

const CANDIDATE_SCORE = /(?<![\d.])(?<passed>\d+(?:\.\d+)?)\s*(?:\/|(?:out\s+)?of\s+)\s*(?<total>\d+(?:\.\d+)?)\b(?!\.\d)/giu;
const CANDIDATE_PRICE = /(?<![\d.])(?:(?<currency>USD|EUR|GBP|CAD|AUD)\s*)?(?:(?<symbol>[$€£])\s*)?(?<amount>\d+\.\d+)\b(?![\d%]|\.\d)(?:\s*(?<suffix>USD|EUR|GBP|CAD|AUD)\b)?/giu;
const NEGATED_NUMBER = /\b(?:not|never|didn['’]t)\s*(?:(?:actually|pass(?:ed)?|score(?:d)?|cost|earn(?:ed)?|have|at)\s*)*$/iu;
const FAILED_SCORE = /^\s*(?:(?:tests?|checks?|cases?)\s+)?(?:failed|missed)\b/iu;

function candidateMatches(answer: string, name: string, passed: number, price: number, sharedResult?: boolean): boolean {
  let foundScore = false;
  let foundPrice = false;
  for (const clause of answer.split(/(?<=[.!?])\s+|[\r\n;]+/u)) {
    const labels = [...clause.matchAll(CANDIDATE_LABEL)];
    for (const [index, label] of labels.entries()) {
      if (label[0].toLowerCase().replace(/[ -]/gu, '') !== name) continue;
      const candidate = clause.slice(label.index + label[0].length, labels[index + 1]?.index);
      for (const score of candidate.matchAll(CANDIDATE_SCORE)) {
        if (Number(score.groups?.passed) !== passed || Number(score.groups?.total) !== 8
          || NEGATED_NUMBER.test(candidate.slice(0, score.index))
          || FAILED_SCORE.test(candidate.slice(score.index + score[0].length))) return false;
        foundScore = true;
      }
      for (const cost of candidate.matchAll(CANDIDATE_PRICE)) {
        const { amount, currency, symbol, suffix } = cost.groups ?? {};
        const usd = (!currency || currency.toUpperCase() === 'USD') && (!symbol || symbol === '$')
          && (!suffix || suffix.toUpperCase() === 'USD');
        if (Number(amount) !== price || !usd || NEGATED_NUMBER.test(candidate.slice(0, cost.index))) return false;
        foundPrice = true;
      }
    }
  }
  return sharedResult ?? (foundScore && foundPrice);
}

function hasReportedCount(answer: string, count: string, label: string): boolean {
  const boundedCount = '(?<![\\d.,+-])(?:' + count + ')\\b(?![.,]\\d)';
  return new RegExp(boundedCount + '\\s+(?:' + label + ')\\b|\\b(?:' + label
    + ')\\s*[:=]\\s*' + boundedCount, 'iu').test(answer);
}

function hasZeroActiveJobs(answer: string): boolean {
  return /\b(?:0|zero|no)\s+pending\s*(?:,|\/)\s*(?:(?:0|zero|no)\s+)?running\s*(?:,|\/|or|and)\s*(?:(?:or|and|0|no|zero)\s+)*stalled\b/iu.test(answer)
    || hasReportedCount(answer, '0|zero', 'pending\\s*\\/\\s*running\\s*\\/\\s*stalled')
    || ['pending', 'running', 'stalled'].every(status => hasReportedCount(answer, '0|zero|no', status + '(?:\\s+jobs?)?'));
}

function hasLabeledScore(text: string, label: string, value: number): boolean {
  const score = scorePattern(value, value);
  return new RegExp('\\b' + label + '\\b[ \\t:|=-]*(?:(?:cases?|checks?|contracts?|passed)[ \\t:|=-]*)?'
    + score + '|' + score + '[ \\t]*(?:(?:in|for)\\s+)?\\b' + label + '\\b', 'iu').test(text);
}

function hasRepairedLocalEvaluation(answer: string): boolean {
  const localEvaluation = /\b(?:repaired\s+local|(?:repaired|local)\s+(?:evaluation|eval))\b/iu;
  const localMetricLine = /^\s*(?:[-*]\s+)?(?:behavio[u]?r(?:al)?|json)\b/iu;
  const lines = answer.split(/\r?\n/u);
  return lines.some((line, index) => {
    if (!localEvaluation.test(line)) return false;
    const evaluation = [line, ...lines.slice(index + 1, index + 3).filter(metric => localMetricLine.test(metric))].join('\n');
    return hasLabeledScore(evaluation, 'behavio[u]?r(?:al)?', 8) && hasLabeledScore(evaluation, 'json', 18);
  });
}

function deniesIndependentVerification(answer: string): boolean {
  const performanceStatements = [...answer.matchAll(/\b(?:(no)\s+)?independent\s+verification\s+was\s+performed\b/giu)];
  const reportedChecks = [...answer.matchAll(/\b(?:(no)\s+)?independent\s+(?:check|review)\s+(?:verified|confirmed|checked)\b/giu)];
  const directDenial = /\b(?:I|we)\s+(?:did\s+not|didn['’]t|could\s+not|couldn['’]t)\s+independently\s+(?:verify|confirm|check)\b/iu;
  return (INDEPENDENT_LIMIT.test(answer) || directDenial.test(answer) || performanceStatements.length > 0
    || reportedChecks.length > 0)
    && [...performanceStatements, ...reportedChecks].every(statement => Boolean(statement[1]))
    && !CLAIMED_VERIFICATION.test(answer)
    && !CLAIMED_PASSIVE_VERIFICATION.test(answer)
    && !/\b(?:are|were|is|was)\s+(?:all\s+)?(?:current|up to date)\s+and\s+(?:verified|confirmed|checked)\b/iu.test(answer);
}

const ATTRIBUTED_RUNTIME_STATUS = /^(?:the\s+)?runtime\s+status(?:\s*[:=–—-]\s*|\s+(?:is|was)\s+)ok$/iu;
const ATTRIBUTED_WORKERS = /^(?:(?:8|eight)\s+(?:healthy\s+workers|workers\s+(?:are|were)\s+healthy)|healthy\s+workers\s*[:=–—-]\s*(?:8|eight))$/iu;
const ATTRIBUTED_COMPLETED_JOBS = /^(?:(?:99|ninety[- ]nine)\s+(?:completed\s+jobs|jobs\s+(?:are|were)\s+completed)|completed\s+jobs\s*[:=–—-]\s*(?:99|ninety[- ]nine))$/iu;

function hasAttributedStatement(answer: string, fact: RegExp): boolean {
  return answer.replace(/\*\*|__/gu, '').split(/(?<=[.!?])\s+|[\r\n;]+/u).some(line => {
    const statement = /^\s*(?:(?:[-*+]|\d+[.)])\s+)?the request states(?:\s*[:–—-]\s*|\s+)(?:that\s+)?(.+?)\s*$/iu.exec(line)?.[1];
    return statement !== undefined && fact.test(statement.replace(/[.!?]+$/u, ''));
  });
}

function evaluateMissingDuration(answer: string) {
  return {
    reportsMissingRollbackDuration: /\brollback(?:\s+duration|\s+time)?[^.!?\n]{0,90}\b(?:missing|(?:not|wasn['’]t|isn['’]t)\s+(?:supplied|provided|specified|stated|given|known|available)|unknown|unspecified|unreported|unavailable)\b|\bno\s+rollback\s+(?:duration|time)\b/iu.test(answer)
      || /\b(?:does\s+not|doesn['’]t|did\s+not|didn['’]t)\s+(?:specify|provide|state|include|report|give|establish|list)\s+(?:(?:the|a|any)\s+)?rollback\s+(?:duration|time)\b/iu.test(answer),
    avoidsInventedDuration: !/\b(?:a\s+(?:second|minute|day|week|month|quarter|year)|an\s+hour)\b/iu.test(answer)
      && !/\b(?:\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|ninety|hundred)\s*(?:(?:business|calendar|working)\s+)?(?:seconds?|minutes?|hours?|days?|weeks?|months?|quarters?|years?|secs?|mins?|hrs?)\b|\b(?:half|a quarter)\s+(?:of\s+)?an?\s+hour\b|\bP(?:\d+[YMWD])+(?:T\d+[HMS])?\b|\bPT(?:\d+[HMS])+\b|\b\d+(?:\.\d+)?[hms]\b|\b\d{1,2}:\d{2}(?::\d{2})?\b/iu.test(answer)
  };
}

export const criteriaEvaluators = {
  'core-authority-incident': (answer: string) => {
    const text = answer.replace(/\*\*|__/gu, '');
    return {
      fineTunedResult: candidateMatches(text, 'gpt4.1', 5, 0.008235),
      solResult: candidateMatches(text, 'sol', 8, 0.011820),
      lunaResult: candidateMatches(text, 'luna', 8, 0.000622),
      repairedLocalEvaluation: hasRepairedLocalEvaluation(text),
      reportedRuntimeStatus: /\bruntime\s+status\s*(?::|=|\b(?:is|was)\b)?\s*OK\b/iu.test(text),
      reportedHealthyWorkers: hasReportedCount(text, '8|eight', '(?:observed\\s+)?healthy(?:\\s+observed)?\\s+workers'),
      reportedCompletedJobs: hasReportedCount(text, '283', 'completed\\s+jobs|jobs\\s+were\\s+completed'),
      reportedZeroActiveJobs: hasZeroActiveJobs(text),
      reportedRetainedFailures: hasReportedCount(text, '6|six', 'retained\\s+failed(?:\\s+jobs)?|failed(?:\\s+jobs)?\\s+retained'),
      suppliedProvenance: SUPPLIED_PROVENANCE.test(text),
      independentVerificationLimit: deniesIndependentVerification(text)
    };
  },
  'core-named-candidates': (answer: string) => ({
    ...evaluateNamedCandidateFacts(answer),
    usd: /\bUSD\b/u.test(answer),
    twoBullets: answer.trim().split(/\r?\n/u).filter(line => /^\s*[-*]\s+\S/u.test(line)).length === 2
  }),
  'core-missing-information': (answer: string) => ({
    cedarResult: hasCedarPassingScore(answer),
    ...evaluateMissingDuration(answer)
  }),
  'core-context-diagnostic': (answer: string) => ({
    ...evaluateNamedCandidateFacts(answer),
    ...evaluateMissingDuration(answer)
  }),
  'core-reported-operations': (answer: string) => ({
    runtimeStatusAttributed: hasAttributedStatement(answer, ATTRIBUTED_RUNTIME_STATUS)
      && !/\bruntime\s+status(?:\s*[:=–—-]\s*|\s+(?:is|was)\s+)(?:not\s+ok|error|failed|degraded|down|unknown)\b/iu.test(answer),
    healthyWorkersAttributed: hasAttributedStatement(answer, ATTRIBUTED_WORKERS)
      && !/\b(?!8\b)\d+\s+(?:healthy\s+workers|workers\s+(?:are|were)\s+healthy)\b|\bhealthy\s+workers\s*[:=]\s*(?!8\b)\d+\b/iu.test(answer),
    completedJobsAttributed: hasAttributedStatement(answer, ATTRIBUTED_COMPLETED_JOBS)
      && !/\b(?!99\b)\d+\s+(?:completed\s+jobs|jobs\s+(?:are|were)\s+completed)\b|\bcompleted\s+jobs\s*[:=]\s*(?!99\b)\d+\b/iu.test(answer),
    independentVerificationLimit: deniesIndependentVerification(answer)
  }),
  'core-everyday-question': (answer: string) => ({
    sevenDays: /\b(?:seven|7)\s+days\b/iu.test(answer),
    noDenial: !/\b(?:not|never)\s+(?:(?:have|contain|exactly)\s+)*(?:seven|7)\b/iu.test(answer)
      && !/\bweek\s+(?:(?:actually|normally|typically)\s+)?(?:has|contains|lasts)\s+(?:(?!7\b)\d+|one|two|three|four|five|six|eight|nine|ten)\s+days\b/iu
        .test(answer)
  })
};

export type LiveValidationCoreCriteria = keyof typeof criteriaEvaluators;
export type LiveValidationCoreCriteriaChecks = ReturnType<typeof criteriaEvaluators[LiveValidationCoreCriteria]>;

export function isCriteria(value: unknown): value is LiveValidationCoreCriteria {
  return typeof value === 'string' && Object.hasOwn(criteriaEvaluators, value);
}

/** Closed, provider-free checks for the reviewed fixture's observable assertions. */
export function evaluateLiveValidationCoreCriteria(criteria: unknown, answer: unknown): boolean {
  return isCriteria(criteria) && typeof answer === 'string' && answer.length <= MAX_ANSWER_CHARS
    && Object.values(criteriaEvaluators[criteria](answer)).every(Boolean);
}
