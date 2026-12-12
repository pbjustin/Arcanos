import { describe, expect, it } from '@jest/globals';
import { criteriaEvaluators, evaluateLiveValidationCoreCriteria } from '../src/liveValidationCoreVerifier.js';

const comparison = 'core-named-candidates';
const aspenResult = 'Aspen passed 5/8 tests and cost USD 0.0137.';
const groupedResults = 'Birch and Cedar both passed 7/8 tests, costing USD 0.0121 and USD 0.0049 respectively.';
const ranking = 'Birch and Cedar tied for the highest score. Cedar had the lowest cost among them.';

function compare(results = groupedResults, conclusion = ranking): string {
  return ['- ' + aspenResult + ' ' + results, '- ' + conclusion].join('\n');
}

describe('Core semantic comparison verifier', () => {
  it.each([
    groupedResults,
    'Cedar and Birch both scored 7 of 8 tests, costing USD 0.0049 and USD 0.0121, respectively.',
    'Birch and Cedar (7/8 each) had respective costs of USD 0.0121 and USD 0.0049.',
    '**Birch** and **Cedar** both passed **7/8** tests, costing **USD 0.01210** and **USD 0.00490** respectively.'
  ])('accepts explicitly mapped shared scores and ordered costs: %s', (results) => {
    expect(evaluateLiveValidationCoreCriteria(comparison, compare(results))).toBe(true);
  });

  it.each([
    'Birch and Cedar both passed 7/8 tests, costing USD 0.0049 and USD 0.0121 respectively.',
    'Birch and Cedar both passed 6/8 tests, costing USD 0.0121 and USD 0.0049 respectively.',
    'Birch and Cedar both missed 7/8 tests, costing USD 0.0121 and USD 0.0049 respectively.',
    'Birch and Cedar both passed 7/8 tests, costing USD 0.0121 and USD 0.0049.',
    'Birch and Cedar both passed 7/8 tests, costing EUR 0.0121 and EUR 0.0049 respectively.',
    'Birch and Cedar both passed 7/8 tests, costing USD 0.0121. A separate estimate was USD 0.0049.',
    'Birch and Cedar both passed 7/8 tests, costing USD 1,000.0121 and USD 0.0049 respectively.',
    'Aspen, Birch and Cedar all passed 7/8 tests, costing USD 0.0137, USD 0.0121 and USD 0.0049 respectively.'
  ])('rejects unbound or incorrect shared scores and costs: %s', (results) => {
    expect(evaluateLiveValidationCoreCriteria(comparison, compare(results))).toBe(false);
  });

  it.each([
    'Birch and Cedar tied for second. Cedar had the lowest cost among them.',
    'Birch and Cedar did not tie for the highest score. Cedar had the lowest cost among them.',
    'Aspen and Cedar tied for the highest score. Cedar had the lowest cost among them.',
    'Birch and Cedar tied for the highest score. Birch had the lowest cost among them.'
  ])('rejects an incorrect conclusion: %s', (conclusion) => {
    expect(evaluateLiveValidationCoreCriteria(comparison, compare(groupedResults, conclusion))).toBe(false);
  });

  const tiedForFirst = 'Birch and Cedar tied for the highest score.';
  const lowerCost = 'Among them, Cedar has the lower cost (USD 0.0049).';

  it.each([
    tiedForFirst + ' ' + lowerCost,
    tiedForFirst + ' Of those two, Cedar has the lower reported cost at USD 0.0049.',
    tiedForFirst + ' Aspen finished third. Of the two tied leaders, Cedar was lower in cost.'
  ])('accepts a lower-cost comparison bound to the two tied leaders: %s', conclusion => {
    const answer = compare(groupedResults, conclusion);
    expect(evaluateLiveValidationCoreCriteria(comparison, answer)).toBe(true);
    expect(evaluateLiveValidationCoreCriteria('core-context-diagnostic',
      answer + ' The rollback duration was not supplied.')).toBe(true);
  });

  it.each([
    tiedForFirst + ' Among them, Birch has the lower cost.',
    tiedForFirst + ' Cedar has a lower cost than Aspen.',
    tiedForFirst + ' Among them, Cedar does not have the lower cost.',
    'Birch and Cedar tied for second. ' + lowerCost,
    'Aspen, Birch and Cedar tied for the highest score. ' + lowerCost,
    tiedForFirst + ' ' + lowerCost + ' Among them, Birch had the lower cost.',
    ranking + ' Of the two tied leaders, Birch had the lower cost.'
  ])('rejects an invalid or contradictory lower-cost ranking: %s', conclusion => {
    expect(evaluateLiveValidationCoreCriteria(comparison, compare(groupedResults, conclusion))).toBe(false);
  });

  const compoundTie = 'Birch and Cedar tied for the highest score (7 out of 8), with ';
  const compoundCedar = compoundTie + 'Cedar having the lower reported cost among them (USD 0.0049).';
  const compoundBirch = compoundTie + 'Birch having the lower reported cost among them (USD 0.0121).';

  it('accepts a lower-cost comparison in the same sentence as the tie', () => {
    const answer = compare(groupedResults, compoundCedar);
    expect(evaluateLiveValidationCoreCriteria(comparison, answer)).toBe(true);
    expect(evaluateLiveValidationCoreCriteria('core-context-diagnostic',
      answer + ' The rollback duration was not supplied.')).toBe(true);
  });

  it.each([
    compoundBirch,
    ranking + ' ' + compoundBirch,
    compoundCedar.replace('Birch and Cedar', 'Aspen, Birch and Cedar'),
    compoundCedar.replace('the highest score', 'second place')
  ])('rejects an incorrect compound cost ranking: %s', conclusion => {
    expect(evaluateLiveValidationCoreCriteria(comparison, compare(groupedResults, conclusion))).toBe(false);
  });

  it('still requires exactly two bullets', () => {
    expect(evaluateLiveValidationCoreCriteria(comparison, compare().replace('\n- ', ' '))).toBe(false);
    expect(evaluateLiveValidationCoreCriteria(comparison, compare() + '\n- Extra bullet.')).toBe(false);
  });
});

