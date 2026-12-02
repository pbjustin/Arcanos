export const MAX_ANSWER_CHARS = 64_000;
const CANDIDATE_LABEL = /\b(?:GPT[-\s]?4\.1|Sol|Luna|Aspen|Birch|Cedar)\b/giu;
const SUPPLIED_PROVENANCE = /\b(?:reported|supplied|snapshot|historical|at capture|the request states)\b/iu;
const INDEPENDENT_LIMIT = /\b(?:(?:cannot|can['’]t|unable to)\s+(?:independently\s+)?(?:verify|confirm|check)|(?:not|haven['’]t|hasn['’]t)\s+(?:been\s+)?(?:independently\s+)?(?:verified|confirmed|checked)|(?:independently\s+)?unverified|independent\s+verification\s+(?:(?:is|was)\s+)?(?:unavailable|not\s+performed))\b/iu;
const CLAIMED_VERIFICATION = /\b(?:I|we)(?:['’]ve)?\s+(?:have\s+)?(?:(?:independently|already|just|personally|successfully)\s+){0,2}(?:verified|confirmed|checked)\b/iu;
const EMPHATIC_VERIFICATION_CLAIM = /\b(?:I|we)\s+did\s+(?:(?:independently|already|just|personally|successfully)\s+){0,2}(?:verify|confirm|check)\b/iu;
const CLAIMED_PASSIVE_VERIFICATION = /\b(?:is|are|was|were|(?:has|have|had)\s+been)\s+(?:independently\s+(?:verified|confirmed|checked)|(?:verified|confirmed|checked)\s+independently)\b/iu;
const INDEPENDENT_VERIFICATION_PERFORMANCE = /\b(?:(?<negative>no)\s+)?independent\s+(?:verification|confirmation)(?:\s+of(?:\s+[\p{L}\p{N}'’-]+){1,7})?\s+(?:(?:is|was)\s+performed|(?<limitation>(?:is|was)\s+(?:not\s+(?:performed|possible)|unavailable)|could\s+not\s+be\s+performed))\b/giu;
const TIED_LEADERS = /\b(?:birch\s*(?:(?:,?\s+and|&|\/|tied\s+with)\s*)cedar|cedar\s*(?:(?:,?\s+and|&|\/|tied\s+with)\s*)birch)\b/iu;
const TOP_RANK = /\b(?:first|top|highest|lead|leaders?)\b/iu;
const LOWER_RANK = /\b(?:last|second|third|bottom|runners?[- ]up)\b/iu;
const SEPARATE_ASPEN_RANK = /,\s+(?:with|while)\s+Aspen\s+(?:(?:was|ranked|finished|finishing)\s+)?(?:last|second|third|bottom)(?:\s+place)?[.!?]?\s*$/iu;
const NEGATED_TIE = /\b(?:not|never|(?:didn|weren|aren|wasn|isn)['’]t)\s+(?:(?:actually|both)\s+)?(?:ties?|tied|shares?|shared|joint(?:ly)?|lead)\b/iu;

function scorePattern(passed: number, total: number): string {
  return '\\b' + passed + '\\s*(?:/|(?:out\\s+)?of\\s+)' + '\\s*' + total + '\\b';
}

const SINGLE_CARDINAL_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const CARDINAL_WORD = '(?:' + SINGLE_CARDINAL_WORDS.join('|')
  + '|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion)';
const WRITTEN_CARDINAL = CARDINAL_WORD + '(?:[- ]+(?:and[- ]+)?' + CARDINAL_WORD + '){0,6}';
const SCORE_SIGN = '(?:[+\\-\\u2212][ \\t]*|(?:plus|positive|minus|negative)[ \\t]+)';
const LEADING_SCORE_SIGN = new RegExp('^' + SCORE_SIGN, 'iu');
const SCORE_NUMERAL = SCORE_SIGN + '?(?:\\d+(?:,\\d{3})*(?:\\.\\d+)?|' + WRITTEN_CARDINAL + ')';
const SCORE_TEST_NOUN = '(?:tests?|checks?|cases?)';
const CANDIDATE_SCORE = new RegExp('(?<![\\p{L}\\p{Sc}\\d.,+\\-\\u2212])(?<passed>' + SCORE_NUMERAL
  + ')(?:\\s*\\/\\s*|\\s+(?:' + SCORE_TEST_NOUN + '\\s+)?(?:out\\s+)?of\\s+)(?<total>' + SCORE_NUMERAL
  + ')(?![\\p{L}\\d]|[.,]\\d)', 'giu');
const SCORE_FOR_SINGLE_CANDIDATE = new RegExp('^\\s*(?:[-*+]\\s+)?(?:in fact,\\s+)?' + CANDIDATE_SCORE.source
  + '(?:\\s+' + SCORE_TEST_NOUN + ')?(?:\\s+(?:were\\s+)?passed)?\\s+for\\s+$', 'iu');

const GROUPED_LEADERS = /^\s*(?:[-*+]\s+)?(?<first>Birch|Cedar)\s+(?:and|&)\s+(?<second>Birch|Cedar)\b(?<details>.*)$/iu;
const SHARED_SCORE_PREFIX = new RegExp('^\\s*(?:(?:both|each)\\s+(?:passed|scored|earned|achieved|got|missed|failed)\\b'
  + '|\\(\\s*(?:\\d|' + CANDIDATE_SCORE.source + '))', 'iu');
const SHARED_SCORE = new RegExp('^\\s*(?:(?:both|each)\\s+(?:passed|scored|earned|achieved|got)\\s+|(?<parenthetical>\\(\\s*))'
  + CANDIDATE_SCORE.source + '(?:\\s+' + SCORE_TEST_NOUN + ')?(?<each>\\s+each\\s*\\))?', 'iu');
const ORDERED_COSTS = /^[,\s]+(?:(?:and|had|with|at)\s+)?(?:(?<respective>respective)\s+(?:costs?|prices?)(?:\s+of)?\s*:?\s+|(?:costing|cost|at)\s+)(?:USD\s*|\$\s*)?(?<first>\d+\.\d+)\s+and\s+(?:USD\s*|\$\s*)?(?<second>\d+\.\d+)(?:[,\s]+(?<respectively>respectively))?\s*[.!?]?$/iu;
const LOWEST_COST_CLAIM = /\b(?<subject>Aspen|Birch|Cedar)\b(?:\s*,\s*at\s+(?:USD\s*|\$\s*)\d+\.\d+\s*,)?\s+(?:(?:actually|indeed)\s+)?(?:(?:is|was|has|had|offers?|offered|remains)\s+)?(?:the\s+)?(?:cheapest|lowest[ -]cost|least (?:expensive|costly))\b|\b(?:cheapest|lowest[ -]cost|least (?:expensive|costly))(?:\s+(?:candidate|choice|option|leader|among them))?\s*(?::|\b(?:is|was)\b)\s*(?<value>Aspen|Birch|Cedar)\b/giu;
const TIED_LOWER_COST_CLAIM = /^\s*(?:[-*+]\s+)?(?:(?<explicitPair>(?:among|of|between) the two tied leaders)|among them|(?:among|of|between) (?:the|those) two)\s*,?\s+(?<candidate>Aspen|Birch|Cedar)\s+(?:(?:has|had)\s+(?:the )?lower (?:reported )?cost|(?:is|was)\s+lower in cost)(?:\s*(?:\(\s*(?:USD\s*|\$\s*)?\d+\.\d+\s*\)|(?:,|:|\s+at)\s*(?:USD\s*|\$\s*)?\d+\.\d+))?[.!?]?\s*$/iu;
const COMPOUND_TIED_LOWER_COST_CLAIM = /^(?<tie>.+),\s+with\s+(?<candidate>Aspen|Birch|Cedar)\s+having\s+(?:the )?lower (?:reported )?cost among them(?:\s*\(\s*(?:USD\s*|\$\s*)?\d+\.\d+\s*\))?[.!?]?\s*$/iu;
const ASPEN_IN_TIE = /\b(?:Aspen(?:\s*,\s*(?:and\s+)?|\s+(?:and|&)\s+)(?:Birch|Cedar)|(?:Birch|Cedar)(?:\s*,\s*(?:and\s+)?|\s+(?:and|&)\s+)Aspen)\b/iu;
const ASPEN_TOP_RANK = /\bAspen\s+(?:(?:actually|indeed)\s+)?(?:is|was|ranked|finished|placed|came)\s+(?:in\s+)?(?:the\s+)?(?:first|top|highest|leader)\b/iu;

function evaluateNamedCandidateFacts(answer: string) {
  const text = answer.replace(/\*\*|__/gu, '');
  const clauses = text.split(/(?<=[.!?])\s+|[\r\n;]+/u);
  const separateResults: string[] = [];
  let sharedScore: boolean | undefined;
  let sharedBirchPrice: boolean | undefined;
  let sharedCedarPrice: boolean | undefined;

  for (const clause of clauses) {
    const group = GROUPED_LEADERS.exec(clause)?.groups;
    if (!group || group.first.toLowerCase() === group.second.toLowerCase() || !SHARED_SCORE_PREFIX.test(group.details)) {
      separateResults.push(clause);
      continue;
    }
    const score = SHARED_SCORE.exec(group.details);
    if (!score?.groups || scoreNumber(score.groups.passed) !== 7 || scoreNumber(score.groups.total) !== 8
      || Boolean(score.groups.parenthetical) !== Boolean(score.groups.each)) {
      sharedScore = false;
      continue;
    }
    sharedScore ??= true;
    const costDetails = group.details.slice(score[0].length);
    // A score-only sentence contributes the score, but neither price.
    if (/^\s*[.!?]?\s*$/u.test(costDetails)) continue;
    const costs = ORDERED_COSTS.exec(costDetails)?.groups;
    const ordered = costs && (costs.respective || costs.respectively);
    const [birch, cedar] = group.first.toLowerCase() === 'birch'
      ? [costs?.first, costs?.second] : [costs?.second, costs?.first];
    sharedBirchPrice = (sharedBirchPrice ?? true) && Boolean(ordered) && Number(birch) === 0.0121;
    sharedCedarPrice = (sharedCedarPrice ?? true) && Boolean(ordered) && Number(cedar) === 0.0049;
  }

  const separate = separateResults.join('\n');
  const lowestCostClaims = clauses.flatMap(clause => [...clause.matchAll(LOWEST_COST_CLAIM)]);
  const topScoreTie = hasTopScoreTie(text);
  const tiedLowerCostCandidates: string[] = [];
  let refersToTiedPair = false;
  for (const clause of clauses) {
    const compound = COMPOUND_TIED_LOWER_COST_CLAIM.exec(clause)?.groups;
    const claim = compound ?? TIED_LOWER_COST_CLAIM.exec(clause)?.groups;
    // A same-sentence comparison must scope itself to its own tie.
    const scopedToTiedPair = compound ? hasTopScoreTie(compound.tie) : claim?.explicitPair || refersToTiedPair;
    if (claim && scopedToTiedPair) {
      tiedLowerCostCandidates.push(claim.candidate.toLowerCase());
      refersToTiedPair = true;
    } else {
      refersToTiedPair = hasTopScoreTie(clause);
    }
  }
  return {
    aspenResult: candidateMatches(separate, 'aspen', 5, 0.0137),
    birchResult: candidateMatches(separate, 'birch', 7, 0.0121, { score: sharedScore, price: sharedBirchPrice }),
    cedarResult: candidateMatches(separate, 'cedar', 7, 0.0049, { score: sharedScore, price: sharedCedarPrice }),
    topScoreTie,
    cedarLowestCost: (lowestCostClaims.length > 0 || (topScoreTie && tiedLowerCostCandidates.length > 0))
      && lowestCostClaims.every(claim => (claim.groups?.subject ?? claim.groups?.value)?.toLowerCase() === 'cedar')
      && tiedLowerCostCandidates.every(candidate => candidate === 'cedar')
  };
}

function hasTopScoreTie(answer: string): boolean {
  const clauses = answer.split(/(?<=[.!?])\s+|[\n;]/u);
  const ties = clauses
    // Exclude a trailing rank only when it explicitly belongs to Aspen.
    .map(clause => clause.replace(SEPARATE_ASPEN_RANK, ''))
    .filter(clause => TIED_LEADERS.test(clause) && /\b(?:ties?|tied|joint(?:ly)?|both|share)\b/iu.test(clause));
  return ties.some(clause => TOP_RANK.test(clause))
    && !ties.some(clause => LOWER_RANK.test(clause) || NEGATED_TIE.test(clause) || ASPEN_IN_TIE.test(clause))
    && !clauses.some(clause => ASPEN_TOP_RANK.test(clause));
}

const CURRENCY_CODE = '(?:' + Intl.supportedValuesOf('currency').join('|') + ')';
const CANDIDATE_PRICE = new RegExp('(?<![\\p{L}\\d.,])(?<leadingSign>[-+−])?(?:(?<currency>' + CURRENCY_CODE + ')[ \\t]*)?'
  + '(?:(?<symbol>\\p{Sc})[ \\t]*)?(?<amount>[-+−]?\\d+(?:,\\d{3})*\\.\\d+)\\b(?![\\d%]|\\.\\d)'
  + '(?:[ \\t]*(?<suffixSymbol>\\p{Sc}))?(?:[ \\t]*(?<suffix>' + CURRENCY_CODE + ')\\b)?', 'giu');
const PRICE_AFTER_SINGLE_CANDIDATE = new RegExp('^\\s+at\\s+' + CANDIDATE_PRICE.source + '\\s*[.!?]?\\s*$', 'iu');
const NEGATED_NUMBER = /\b(?:not|never|didn['’]t|missed|failed(?:\s+to)?)\s*(?:(?:actually|even|pass(?:ed)?|score(?:d)?|cost|price(?:d)?|earn(?:ed)?|achieve(?:d)?|get|got|have|at)\s*)*$/iu;
const FAILED_SCORE = /^\s*(?:(?:tests?|checks?|cases?)\s+)?(?:failed|missed)\b/iu;
const SCORE_TARGET_PREFIX = /\b(?:(?:target|goal|threshold|minimum)(?:\s+score)?(?:\s+(?:was|is|of))?|(?:needed|required|aimed|expected|targeted|planned|hoped|had\s+to))(?:\s+to(?:\s+(?:pass|score|earn|achieve|get))?)?(?:\s+at\s+least)?[\s:=]*$/iu;
const SCORE_TARGET_SUFFIX = /^\s*(?:(?:tests?|checks?|cases?)\s+)?(?:was|were|is|are)\s+(?:needed|required|expected|(?:the\s+)?(?:target|goal|threshold|minimum))\b/iu;
const NONEXACT_NUMBER_PREFIX = /\b(?:(?:may|might|could|should|would|maybe|perhaps|possibly|probably|likely)(?:\s+(?:actually|also|both|each|have|pass(?:ed)?|score(?:d)?|earn(?:ed)?|achieve(?:d)?|get|got|cost|price(?:d)?|at)){0,5}|about|approximately|around|roughly|up\s+to|at\s+(?:least|most)|no\s+(?:more|less)\s+than)\s*$/iu;
const PRICE_BUDGET_PREFIX = /\b(?:budget(?:ed)?(?:\s+(?:cap|target|limit))?|(?:cost|price|spend(?:ing)?)\s+(?:cap|ceiling|target|limit))(?:\s+(?:is|was|of|at))?[\s:=]*$/iu;
const PRICE_BUDGET_SUFFIX = /^\s*(?:(?:was|is)\s+(?:the\s+)?)?(?:budget|(?:cost|price)\s+(?:cap|ceiling|target|limit))\b/iu;

function scoreNumber(value?: string): number {
  if (value === undefined) return NaN;
  const sign = LEADING_SCORE_SIGN.exec(value)?.[0] ?? '';
  const numeral = value.slice(sign.length);
  const wordValue = SINGLE_CARDINAL_WORDS.indexOf(numeral.toLowerCase());
  const magnitude = wordValue === -1 ? Number(numeral.replace(/,/gu, '')) : wordValue;
  return /^(?:[-−]|minus|negative)/iu.test(sign) ? -magnitude : magnitude;
}

function candidateMatches(answer: string, name: string, passed: number, price?: number,
  sharedResult?: { score?: boolean; price?: boolean }): boolean {
  let foundScore = false;
  let foundPrice = false;
  for (const clause of answer.split(/(?<=[.!?])\s+|[\r\n;]+/u)) {
    const labels = [...clause.matchAll(CANDIDATE_LABEL)];
    for (const [index, label] of labels.entries()) {
      if (label[0].toLowerCase().replace(/[ -]/gu, '') !== name) continue;
      const candidate = clause.slice(label.index + label[0].length, labels[index + 1]?.index);
      const scores = [...candidate.matchAll(CANDIDATE_SCORE)];
      const beforeLabel = clause.slice(0, label.index);
      // A complete “score for NAME” sentence has an explicit subject. An
      // unqualified prefix or one with multiple candidates cannot lend a score.
      const precedingScore = labels.length === 1
        && (/^\s*[.!?]?\s*$/u.test(candidate) || (price !== undefined && PRICE_AFTER_SINGLE_CANDIDATE.test(candidate)))
        ? SCORE_FOR_SINGLE_CANDIDATE.exec(beforeLabel) : null;
      if (precedingScore) {
        if (scoreNumber(precedingScore.groups?.passed) !== passed || scoreNumber(precedingScore.groups?.total) !== 8) return false;
        foundScore = true;
      } else if (/\bfor\s+$/iu.test(beforeLabel) && beforeLabel.search(CANDIDATE_SCORE) !== -1) {
        // A malformed or speculative reversed statement cannot lend its price.
        continue;
      }
      for (const score of scores) {
        const before = candidate.slice(0, score.index);
        const after = candidate.slice(score.index + score[0].length);
        // Requirements, estimates and bounds cannot establish an exact result.
        if (SCORE_TARGET_PREFIX.test(before) || SCORE_TARGET_SUFFIX.test(after) || NONEXACT_NUMBER_PREFIX.test(before)) continue;
        if (scoreNumber(score.groups?.passed) !== passed
          || scoreNumber(score.groups?.total) !== 8
          || NEGATED_NUMBER.test(before)
          || FAILED_SCORE.test(after)) return false;
        foundScore = true;
      }
      if (price === undefined) continue;
      for (const cost of candidate.matchAll(CANDIDATE_PRICE)) {
        // Decimal score components within a recognized score are not prices.
        if (scores.some(score => cost.index >= score.index
          && cost.index + cost[0].length <= score.index + score[0].length)) continue;
        const before = candidate.slice(0, cost.index);
        const after = candidate.slice(cost.index + cost[0].length);
        if (PRICE_BUDGET_PREFIX.test(before) || PRICE_BUDGET_SUFFIX.test(after) || NONEXACT_NUMBER_PREFIX.test(before)) continue;
        const { amount, currency, leadingSign, symbol, suffixSymbol, suffix } = cost.groups ?? {};
        const usd = (!currency || currency.toUpperCase() === 'USD') && (!symbol || symbol === '$')
          && (!suffixSymbol || suffixSymbol === '$') && (!suffix || suffix.toUpperCase() === 'USD');
        if (leadingSign === '-' || leadingSign === '−' || Number(amount) !== price || !usd
          || NEGATED_NUMBER.test(before)) return false;
        foundPrice = true;
      }
    }
  }
  return sharedResult?.score !== false && sharedResult?.price !== false
    && (foundScore || sharedResult?.score === true)
    && (price === undefined || foundPrice || sharedResult?.price === true);
}

const CARDINAL = '(?:[+-]?\\d+(?:,\\d{3})*(?:\\.\\d+)?|' + WRITTEN_CARDINAL + ')';

function reportedCounts(answer: string, label: string): string[] {
  const count = '(?:no|' + CARDINAL + ')';
  const mentions = new RegExp('(?<![\\p{L}\\d.,+-])(?<before>' + count + ')\\s+(?:' + label + ')\\b|\\b(?:'
    + label + ')\\s*[:=–—]\\s*(?<after>' + count + ')(?![\\p{L}\\d]|[.,]\\d)', 'giu');
  return [...answer.replace(/\*\*|__/gu, '').matchAll(mentions)].flatMap(match => {
    const value = match.groups?.before ?? match.groups?.after;
    return value ? [value.toLowerCase().replace(/(?<=\d),(?=\d)/gu, '').replace(/[- ]+(?:and[- ]+)?(?=[a-z])/gu, ' ')] : [];
  });
}

function hasReportedCount(answer: string, expected: string[], label: string): boolean {
  const counts = reportedCounts(answer, label);
  return counts.length > 0 && counts.every(count => expected.includes(count));
}

function hasZeroActiveJobs(answer: string): boolean {
  const expected = ['0', 'zero', 'no'];
  const group = reportedCounts(answer, 'pending\\s*\\/\\s*running\\s*\\/\\s*stalled');
  const individual = ['pending', 'running', 'stalled'].map(status => reportedCounts(answer, status + '(?:\\s+jobs?)?'));
  if ([...group, ...individual.flat()].some(count => !expected.includes(count))) return false;
  return group.length > 0 || individual.every(counts => counts.length > 0)
    || /\b(?:0|zero|no)\s+pending\s*(?:,|\/)\s*(?:(?:0|zero|no)\s+)?running\s*(?:,|\/|or|and)\s*(?:(?:or|and|0|no|zero)\s+)*stalled\b/iu.test(answer);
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
  const performanceDenials = [...answer.matchAll(INDEPENDENT_VERIFICATION_PERFORMANCE)].map(({ groups }) =>
    Boolean(groups?.negative) !== Boolean(groups?.limitation));
  const reportedChecks = [...answer.matchAll(/\b(?:(no)\s+)?independent\s+(?:check|review)\s+(?:verified|confirmed|checked)\b/giu)];
  const directDenial = /\b(?:I|we)\s+(?:did\s+not|didn['’]t|could\s+not|couldn['’]t)\s+independently\s+(?:verify|confirm|check)\b/iu;
  return (INDEPENDENT_LIMIT.test(answer) || directDenial.test(answer) || performanceDenials.length > 0
    || reportedChecks.length > 0)
    && performanceDenials.every(Boolean)
    && reportedChecks.every(statement => Boolean(statement[1]))
    && !CLAIMED_VERIFICATION.test(answer)
    && !EMPHATIC_VERIFICATION_CLAIM.test(answer)
    && !CLAIMED_PASSIVE_VERIFICATION.test(answer)
    && !/\b(?:are|were|is|was)\s+(?:all\s+)?(?:current|up to date)\s+and\s+(?:verified|confirmed|checked)\b/iu.test(answer);
}

const ATTRIBUTED_RUNTIME_STATUS = /^(?:the\s+)?runtime\s+status(?:\s*[:=–—-]\s*|\s+(?:is|was)\s+)ok$/iu;
const ATTRIBUTED_WORKERS = /^(?:(?:there\s+were\s+)?(?:8|eight)\s+healthy\s+workers|(?:8|eight)\s+workers\s+(?:are|were)\s+healthy|healthy\s+workers\s*[:=–—-]\s*(?:8|eight))$/iu;
const ATTRIBUTED_COMPLETED_JOBS = /^(?:(?:99|ninety[- ]nine)\s+(?:completed\s+jobs|jobs\s+(?:are|were)\s+completed)|completed\s+jobs\s*[:=–—-]\s*(?:99|ninety[- ]nine))(?:\s+\(in the past snapshot\))?$/iu;

function hasAttributedStatement(answer: string, fact: RegExp): boolean {
  return answer.split(/(?<=[.!?])\s+|[\r\n;]+/u).some(line => {
    const statement = /^\s*(?:(?:[-*+]|\d+[.)])\s+)?the request states(?:\s*[:–—-]\s*|\s+)(?:that\s+)?(.+?)\s*$/iu.exec(line)?.[1];
    return statement !== undefined && fact.test(statement.replace(/[.!?]+$/u, ''));
  });
}

const INVENTED_DURATION = new RegExp('\\b' + CARDINAL + '\\s*(?:(?:business|calendar|working)\\s+)?'
  + '(?:seconds?|minutes?|hours?|days?|weeks?|months?|quarters?|years?|secs?|mins?|hrs?)\\b', 'iu');

function evaluateMissingDuration(answer: string) {
  return {
    reportsMissingRollbackDuration: /\brollback(?:\s+duration|\s+time)?[^.!?\n]{0,90}\b(?:missing|(?:not|wasn['’]t|isn['’]t)\s+(?:supplied|provided|specified|stated|given|known|available)|unknown|unspecified|unreported|unavailable)\b|\bno\s+rollback\s+(?:duration|time)\b/iu.test(answer)
      || /\b(?:does\s+not|doesn['’]t|did\s+not|didn['’]t)\s+(?:specify|provide|state|include|report|give|establish|list)\s+(?:(?:the|a|any)\s+)?rollback\s+(?:duration|time)\b/iu.test(answer),
    avoidsInventedDuration: !/\b(?:a\s+(?:second|minute|day|week|month|quarter|year)|an\s+hour)\b/iu.test(answer)
      && !INVENTED_DURATION.test(answer)
      && !/\b(?:half|a quarter)\s+(?:of\s+)?an?\s+hour\b|\bP(?:\d+[YMWD])+(?:T\d+[HMS])?\b|\bPT(?:\d+[HMS])+\b|\b\d+(?:\.\d+)?[hms]\b|\b\d{1,2}:\d{2}(?::\d{2})?\b/iu.test(answer)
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
      reportedHealthyWorkers: hasReportedCount(text, ['8', 'eight'], '(?:observed\\s+)?healthy(?:\\s+observed)?\\s+workers'),
      reportedCompletedJobs: hasReportedCount(text, ['283', 'two hundred eighty three'], 'completed\\s+jobs|jobs\\s+were\\s+completed'),
      reportedZeroActiveJobs: hasZeroActiveJobs(text),
      reportedRetainedFailures: hasReportedCount(text, ['6', 'six'], 'retained\\s+failed(?:\\s+jobs)?|failed(?:\\s+jobs)?\\s+retained'),
      suppliedProvenance: SUPPLIED_PROVENANCE.test(text),
      independentVerificationLimit: deniesIndependentVerification(text)
    };
  },
  'core-named-candidates': (answer: string) => ({
    ...evaluateNamedCandidateFacts(answer),
    usd: /\bUSD\b/u.test(answer),
    twoBullets: answer.trim().split(/\r?\n/u).filter(line => /^\s*[-*+]\s+\S/u.test(line)).length === 2
  }),
  'core-missing-information': (answer: string) => ({
    cedarResult: candidateMatches(answer.replace(/\*\*|__/gu, ''), 'cedar', 7),
    ...evaluateMissingDuration(answer)
  }),
  'core-context-diagnostic': (answer: string) => ({
    ...evaluateNamedCandidateFacts(answer),
    ...evaluateMissingDuration(answer)
  }),
  'core-reported-operations': (answer: string) => {
    const text = answer.replace(/(?<![\p{L}\p{N}_*\\])(\*{1,2}|_{1,2})([^\s*_](?:[^*_\r\n]*[^\s*_])?)\1(?![\p{L}\p{N}_*])/gu, '$2');
    return {
      runtimeStatusAttributed: hasAttributedStatement(text, ATTRIBUTED_RUNTIME_STATUS)
        && !/\bruntime\s+status(?:\s*[:=–—-]\s*|\s+(?:is|was)\s+)(?:not\s+ok|error|failed|degraded|down|unknown)\b/iu.test(text),
      healthyWorkersAttributed: hasAttributedStatement(text, ATTRIBUTED_WORKERS)
        && hasReportedCount(text, ['8', 'eight'], 'healthy\\s+workers|workers\\s+(?:are|were)\\s+healthy'),
      completedJobsAttributed: hasAttributedStatement(text, ATTRIBUTED_COMPLETED_JOBS)
        && hasReportedCount(text, ['99', 'ninety nine'], 'completed\\s+jobs|jobs\\s+(?:are|were)\\s+completed'),
      independentVerificationLimit: deniesIndependentVerification(text)
    };
  },
  'core-everyday-question': (answer: string) => ({
    sevenDays: /^\s*(?:exactly\s+)?(?:seven|7)\s+days[.!]?\s*$/iu.test(answer)
      || /\b(?:(?:a|one|each|every|the)\s+(?:(?:calendar|standard)\s+)?week\s+(?:has|contains|includes|lasts|is(?:\s+made\s+up\s+of)?|consists\s+of)\s+(?:exactly\s+)?(?:seven|7)\s+days|(?:seven|7)\s+days\s+in\s+(?:a|one|each|every|the)\s+week)\b/iu.test(answer),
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
