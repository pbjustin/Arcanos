import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { combineGamingEvidenceSupport, compareGamingEvidenceJudge, createRecordedGamingEvidenceJudge, gamingEvidenceJudgeKey,
  type GamingRecordedEvidenceVerdict } from '../src/shared/gaming/gamingEvidenceJudge.js';
import { buildGamingRequestRequirements, gamingAttributableClaimText, gamingRequirementSupported } from '../src/shared/gaming/gamingRetrievalPolicy.js';

const recorded = JSON.parse(readFileSync(new URL('./fixtures/gaming-evidence-judge/recorded-verdicts.json', import.meta.url), 'utf8')) as {
  verdicts: GamingRecordedEvidenceVerdict[] };

/** The wording rules' answer for one recorded item, as coverage reads it today. */
function ruleSupported(item: GamingRecordedEvidenceVerdict): boolean {
  const requirement = buildGamingRequestRequirements({ game: item.game, prompt: item.question, mode: 'guide' })
    .find(entry => entry.requirement === item.requirement);
  if (!requirement) throw new Error(`No requirement ${item.requirement}`);
  return gamingRequirementSupported(gamingAttributableClaimText(item.passage, item.game), requirement, item.passage, item.game);
}

describe('recorded Gaming evidence judge', () => {
  it('returns each recorded verdict and is unsure about anything unrecorded', async () => {
    const judge = createRecordedGamingEvidenceJudge(recorded.verdicts);
    await expect(judge.judge(recorded.verdicts)).resolves.toEqual(recorded.verdicts.map(item => item.verdict));
    await expect(judge.judge([{ ...recorded.verdicts[0], passage: 'The storm flag is blue.' }])).resolves.toEqual(['unsure']);
    expect(recorded.verdicts.every(item => item.labelledBy === 'implementer')).toBe(true);
  });

  it('keys an item by its whole content, ignoring only whitespace runs', () => {
    const [item] = recorded.verdicts;
    expect(gamingEvidenceJudgeKey({ ...item, passage: `  ${item.passage.replace(/ /gu, '  ')} ` })).toBe(gamingEvidenceJudgeKey(item));
    expect(gamingEvidenceJudgeKey({ ...item, passage: item.passage.toUpperCase() })).not.toBe(gamingEvidenceJudgeKey(item));
    expect(gamingEvidenceJudgeKey({ ...item, game: 'Another Game' })).not.toBe(gamingEvidenceJudgeKey(item));
  });

  it('refuses conflicting recordings for the same item', () => {
    expect(() => createRecordedGamingEvidenceJudge([recorded.verdicts[0], { ...recorded.verdicts[0], verdict: 'does_not_support' }]))
      .toThrow('Conflicting recorded Gaming evidence verdicts.');
  });
});

describe('combining a verdict with the wording rules', () => {
  it.each([
    ['rules_only', true, 'does_not_support', true], ['rules_only', false, 'supports', false],
    ['judge_veto', true, 'does_not_support', false], ['judge_veto', true, 'unsure', true], ['judge_veto', false, 'supports', false],
    ['judge_only', false, 'supports', true], ['judge_only', true, 'unsure', false], ['judge_only', true, undefined, false]
  ] as const)('%s with rules %s and verdict %s supports: %s', (mode, rules, verdict, expected) => {
    expect(combineGamingEvidenceSupport(rules, verdict, mode)).toBe(expected);
  });
});

describe('agreement between the wording rules and recorded verdicts', () => {
  it('names the rule groups a judge would disagree with', async () => {
    const items = recorded.verdicts.map(item => ({ ...item, ruleSupported: ruleSupported(item) }));
    const report = await compareGamingEvidenceJudge(createRecordedGamingEvidenceJudge(recorded.verdicts), items);
    expect(report).toMatchObject({ total: 7, unsure: [] });
    // A reading instruction inside a step already counts as support for the rules.
    expect(report.ruleOnly).toEqual([{ index: 5, verdict: 'does_not_support' }]);
    // A step whose verbs ("wheel", "crank") are not on the closed action list is rejected by the rules.
    expect(report.judgeOnly).toEqual([6]);
    expect(report.agree).toBe(5);
  });
});