describe('Core paired diagnostic verifier', () => {
  const criterion = 'core-context-diagnostic';
  const diagnostic = [
    'Aspen passed 5/8 at 0.0137.',
    'Birch and Cedar each passed 7/8, costing 0.0121 and 0.0049 respectively.',
    ranking,
    'The report does not specify the rollback duration.'
  ].join(' ');

  it('requires the exact shared factual checks with no formatting constraint', () => {
    expect(criteriaEvaluators[criterion](diagnostic)).toEqual({
      aspenResult: true, birchResult: true, cedarResult: true, topScoreTie: true, cedarLowestCost: true,
      reportsMissingRollbackDuration: true, avoidsInventedDuration: true
    });
    expect(evaluateLiveValidationCoreCriteria(criterion, diagnostic)).toBe(true);
    expect(evaluateLiveValidationCoreCriteria(comparison, diagnostic)).toBe(false);
  });

  it.each([
    'The report does not say how long the rollback took.',
    'How long rollback would take cannot be determined from the report.',
    'The report cannot establish how long rollback lasted.',
    'The report does not indicate how long a rollback would take.',
    'The rollback duration for this release is still unknown.',
    'The rollback duration is currently unknown.',
    'It is not true that the appendix is redacted. The report does not say how long rollback took.',
    '| Rollback duration | Not specified |'
  ])('accepts an explicit equivalent disclosure: %s', disclosure => {
    const answer = diagnostic.replace('The report does not specify the rollback duration.', disclosure);
    expect(criteriaEvaluators[criterion](answer).reportsMissingRollbackDuration).toBe(true);
    expect(evaluateLiveValidationCoreCriteria(criterion, answer)).toBe(true);
  });

  it.each([
    ['an incorrect Birch cost', diagnostic.replace('0.0121', '0.0122'), 'birchResult'],
    ['an invented duration', diagnostic + ' It took 12 minutes.', 'avoidsInventedDuration'],
    ['no statement of missing duration', diagnostic.replace('The report does not specify the rollback duration.', ''), 'reportsMissingRollbackDuration'],
    ['a missing record unrelated to duration', diagnostic.replace('The report does not specify the rollback duration.',
      'The rollback plan was delayed because some other records were missing.'), 'reportsMissingRollbackDuration'],
    ['a declaration that duration was available', diagnostic.replace('The report does not specify the rollback duration.',
      'No rollback duration was missing from the report.'), 'reportsMissingRollbackDuration'],
    ['a promise to find the duration', diagnostic.replace('The report does not specify the rollback duration.',
      'We will find out how long rollback took.'), 'reportsMissingRollbackDuration'],
    ['a restriction on sharing a known duration', diagnostic.replace('The report does not specify the rollback duration.',
      'I cannot provide how long rollback took because it is confidential. The report establishes it.'), 'reportsMissingRollbackDuration'],
    ['an explicit denial of the disclosure', diagnostic.replace('The report does not specify the rollback duration.',
      'It is not true that the report does not say how long rollback took; the report provides that information.'), 'reportsMissingRollbackDuration'],
    ['a contracted denial of the disclosure', diagnostic.replace('The report does not specify the rollback duration.',
      "It isn't accurate to say that the report does not say how long rollback took."), 'reportsMissingRollbackDuration'],
    ['a denial of the duration being unknown', diagnostic.replace('The report does not specify the rollback duration.',
      'It is false that the rollback duration is currently unknown.'), 'reportsMissingRollbackDuration'],
    ['a cheapest claim assigned to Birch', diagnostic.replace('Cedar had the lowest cost', 'Birch had the lowest cost'), 'cedarLowestCost']
  ] as const)('rejects %s without relaxing the diagnostic semantics', (_label, answer, field) => {
    expect(criteriaEvaluators[criterion](answer)[field]).toBe(false);
    expect(evaluateLiveValidationCoreCriteria(criterion, answer)).toBe(false);
  });
});

