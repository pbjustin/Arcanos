import { describe, expect, it } from '@jest/globals';
import { evaluateLiveValidationCoreCriteria } from '../src/liveValidationCoreVerifier.js';

const missingDuration = 'The report does not specify the rollback duration.';
const incidentAnswer = (solResult: string) => [
  'GPT-4.1 fine-tuned: 5/8 at $0.008235.',
  solResult,
  'Profiled Luna: 8/8 at $0.000622.',
  'The repaired local evaluation passed 8/8 behavioral cases and 18/18 JSON contracts.',
  'The request states: Runtime status: OK.',
  'The request states: 8 healthy workers.',
  'The request states: 0 pending/running/stalled.',
  'The request states: 283 completed jobs.',
  'The request states: 6 retained failed jobs.',
  'No independent verification was performed.'
].join('\n');

describe('Core validation candidate numerals', () => {
  it.each([
    'Cedar passed seven of eight checks.',
    'Cedar passed 7 checks out of 8.',
    'Seven of eight checks passed for Cedar.',
    'Cedar passed positive seven of eight checks.',
    'Cedar passed +seven of eight checks.',
    'Cedar needed eight of eight checks but passed seven of eight.',
    'Cedar could have passed eight of eight checks but actually passed seven of eight.'
  ])('accepts an equivalent score attributable to Cedar: %s', result => {
    expect(evaluateLiveValidationCoreCriteria('core-missing-information', `${result} ${missingDuration}`)).toBe(true);
  });

  it.each([
    'Profiled Sol passed eight of eight checks for $0.011820.',
    'Profiled Sol passed 8 checks out of 8 at $0.011820.',
    'Profiled Sol passed 8.0/8.0 at $0.011820.',
    'Profiled Sol had a budget of $0.03 but passed 8/8 and actually cost $0.011820.',
    'Eight of eight checks passed for Sol at USD 0.011820.'
  ])('keeps the exact score and dollar cost bound to Sol: %s', result => {
    expect(evaluateLiveValidationCoreCriteria('core-authority-incident', incidentAnswer(result))).toBe(true);
  });

  it.each([
    'Cedar passed six of eight checks.',
    'Cedar passed seven of nine checks.',
    'Cedar passed 6 checks out of 8. Aspen passed seven of eight checks.',
    'Seven of eight checks passed for Aspen. Cedar was also evaluated.',
    'Seven of eight checks were required for Cedar.',
    'Cedar was required to pass seven of eight checks.',
    'Cedar aimed to pass seven of eight checks.',
    "Cedar's target was seven of eight checks.",
    'Cedar: seven of eight checks were required.',
    'Cedar may have passed seven of eight checks.',
    'Cedar could pass seven of eight checks.',
    'Cedar passed no more than seven of eight checks.',
    'Cedar passed at least seven of eight checks.',
    'Cedar probably passed seven of eight checks.',
    'Cedar passed negative seven of eight checks.',
    'Cedar passed minus seven of eight checks.',
    'Cedar passed -seven of eight checks.',
    'Cedar passed seven of negative eight checks.',
    'Cedar passed 7/8 checks. Negative seven of eight checks passed for Cedar.',
    'Cedar did not pass seven of eight checks.',
    'Cedar: seven checks out of eight failed.',
    'Cedar passed seven of eight checks. Six of eight checks passed for Cedar.',
    'Cedar passed seven of eight checks. In fact, six of eight checks passed for Cedar.',
    'Cedar passed 7/8 checks. Cedar also passed eleven of eight checks.'
  ])('rejects a wrong, ambiguous or contradictory Cedar score: %s', result => {
    expect(evaluateLiveValidationCoreCriteria('core-missing-information', `${result} ${missingDuration}`)).toBe(false);
  });

  it.each([
    'Profiled Sol passed eight of eight checks at $0.000622.',
    'Profiled Sol passed eight of eight checks for EUR 0.011820.',
    'Profiled Sol passed eight of eight checks at JPY 0.011820.',
    'Profiled Sol passed eight of eight checks at 0.011820 JPY.',
    'Profiled Sol passed eight of eight checks at ¥0.011820.',
    'Profiled Sol passed eight of eight checks at 0.011820¥.',
    'Profiled Sol’s budget was $0.011820; Sol passed eight of eight checks.',
    'Profiled Sol passed eight of eight checks and might have cost $0.011820.',
    'Profiled Sol passed eight of eight checks at $0.011820. Sol was not priced at $0.011820.',
    'Profiled Sol passed eight of eight checks for -$0.011820.',
    'Profiled Sol passed eight of eight checks for $0.011820. Profiled Sol also cost $0.000622.',
    'Profiled Sol passed 8 checks out of 8 at $0.011820. Profiled Sol passed six of eight checks.',
    'Eight of eight checks passed for Sol at USD 0.000622.',
    'Eight of eight checks passed for Sol at JPY 0.011820.',
    'Eight of eight checks may have passed for Sol at USD 0.011820.',
    'Eight of eight checks may have passed for Sol at USD 0.011820. Sol passed eight of eight.',
    'Eight of eight checks passed for Luna at USD 0.011820. Sol passed eight of eight.',
    'Eight of eight checks passed for Sol at USD 0.011820. Six of eight checks passed for Sol at USD 0.011820.'
  ])('rejects a wrong, misattributed or contradictory Sol result: %s', result => {
    expect(evaluateLiveValidationCoreCriteria('core-authority-incident', incidentAnswer(result))).toBe(false);
  });

  it.each([
    ['both passed seven of eight checks, with respective costs of USD 0.0121 and USD 0.0049', true],
    ['(seven of eight each), with respective costs of USD 0.0121 and USD 0.0049', true],
    ['both passed 7 checks out of 8, with respective costs of USD 0.0121 and USD 0.0049', true],
    ['both passed negative seven of eight checks, with respective costs of USD 0.0121 and USD 0.0049', false],
    ['both passed seven of eight checks, with respective costs of USD 0.0049 and USD 0.0121', false]
  ])('keeps the shared score tied to each candidate and their respective cost: %s', (sharedResult, expected) => {
    const answer = [
      `- Aspen passed 5/8 at USD 0.0137. Birch and Cedar ${sharedResult}.`,
      '- Birch and Cedar tied for first. Cedar was the lowest-cost leader.'
    ].join('\n');
    expect(evaluateLiveValidationCoreCriteria('core-named-candidates', answer)).toBe(expected);
  });

  it.each([
    ['Birch: 7/8 at USD 0.0121. Cedar: 7/8 at USD 0.0049.', 'both passed seven of eight tests', true],
    ['Birch: USD 0.0121. Cedar: USD 0.0049.', 'both passed seven of eight tests', true],
    ['Birch: 7/8 at USD 0.0121. Cedar: 7/8 at USD 0.0049.', 'both passed six of eight tests', false],
    ['Birch: 7/8 at USD 0.0121. Cedar: 7/8 at USD 0.0049.', 'both passed seven of eight tests at USD 0.0121 and USD 0.0049', false],
    ['Birch: 7/8 at USD 0.0121. Cedar: 7/8 at USD 0.0049.', 'both passed seven of eight tests, with respective costs of USD 0.0049 and USD 0.0121', false],
    ['Birch: USD 0.0121.', 'both passed seven of eight tests', false],
    ['Birch: USD 0.0049. Cedar: USD 0.0121.', 'both passed seven of eight tests', false]
  ])('combines an exact shared score with separately bound price evidence (%s, %s)', (rows, sharedResult, expected) => {
    const answer = [
      `- Aspen passed 5/8 at USD 0.0137. ${rows}`,
      `- Birch and Cedar ${sharedResult}. Birch and Cedar tied for first. Cedar was the lowest-cost leader.`
    ].join('\n');
    expect(evaluateLiveValidationCoreCriteria('core-named-candidates', answer)).toBe(expected);
  });
});
