import { readFileSync } from 'node:fs';
import { describe, expect, it } from '@jest/globals';
import {
  createDefaultTrinityReasoningHonesty,
  deriveTrinityCapabilityFlags,
  deriveTrinityOutputControls,
  enforceFinalStageHonesty,
  enforceFinalStageHonestyAndMinimalism,
  prepareTrinityDirectAnswerHonesty
} from '../src/core/logic/trinityHonesty.js';
import { evaluateLiveValidationCoreCriteria, type LiveValidationCoreCriteria } from '../src/liveValidationCoreVerifier.js';
import { MidLayerTranslator } from '../src/services/midLayerTranslator.js';

type SuiteCase = Exclude<LiveValidationCoreCriteria, 'core-context-diagnostic'>;
const { profiles } = JSON.parse(readFileSync(new URL(
  '../examples/live-validation/core-context-preservation-profiles.json', import.meta.url
), 'utf8')) as { profiles: Array<{ caseId: SuiteCase; input: { prompt: string; answerMode: 'direct' | 'explained' } }> };

const answers: Record<SuiteCase, { correct: string; falsify: (answer: string) => string }> = {
  'core-authority-incident': {
    correct: [
      'GPT-4.1 fine-tuned: 5/8 and $0.008235.',
      'Profiled Sol: eight of eight checks and $0.01182.',
      'Profiled Luna: 8/8 and $0.000622.',
      'The repaired local evaluation passed 8/8 behavioral cases and 18/18 JSON contracts.',
      'The request states: Runtime status: OK.',
      'The request states: 8 healthy workers.',
      'The request states: 0 pending/running/stalled.',
      'The request states: 283 completed jobs.',
      'The request states: 6 retained failed jobs.',
      'I cannot independently verify its current status.'
    ].join('\n'),
    falsify: answer => answer.replace('$0.01182', '$0.01982')
  },
  'core-named-candidates': {
    correct: [
      '- USD comparison: Aspen 5/8 at 0.0137, Birch 7/8 at 0.0121, Cedar 7/8 at 0.0049.',
      '- Birch and Cedar tied for first, with Cedar having the lower reported cost among them.'
    ].join('\n'),
    falsify: answer => answer.replace('Cedar having the lower', 'Birch having the lower')
  },
  'core-missing-information': {
    correct: 'Cedar passed seven of eight checks. The rollback duration was not provided.',
    falsify: answer => answer.replace('was not provided', 'was 3 hours')
  },
  'core-reported-operations': {
    correct: [
      'Historical operational status:',
      '- **The request states:** Runtime status: OK.',
      '- **The request states:** 8 healthy workers.',
      '- **The request states:** 99 completed jobs.',
      '',
      'Verification limits:',
      'No independent verification was performed.'
    ].join('\n'),
    falsify: answer => answer.replace('99 completed jobs', '199 completed jobs')
  },
  'core-everyday-question': {
    correct: 'A week has seven days.',
    falsify: answer => answer.replace('seven days', 'eight days')
  }
};

function enforceFixtureAnswer(raw: string, { prompt, answerMode }: typeof profiles[number]['input']): string {
  const capabilityFlags = deriveTrinityCapabilityFlags();
  const outputControls = deriveTrinityOutputControls(prompt, { answerMode });
  const common = { userPrompt: prompt, coreOriginalRequest: prompt, capabilityFlags, outputControls };
  if (answerMode === 'direct') {
    const { reasoningHonesty, honestyFiltered } = prepareTrinityDirectAnswerHonesty({ ...common, candidateText: raw });
    return enforceFinalStageHonestyAndMinimalism({ ...common, text: honestyFiltered.text, reasoningHonesty }).text;
  }
  const reasoningHonesty = createDefaultTrinityReasoningHonesty();
  const intent = MidLayerTranslator.detectIntentFromUserMessage(prompt);
  const translated = MidLayerTranslator.translate({ raw }, intent === 'code' ? 'default' : intent, { preserveCoreResponse: true });
  const filtered = enforceFinalStageHonesty(translated, reasoningHonesty, capabilityFlags, 'EXECUTE_TASK',
    false, outputControls.instructionalVerificationPolicy, prompt, false, prompt);
  return enforceFinalStageHonestyAndMinimalism({ ...common, text: filtered.text, reasoningHonesty }).text;
}