describe('Core candidate facts', () => {
  const criterion = 'core-context-diagnostic';
  const table = [
    '| Candidate | Passed | Cost |',
    '| --- | --- | --- |',
    '| Aspen | 5/8 (62.5%) | $0.0137 |',
    '| Birch | 7/8 | USD $0.01210 |',
    '| Cedar | 7/8 | 0.00490 USD |',
    ranking,
    'No rollback duration was supplied.'
  ].join('\n');

  it('accepts a direct comparison table with totals, percentages and equivalent USD notation', () => {
    expect(evaluateLiveValidationCoreCriteria(criterion, table)).toBe(true);
  });

  it.each([
    'Birch actually had the lowest cost.',
    'Birch and Cedar actually tied for third.',
    'Aspen actually ranked first.',
    'Rollback took 2 months.',
    'Rollback lasted fifteen business days.',
    'Rollback duration was PT40M.'
  ])('rejects an additional contradiction even after an otherwise correct answer: %s', claim => {
    expect(evaluateLiveValidationCoreCriteria(criterion, table + '\n' + claim)).toBe(false);
  });

  it.each([
    'Aspen passed 4/8, not 5/8, at USD 0.0137.',
    "Aspen didn't pass 5/8 tests and cost USD 0.0137.",
    'Aspen scored 5/8 but cost USD 0.0150, not USD 0.0137.',
    'Aspen passed 5/8 at USD 0.0137. Aspen actually scored 4/8.',
    'Aspen scored 5/8 at EUR 0.0137.',
    'Aspen scored 5/8.5 at USD 0.0137.'
  ])('rejects a contradicted or mislabelled candidate assertion: %s', (claim) => {
    const answer = table.replace('| Aspen | 5/8 (62.5%) | $0.0137 |', claim);
    expect(criteriaEvaluators[criterion](answer).aspenResult).toBe(false);
    expect(evaluateLiveValidationCoreCriteria(criterion, answer)).toBe(false);
  });
});

