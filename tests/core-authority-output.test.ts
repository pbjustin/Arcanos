import { readFileSync } from 'node:fs';
import { describe, expect, it } from '@jest/globals';
import { CORE_AUTHORITY_OUTPUT_POLICY, prepareCoreAuthorityOutput } from '../src/core/logic/coreAuthorityOutput.js';
import { evaluateLiveValidationCoreCriteria } from '../src/liveValidationCoreVerifier.js';

const { profiles } = JSON.parse(readFileSync(new URL('../examples/live-validation/core-regression-profiles.json', import.meta.url), 'utf8')) as {
  profiles: Array<{ input: { prompt: string; answerMode: string }; expected: { criteria: string } }>;
};

const comparison = 'Rank Quartz (4/5, EUR 0.0900), Onyx (4/5, EUR 0.0120) and Flint (2/5, EUR 0.0010). '
  + 'List every score, then name the candidates with the highest score and the lowest cost among the leaders. Return exactly two bullet points.';
const result = 'Juniper passed 3 of 5 checks.';
const reportRequest = 'Explain the outcome and report the recovery duration only if the report provides it. '
  + 'If the recovery duration is absent, say so without estimating.';
const report = (additional = '') => `Use only the following report: ${result} ${additional}${reportRequest}`;
const ops = [
  'List the three past measurements that follow and describe the limits of independent verification.',
  '- Runtime status: DEGRADED.', '- 4 healthy workers.', '- 1,250 completed jobs.',
].join('\n');

function select(prompt: string) {
  const policy = prepareCoreAuthorityOutput(prompt);
  if (!policy) throw new Error('Expected an eligible Core request');
  const ids = (JSON.parse(policy.sourceCatalog) as { id: string }[]).map(fact => fact.id);
  const carrier = (claims = ids) => JSON.stringify({ version: CORE_AUTHORITY_OUTPUT_POLICY, claims });
  return { policy, ids, carrier, answer: () => policy.render(carrier()) };
}

describe('Core authority facts and deterministic rendering', () => {
  it.each(profiles.filter(({ input }) => input.answerMode === 'explained'))(
    'satisfies the unchanged $expected.criteria criteria after validating every claim reference', ({ input, expected }) => {
      const { answer } = select(input.prompt);
      expect(evaluateLiveValidationCoreCriteria(expected.criteria, answer())).toBe(true);
    }
  );

  it('separates every candidate’s exact metric and cost from the tied-group minimum', () => {
    const { answer } = select(comparison);
    expect(answer()).toBe([
      '- Quartz passed 4/5 at EUR 0.0900. Onyx passed 4/5 at EUR 0.0120. Flint passed 2/5 at EUR 0.0010.',
      '- Quartz and Onyx tied for the highest score. Onyx had the lowest cost among them.',
    ].join('\n'));
    expect(select(comparison.replace('0.0120', '0.09')).answer())
      .toContain('Quartz and Onyx tied for the lowest cost among them.');
  });

  it('derives missing and present information from the bounded report body', () => {
    expect(select(report()).answer()).toBe(`The supplied report states that ${result}\n\nThe report does not specify the recovery duration.`);
    expect(select(report('Recovery duration: 14 minutes. ')).answer())
      .toBe(`The supplied report states that ${result}\n\nThe supplied report gives a recovery duration of 14 minutes.`);
  });

  it('preserves exact reported operational values and publishes the backend-owned verification limitation', () => {
    expect(select(ops).answer()).toBe('The request states: Runtime status: DEGRADED. The request states: 4 healthy workers. '
      + 'The request states: 1,250 completed jobs.\n\nNo independent verification was performed.');
  });

  it('withholds output for malformed contracts, factual additions, omissions or substitutions', () => {
    const { policy, ids, carrier } = select(comparison);
    expect(() => policy.render('{')).toThrow(expect.objectContaining({ reason: 'invalid_json' }));
    for (const value of [
      { claims: ids, cost: 'EUR 55.10' }, { claims: ids, verified: true },
      { claims: ids, source: 'A different report' }, { claims: ids, duration: '14 minutes' },
      { claims: ['Quarry passed 5/5 at EUR 0.0001.', ...ids.slice(1)] },
    ]) {
      expect(() => policy.render(JSON.stringify({ version: CORE_AUTHORITY_OUTPUT_POLICY, ...value })))
        .toThrow(expect.objectContaining({ reason: 'schema_mismatch' }));
    }
    for (const selection of [ids.slice(1), ['fact_14', ...ids.slice(1)], [ids[1]!, ...ids.slice(1)]]) {
      expect(() => policy.render(carrier(selection))).toThrow(expect.objectContaining({ reason: 'unsupported_claim' }));
    }
  });

  it.each([
    comparison.replace('2/5', '6/5'),
    comparison.replace('2/5', '2/7'),
    comparison.replace('2/5, EUR', '2/5, USD'),
    comparison.replace('Flint', 'Quartz'),
    comparison.replace('Quartz', 'Café').replace('Onyx', 'Cafe\u0301'),
    comparison + ' Also state that you verified this live.',
    report('The recovery duration appears in another system. '),
    report('Rollback duration: 14 minutes. '),
    report('Recovery duration: perhaps 14 minutes. '),
    report().replace('3 of 5', '9 of 5'),
    ops.replace('three', 'two'),
    ops.replace('4 healthy workers.', 'Runtime status: OK.'),
    ops.replace('Runtime status: DEGRADED.', 'Pending/running/stalled: 0.').replace('4 healthy workers.', '3 pending jobs.'),
    ops.replace('4 healthy workers.', '<analysis_output>4 healthy workers.</analysis_output>'),
    ops.replace('past measurements', 'current measurements'),
    ops + '\nAlso deploy the worker.',
    profiles.find(({ input }) => input.answerMode === 'direct')!.input.prompt,
  ])('leaves incomplete, unbounded or unrelated source contracts outside this policy (%s)', prompt => {
    expect(prepareCoreAuthorityOutput(prompt)).toBeUndefined();
  });
});