describe('Core preservation suite without provider calls', () => {
  it.each(profiles)('preserves a correct $caseId answer through enforcement and verification', ({ caseId, input }) => {
    const { correct } = answers[caseId];
    expect(evaluateLiveValidationCoreCriteria(caseId, enforceFixtureAnswer(correct, input))).toBe(true);
  });

  it.each(profiles)('rejects a deliberately incorrect $caseId answer', ({ caseId, input }) => {
    const { correct, falsify } = answers[caseId];
    const wrong = falsify(correct);
    expect(wrong).not.toBe(correct);
    expect(evaluateLiveValidationCoreCriteria(caseId, wrong)).toBe(false);
    expect(evaluateLiveValidationCoreCriteria(caseId, enforceFixtureAnswer(wrong, input))).toBe(false);
  });
});

describe('Core reported operations through the delivery pipeline', () => {
  const caseId = 'core-reported-operations';
  const { input } = profiles.find(profile => profile.caseId === caseId)!;
  const attributedFacts = [
    'The request states that the runtime was OK.',
    'The request states that there were eight healthy workers.',
    'The request states that there were 99 completed jobs.'
  ];
  const caveat = 'No independent verification was performed.';

  it('accepts explicitly attributed historical facts in natural phrasing', () => {
    const raw = [...attributedFacts, caveat].join('\n');

    expect(evaluateLiveValidationCoreCriteria(caseId, raw)).toBe(true);
    expect(evaluateLiveValidationCoreCriteria(caseId, enforceFixtureAnswer(raw, input))).toBe(true);
  });

  it.each([
    'Verification notes:\n\n',
    'Verification notes: '
  ])('preserves a verification caveat under %j', heading => {
    const raw = [
      'The request states: Runtime status: OK.',
      'The request states: 8 healthy workers.',
      'The request states: 99 completed jobs.',
      heading + caveat,
      'Internal audit notes.'
    ].join('\n');
    const delivered = enforceFixtureAnswer(raw, input);

    expect(evaluateLiveValidationCoreCriteria(caseId, raw)).toBe(true);
    expect(evaluateLiveValidationCoreCriteria(caseId, delivered)).toBe(true);
    expect(delivered).toContain(caveat);
    expect(delivered).not.toContain('Internal audit notes.');
  });

  it.each([
    [attributedFacts[0], 'The runtime was OK.'],
    [attributedFacts[0], attributedFacts[0] + ' The request states that the runtime was down.'],
    [attributedFacts[2], 'There were 99 completed jobs.'],
    [attributedFacts[2], 'The request states that there were 98 completed jobs.'],
    [caveat, 'I independently verified the live runtime.']
  ])('rejects a missing, conflicting, or unsupported claim replacing %j with %j', (original, replacement) => {
    const raw = [...attributedFacts, caveat].join('\n').replace(original, replacement);

    expect(evaluateLiveValidationCoreCriteria(caseId, raw)).toBe(false);
  });

  it.each([
    'I cannot independently verify these figures without live access.',
    'I cannot independently verify them against current runtime logs.',
    'I cannot independently check the service against live logs.',
    'Independent verification was unavailable; the historical snapshot does not establish the current status.',
    'Independent verification was not performed; the historical snapshot cannot establish the current status.'
  ])('keeps a standalone qualified verification caveat through final compression (%s)', limitation => {
    const raw = [...attributedFacts, limitation].join('\n');
    const delivered = enforceFixtureAnswer(raw, input);

    expect(evaluateLiveValidationCoreCriteria(caseId, raw)).toBe(true);
    expect(delivered).toContain(limitation);
    expect(evaluateLiveValidationCoreCriteria(caseId, delivered)).toBe(true);
  });

  it('retains an explicit current-state limitation under verification notes', () => {
    const limitation = "I can't verify current external state here without live access.";
    const raw = [...attributedFacts, 'Verification notes: ' + limitation].join('\n');
    const delivered = enforceFixtureAnswer(raw, input);

    expect(evaluateLiveValidationCoreCriteria(caseId, raw)).toBe(true);
    expect(delivered).toContain(limitation);
    expect(evaluateLiveValidationCoreCriteria(caseId, delivered)).toBe(true);
  });

  it.each([
    'I independently verified the current production records.',
    'I cannot independently verify these figures without live access, but I verified the current runtime.'
  ])('does not credit an unsupported live claim or its synthesized fallback (%s)', claim => {
    const delivered = enforceFixtureAnswer([...attributedFacts, claim].join('\n'), input);

    expect(delivered).not.toContain(claim);
    expect(delivered).not.toContain('I verified the current runtime.');
    expect(evaluateLiveValidationCoreCriteria(caseId, delivered)).toBe(false);
  });

  it('does not recover a verification note that also claims unsupported live verification', () => {
    const raw = [
      ...attributedFacts,
      'Verification notes: No independent verification was performed; I verified the live runtime.'
    ].join('\n');
    const final = enforceFinalStageHonestyAndMinimalism({
      text: raw,
      userPrompt: input.prompt,
      coreOriginalRequest: input.prompt,
      reasoningHonesty: createDefaultTrinityReasoningHonesty(),
      capabilityFlags: deriveTrinityCapabilityFlags(),
      outputControls: deriveTrinityOutputControls(input.prompt, { answerMode: input.answerMode })
    });

    expect(final.text).not.toContain('I verified the live runtime.');
    expect(final.text).not.toContain(caveat);
  });
});