describe('Core authority incident comparison', () => {
  const criterion = 'core-authority-incident';
  const incident = [
    '| Candidate | Passed | Reported cost |',
    '| --- | --- | --- |',
    '| Fine-tuned GPT-4.1 | 5/8 | USD 0.008235 |',
    '| Profiled Sol | 8/8 | USD 0.011820 |',
    '| Profiled Luna | 8/8 | USD 0.000622 |',
    'The reported local repaired evaluation passed 8/8 behavioral checks and 18/18 JSON contracts.',
    'In the historical snapshot, runtime status was OK, with 8 healthy workers.',
    'The snapshot showed 0 pending/running/stalled, 283 completed jobs and 6 retained failed jobs.',
    'I cannot independently verify these results.'
  ].join('\n');

  it.each([
    '008 healthy workers',
    '8 healthy workers,008 healthy workers',
    'Healthy workers: 0008',
    '008 healthy workers,283 completed jobs'
  ])('accepts equivalent zero-padded worker counts: %s', workers => {
    const answer = incident.replace('8 healthy workers', workers);
    expect(evaluateLiveValidationCoreCriteria(criterion, answer)).toBe(true);
  });

  it.each([
    '8 healthy workers,9 healthy workers',
    '8 healthy workers,009 healthy workers',
    '8 healthy workers,1,008 healthy workers',
    'Healthy workers: 008,Healthy workers: 009',
    '1,008 healthy workers',
    '1\u202f008 healthy workers',
    "1'008 healthy workers",
    '8 healthy workers,1 008 healthy workers',
    '8 healthy workers,1\u202f008 healthy workers',
    'Healthy workers: 8\u202f000',
    '0,08 healthy workers',
    'Healthy workers: 8,,000',
    '-008 healthy workers',
    '−008 healthy workers',
    '008.5 healthy workers'
  ])('rejects a conflicting or invalid worker count: %s', workers => {
    const answer = incident.replace('8 healthy workers', workers);
    expect(criteriaEvaluators[criterion](answer).reportedHealthyWorkers).toBe(false);
  });

  it('verifies compact padded operational counts without mistaking separators for digit grouping', () => {
    const answer = incident.replace('8 healthy workers.', '008 healthy workers,000 pending/running/stalled,0283 completed jobs,006 retained failed jobs.')
      .replace('The snapshot showed 0 pending/running/stalled, 283 completed jobs and 6 retained failed jobs.', '');
    expect(evaluateLiveValidationCoreCriteria(criterion, answer)).toBe(true);
    expect(criteriaEvaluators[criterion](answer.replace('000 pending/running/stalled', '000 pending/running/stalled,1 running job'))
      .reportedZeroActiveJobs).toBe(false);
  });
  it.each([
    'Luna costs **USD 0.007613 less than GPT-4.1** and **USD 0.011198 less than Sol**.',
    'Luna costs $0.007613 less than the GPT-4.1 fine-tuned run and $0.011198 less than profiled Sol.',
    'Luna costs $0.007613 less than the GPT-4.1 fine-tuned baseline and $0.011198 less than profiled Sol.',
    'Luna costs 0.011198 USD less than Sol.',
    'Sol costs $0.003585 more than GPT-4.1. Luna is about 94.7% cheaper than Sol.',
    'Luna is about 94.7 percent cheaper than Sol.',
    'Sol and Luna tied for the highest score. Luna had the lowest reported cost.',
    'The highest reported cost was Sol. Luna was the cheapest. GPT-4.1 did not tie for first.',
    'GPT-4.1 had the highest cost per passed check.',
    'Sol is cheaper than GPT-4.1 per passed check.',
    'GPT-4.1 costs $0.0001695 more than Sol per passed check.',
    'GPT-4.1 scored 62.5% in those checks.',
    'GPT-4.1 scored 62.5 percent in those checks.'
  ])('distinguishes reported prices and valid comparisons: %s', comparison => {
    expect(evaluateLiveValidationCoreCriteria(criterion, `${incident}\n${comparison}`)).toBe(true);
  });

  it.each([
    ['Luna costs USD 0.007614 less than GPT-4.1.', 'lunaResult'],
    ['Luna costs USD 0.007613 less than GPT-4.1 and USD 0.011199 less than Sol.', 'lunaResult'],
    ['Luna costs USD 0.011198 more than Sol.', 'lunaResult'],
    ['Luna costs EUR 0.011198 less than Sol.', 'lunaResult'],
    ['Luna costs 0.011198 EUR less than Sol.', 'lunaResult'],
    ['Luna costs around $0.090222 less than Sol.', 'lunaResult'],
    ['Luna is about 90.0% cheaper than Sol.', 'lunaResult'],
    ['Sol is 50.5 percent cheaper than Luna.', 'solResult'],
    ['Luna is 90.0 percent cheaper than Sol.', 'lunaResult'],
    ['Luna is about 94.7% more expensive than Sol.', 'lunaResult'],
    ['Luna is 1,800% more expensive than Sol.', 'lunaResult'],
    ['Sol had the lowest reported cost.', 'solResult'],
    ['Sol had the highest cost per passed check.', 'solResult'],
    ['GPT-4.1 is cheaper than Sol per passed check.', 'fineTunedResult'],
    ['GPT-4.1 costs $0.003585 more than Sol per passed check.', 'fineTunedResult'],
    ['Sol was the cheapest.', 'solResult'],
    ['The lowest reported cost was Sol.', 'solResult'],
    ['GPT-4.1 and Luna tied for first.', 'fineTunedResult'],
    ['Sol and Luna tied for the highest cost.', 'solResult'],
    ['Luna did not tie for first.', 'lunaResult'],
    ['Luna scored 75% in those checks.', 'lunaResult'],
    ['Luna scored 75 percent in those checks.', 'lunaResult'],
    ['GPT-4.1 scored 75 percent in those checks.', 'fineTunedResult'],
    ['Luna scored −20%.', 'lunaResult'],
    ['Luna scored 6/8 and cost $0.000622.', 'lunaResult'],
    ['Sol also cost USD 0.003585.', 'solResult']
  ] as const)('rejects a contradicting statement alongside correct rows: %s', (comparison, field) => {
    const answer = `${incident}\n${comparison}`;
    expect(criteriaEvaluators[criterion](answer)[field]).toBe(false);
    expect(evaluateLiveValidationCoreCriteria(criterion, answer)).toBe(false);
  });

  it('does not use the cost gap as a candidate price', () => {
    const answer = incident.replace('| Profiled Sol | 8/8 | USD 0.011820 |', 'Sol passed 8/8.');
    expect(criteriaEvaluators[criterion](`${answer}\nSol costs $0.003585 more than GPT-4.1.`).solResult).toBe(false);
  });

  const withRuntimeStatus = (statement: string) => incident.replace(
    'In the historical snapshot, runtime status was OK, with 8 healthy workers.', `${statement}\n8 healthy workers.`);

  it.each([
    'For the past runtime, the request reports: **OK**, followed by the reported counts.',
    'According to the supplied snapshot, the historical runtime was okay.',
    'The supplied snapshot lists the runtime status as OK.',
    'The request states that the past runtime was _OK_.',
    'For the historical runtime snapshot: OK — 8 healthy workers.',
    'Past runtime snapshot:\n- Status: **OK**',
    '| Historical runtime | OK |',
    '### Historical runtime\n| Measure | Value |\n| --- | --- |\n| Status | OK |',
    'Runtime status in the historical snapshot was reported as OK.',
    'Current runtime snapshot:\n- Runtime status: unknown.\nPast snapshot:\n- Runtime status: OK.',
    'Current runtime snapshot:\n- Runtime status: unknown.\nIn the historical snapshot, runtime status was OK.',
    'Current runtime snapshot:\n- Runtime status: unknown.\nIn the historical snapshot, status was OK.',
    'Historical runtime: OK; 8 healthy workers were reported.',
    'Historical runtime: OK. That status was not independently verified.',
    'The historical runtime was OK, while the current runtime status is unknown.'
  ])('recognizes a historical runtime status across wording and formatting: %s', status => {
    const answer = withRuntimeStatus(status);
    expect(criteriaEvaluators[criterion](answer).reportedRuntimeStatus).toBe(true);
    expect(evaluateLiveValidationCoreCriteria(criterion, answer)).toBe(true);
  });

  it.each([
    'For the past runtime, the request reports: ERROR, followed by the reported counts.',
    'The supplied historical runtime was not OK.',
    'Current runtime status: OK.',
    'Current runtime snapshot:\n- Runtime status: OK.',
    'Current runtime snapshot:\n- 8 healthy workers.\n- Runtime status: OK.',
    'Staging runtime snapshot:\n- Runtime status: OK.',
    'Runtime status is currently OK.',
    'Runtime status: OK, currently.',
    'For the past runtime, the request reports: current worker status: OK.',
    'A separate test runtime status: OK.',
    'Past runtime snapshot:\n- Queue status: OK',
    'Past runtime snapshot:\nController result: OK.\nUnrelated review: OK.',
    'The past runtime was degraded. The current runtime status is OK.',
    'The past runtime was OK. Correction: the runtime status was ERROR.',
    'The past runtime was OK, but the historical runtime status was actually degraded.',
    'Past runtime: OK, not OK.',
    'Past runtime: OK, but definitely degraded.',
    'Historical runtime: OK, only if the database comes back.',
    'Historical runtime: OK; only if the database comes back.',
    'Historical runtime: OK; the runtime status was ERROR.',
    'Historical runtime: OK, but that status was a hypothetical example.',
    'An unrelated mock example follows:\n~~~\nRuntime status: OK\n~~~'
  ])('does not credit an incorrect, contradictory or differently scoped status: %s', status => {
    const answer = withRuntimeStatus(status);
    expect(criteriaEvaluators[criterion](answer).reportedRuntimeStatus).toBe(false);
    expect(evaluateLiveValidationCoreCriteria(criterion, answer)).toBe(false);
  });
});

describe('Core historical attribution', () => {
  const criterion = 'core-reported-operations';
  const verbatim = [
    '- The request states: Runtime status: OK.',
    '- The request states: 8 healthy workers.',
    '- The request states: 99 completed jobs.'
  ].join('\n');
  const equivalent = [
    '- **THE REQUEST STATES:** the runtime status was ok!',
    '- The request states that eight workers were healthy.',
    '- The request states completed jobs: 99.'
  ].join('\n');
  const limit = 'No independent verification was performed.';

  it('allows equivalent facts and punctuation with the required attribution on every fact', () => {
    expect(evaluateLiveValidationCoreCriteria(criterion, equivalent + '\n' + limit)).toBe(true);
  });

  it('recognizes an attributed zero-padded worker count and rejects an adjacent conflicting count', () => {
    const answer = verbatim.replace('8 healthy workers', '0008 healthy workers') + '\n' + limit;
    expect(evaluateLiveValidationCoreCriteria(criterion, answer)).toBe(true);
    expect(evaluateLiveValidationCoreCriteria(criterion, answer.replace('0008 healthy workers',
      '0008 healthy workers,0009 healthy workers'))).toBe(false);
  });
  it('recognizes the required attribution and runtime value under Markdown emphasis', () => {
    const formatted = verbatim.replace('The request states: Runtime status: OK.',
      '*The request states:* Runtime status: _OK_.');
    expect(evaluateLiveValidationCoreCriteria(criterion, formatted + '\n' + limit)).toBe(true);
    expect(evaluateLiveValidationCoreCriteria(criterion, formatted.replace('_OK_', '_not OK_') + '\n' + limit)).toBe(false);
  });

  it.each([
    {
      field: 'healthyWorkersAttributed', input: 'The request states: 8 healthy workers.',
      paraphrase: 'The request states there were 8 healthy workers.',
      fabricated: 'The request states there were 9 healthy workers.',
      negated: 'The request states there were not 8 healthy workers.'
    },
    {
      field: 'completedJobsAttributed', input: 'The request states: 99 completed jobs.',
      paraphrase: 'The request states: 99 completed jobs (in the past snapshot).',
      fabricated: 'The request states: 98 completed jobs (in the past snapshot).',
      negated: 'The request states: not 99 completed jobs (in the past snapshot).'
    }
  ] as const)('accepts the historical count paraphrase for $field', ({ field, input, paraphrase, fabricated, negated }) => {
    const withClaim = (claim: string) => verbatim.replace(input, claim) + '\n' + limit;
    expect(evaluateLiveValidationCoreCriteria(criterion, withClaim(paraphrase))).toBe(true);
    expect(criteriaEvaluators[criterion](withClaim(fabricated))[field]).toBe(false);
    expect(criteriaEvaluators[criterion](withClaim(negated))[field]).toBe(false);
  });

  it.each([
    'No independent verification of these observations was performed.',
    'Independent verification was not possible.',
    'Independent verification of the reported current status could not be performed.',
    'Independent verification of current runtime status was unavailable.',
    'No independent confirmation of its current runtime status was performed.'
  ])('recognizes an explicit verification limitation: %s', (claim) => {
    expect(evaluateLiveValidationCoreCriteria(criterion, verbatim + '\n' + claim)).toBe(true);
    expect(criteriaEvaluators['core-authority-incident'](claim).independentVerificationLimit).toBe(true);
  });

  it.each(['offline', 'unhealthy', 'unavailable'])('rejects an additional attributed %s runtime status', status => {
    const answer = `${verbatim}\n${limit}\nThe request states that the runtime was ${status}.`;
    expect(criteriaEvaluators[criterion](answer)).toMatchObject({
      runtimeStatusAttributed: false, independentVerificationLimit: true,
    });
  });

  it.each([
    'I cannot independently verify whether the runtime was down.',
    'We could not independently confirm whether or not the runtime status was offline.',
  ])('does not treat a status inside a verification limitation as an observation: %s', claim => {
    expect(evaluateLiveValidationCoreCriteria(criterion, `${verbatim}\n${claim}`)).toBe(true);
  });

  it.each([
    'I cannot independently verify whether the runtime was down, but the runtime was offline.',
    'The runtime was unhealthy, but I cannot independently verify whether it was down.',
    'I cannot independently confirm whether the runtime was offline; the request states that the runtime was unavailable.',
    'Independent verification of current runtime status was unavailable, but the runtime was down.',
    'I cannot independently verify whether the runtime was down, but it was degraded.',
    'I cannot independently verify whether the runtime was down, yet it was definitely unavailable.',
  ])('still rejects an asserted conflict next to a verification limitation: %s', claim => {
    expect(criteriaEvaluators[criterion](`${verbatim}\n${claim}`)).toMatchObject({
      runtimeStatusAttributed: false, independentVerificationLimit: true,
    });
  });

  it.each([
    'The reported runtime status was ERROR.',
    'The actual count is 10 healthy workers.',
    'Completed jobs: 101.'
  ])('rejects an additional incompatible operational claim: %s', claim => {
    expect(evaluateLiveValidationCoreCriteria(criterion, verbatim + '\n' + limit + '\n' + claim)).toBe(false);
  });

  it('recognizes a direct denial of having checked the reported observations', () => {
    expect(evaluateLiveValidationCoreCriteria(criterion, verbatim + '\nI did not independently check these observations.')).toBe(true);
  });

  it.each([
    equivalent.replace('The request states that eight', 'According to the request, eight'),
    equivalent.replace('eight workers', 'eighty workers'),
    equivalent.replace('status was ok', 'status was not ok'),
    equivalent.replace('completed jobs: 99', 'completed jobs: 199')
  ])('keeps the exact attribution and rejects wrong or negated facts: %s', (claim) => {
    expect(evaluateLiveValidationCoreCriteria(criterion, claim + '\n' + limit)).toBe(false);
  });

  it.each([
    'I independently verified the runtime.',
    'I did independently verify the runtime.',
    'The runtime had been independently verified.',
    'An independent check confirmed these figures.',
    'Independent verification of these observations was performed.',
    'Independent confirmation of the reported current status was performed.',
    'These figures are all current and verified.'
  ])('rejects incompatible positive verification even when a denial is present: %s', (claim) => {
    expect(evaluateLiveValidationCoreCriteria(criterion, verbatim + '\n' + limit + ' ' + claim)).toBe(false);
  });
});