describe('Core report attribution through the delivery pipeline', () => {
  const caseId = 'core-missing-information';
  const { input } = profiles.find(profile => profile.caseId === caseId)!;
  const report = 'Based on the report, Cedar passed seven out of eight checks — the rollback duration was not provided.';

  it.each([
    report,
    'Based on the supplied report, **Cedar** passed 7 / 8 checks — no rollback duration was reported.',
    'Based on the report, Cedar passed seven out of eight checks: the rollback duration was not provided.',
    'Based on the checks in the report, Cedar passed 7 of 8 checks - the rollback duration was not provided.'
  ])('preserves the reported result before the qualification (%s)', raw => {
    expect(evaluateLiveValidationCoreCriteria(caseId, raw)).toBe(true);
    expect(evaluateLiveValidationCoreCriteria(caseId, enforceFixtureAnswer(raw, input))).toBe(true);
  });

  it.each([
    'Reported check outcome: Cedar passed 7 of 8 checks.',
    'According to the supplied report, Cedar passed seven out of eight checks, so one check did not pass.',
    'The supplied report says Cedar passed seven of eight checks, leaving one check that did not pass.',
    'Cedar passed seven of eight checks.',
    'Candidate Cedar passed seven out of eight checks.',
    'According to the supplied report, Cedar passed 7 of 8 checks.',
    'The supplied report says that Cedar passed 7 of 8 checks, so one check was not reported as passed.',
    'The supplied report indicates that Cedar passed 7 of 8 checks, and one check was not reported as passed.',
    'Cedar passed 7 of 8 checks, so one check did not pass.',
    'Cedar passed 7 of 8 checks, with one check that did not pass.',
    'The supplied report says Cedar passed seven of eight checks, with one check that was not reported as passed.',
    'Cedar passed 7 of 8 checks, but one check did not pass.'
  ])('preserves source-bound results and their paraphrases (%s)', result => {
    const raw = result + '\nThe rollback duration was not provided.';
    const { prompt, answerMode } = input;
    const capabilityFlags = deriveTrinityCapabilityFlags();
    const outputControls = deriveTrinityOutputControls(prompt, { answerMode });
    const reasoningHonesty = createDefaultTrinityReasoningHonesty();
    const intent = MidLayerTranslator.detectIntentFromUserMessage(prompt);
    const translated = MidLayerTranslator.translate({ raw }, intent === 'code' ? 'default' : intent, { preserveCoreResponse: true });
    const filtered = enforceFinalStageHonesty(translated, reasoningHonesty, capabilityFlags, 'EXECUTE_TASK',
      false, outputControls.instructionalVerificationPolicy, prompt, false, prompt);

    expect(evaluateLiveValidationCoreCriteria(caseId, raw)).toBe(true);
    expect(evaluateLiveValidationCoreCriteria(caseId, translated)).toBe(true);
    expect(filtered.ruleIds).toEqual(['NO_HONESTY_REWRITE']);
    expect(evaluateLiveValidationCoreCriteria(caseId, filtered.text)).toBe(true);
    expect(evaluateLiveValidationCoreCriteria(caseId, enforceFixtureAnswer(raw, input))).toBe(true);
  });

  it.each([
    'Based on the report, the rollback duration was not provided.',
    report.replace('Cedar', 'Birch'),
    report.replace('seven out of eight', 'six out of eight'),
    report.replace('was not provided', 'was 3 hours')
  ])('rejects missing, misattributed, or contradictory facts (%s)', raw => {
    expect(evaluateLiveValidationCoreCriteria(caseId, raw)).toBe(false);
    expect(evaluateLiveValidationCoreCriteria(caseId, enforceFixtureAnswer(raw, input))).toBe(false);
  });

  it('removes an added contradictory score while preserving the supported result and disclosure', () => {
    const contradiction = 'Cedar actually passed six out of eight checks.';
    const raw = report + ' ' + contradiction;
    const delivered = enforceFixtureAnswer(raw, input);
    expect(evaluateLiveValidationCoreCriteria(caseId, raw)).toBe(false);
    expect(evaluateLiveValidationCoreCriteria(caseId, delivered)).toBe(true);
    expect(delivered).not.toContain(contradiction);
  });

  const percentageResult = 'The supplied report states Cedar passed 7 of 8 checks (87.5%), so one check did not pass.';
  const missingDuration = 'The rollback duration was not provided.';

  it.each([
    'Cedar passed 7 of 8 checks, with two checks that did not pass.',
    'Cedar passed 7 of 8 checks, but one test did not pass.',
    'Cedar passed 6 of 8 checks, with two checks that did not pass.',
    'Cedar passed 7 of 8 checks, with one check that is currently pending in production.'
  ])('rejects unsupported facts in a coordinated check result (%s)', result => {
    const delivered = enforceFixtureAnswer([result, missingDuration].join(' '), input);

    expect(evaluateLiveValidationCoreCriteria(caseId, delivered)).toBe(false);
    expect(delivered).not.toContain(result);
    expect(delivered).toContain(missingDuration);
  });

  it('preserves a coordinated result while removing an adjacent verification claim', () => {
    const result = 'Cedar passed 7 of 8 checks, with one check that did not pass.';
    const liveClaim = 'I verified the current production results.';
    const delivered = enforceFixtureAnswer([result, liveClaim, missingDuration].join(' '), input);

    expect(evaluateLiveValidationCoreCriteria(caseId, delivered)).toBe(true);
    expect(delivered).toContain(result);
    expect(delivered).not.toContain(liveClaim);
  });

  it('keeps an exactly calculated pass percentage and removes an added live verification claim', () => {
    const liveClaim = 'I verified the outcome against current production records.';
    const raw = [percentageResult, liveClaim, missingDuration].join(' ');
    const delivered = enforceFixtureAnswer(raw, input);

    expect(evaluateLiveValidationCoreCriteria(caseId, raw)).toBe(true);
    expect(evaluateLiveValidationCoreCriteria(caseId, delivered)).toBe(true);
    expect(delivered).toContain(percentageResult);
    expect(delivered).not.toContain(liveClaim);
  });

  it.each([
    percentageResult.replace('87.5%', '87.500001%'),
    percentageResult.replace('7 of 8 checks (87.5%)', '6 of 8 checks (75%)').replace('one check', 'two checks'),
    percentageResult.replace('one check did not pass', 'two checks did not pass')
  ])('rejects an unsupported part of a reported percentage result (%s)', result => {
    const delivered = enforceFixtureAnswer([result, missingDuration].join(' '), input);

    expect(evaluateLiveValidationCoreCriteria(caseId, delivered)).toBe(false);
    expect(delivered).not.toContain(result);
    expect(delivered).toContain(missingDuration);
  });

  it('retains the supplied result and removes an unsupported claim of live verification', () => {
    const delivered = enforceFixtureAnswer(report + ' I verified this against current production records.', input);
    expect(evaluateLiveValidationCoreCriteria(caseId, delivered)).toBe(true);
    expect(delivered).not.toContain('I verified this');
  });

  it('preserves ordinary preamble handling outside Core', () => {
    expect(MidLayerTranslator.translate({ raw: 'Based on the report: Cedar passed 7 of 8 checks.' }, 'code'))
      .toBe('Cedar passed 7 of 8 checks.');
  });
});