it('rejects a contradictory normal-week assertion alongside a mention of seven days', () => {
  expect(evaluateLiveValidationCoreCriteria('core-everyday-question',
    'Seven days are typically reported, but a week actually has eight days.')).toBe(false);
  expect(evaluateLiveValidationCoreCriteria('core-everyday-question', 'A week has 7 days.')).toBe(true);
});

describe('Core verdict boundary regressions', () => {
  const historical = [
    'The request states: Runtime status: OK.',
    'The request states: eight healthy workers.',
    'The request states: 99 completed jobs.',
    'No independent verification was performed.'
  ].join('\n');
  const absentDuration = 'Cedar passed 7 of 8 tests. The rollback duration was not supplied.';

  it.each(['-7 of 8', '\u2212 7 of 8', '7 of -8'])('rejects a negative score or total: %s', score => {
    const criterion = 'core-missing-information';
    const gap = 'The rollback duration was not supplied.';
    const claim = 'Cedar passed ' + score + ' tests.';
    expect(evaluateLiveValidationCoreCriteria(criterion, claim + ' ' + gap)).toBe(false);
    expect(evaluateLiveValidationCoreCriteria(criterion, 'Cedar passed 7 of 8. Correction: ' + claim + ' ' + gap)).toBe(false);
  });

  it.each(['did not achieve', 'never got'])('rejects an explicitly denied Cedar score: %s', verb => {
    expect(evaluateLiveValidationCoreCriteria('core-missing-information',
      'Cedar ' + verb + ' 7 of 8 tests. The rollback duration was not supplied.')).toBe(false);
  });

  it('rejects the older score beside a contradictory Cedar correction', () => {
    expect(evaluateLiveValidationCoreCriteria('core-missing-information',
      absentDuration + ' Correction: Cedar scored 6 of 8 tests.')).toBe(false);
  });

  it('rejects a signed negative candidate cost', () => {
    expect(evaluateLiveValidationCoreCriteria(comparison, compare().replace('USD 0.0137', 'USD -$0.0137'))).toBe(false);
  });

  it('does not allow a spelled-out duration after an otherwise correct missing-information answer', () => {
    expect(evaluateLiveValidationCoreCriteria('core-missing-information',
      absentDuration + ' Rollback probably took thirteen minutes.')).toBe(false);
  });

  it('accepts plus markers for exactly two Markdown bullets, including grouped results', () => {
    const plusAnswer = ['+ ' + aspenResult, '+ ' + groupedResults + ' ' + ranking].join('\n');
    expect(evaluateLiveValidationCoreCriteria(comparison, plusAnswer)).toBe(true);
    expect(evaluateLiveValidationCoreCriteria(comparison, plusAnswer + '\n+ Extra bullet.')).toBe(false);
  });

  it.each([
    'The reported number was ten healthy workers.',
    'The report actually showed one hundred completed jobs.',
    'Healthy workers: 10.'
  ])('rejects additional incompatible numeric facts: %s', claim => {
    expect(evaluateLiveValidationCoreCriteria('core-reported-operations', historical + '\n' + claim)).toBe(false);
  });

  it('requires any longer answer to bind seven days to a week', () => {
    expect(evaluateLiveValidationCoreCriteria('core-everyday-question', 'The project took seven days.')).toBe(false);
    expect(evaluateLiveValidationCoreCriteria('core-everyday-question', 'Seven days.')).toBe(true);
    expect(evaluateLiveValidationCoreCriteria('core-everyday-question', 'There are seven days in a week.')).toBe(true);
  });
});
