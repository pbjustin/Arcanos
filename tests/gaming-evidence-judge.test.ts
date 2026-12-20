import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { buildGamingEvidenceJudgeEvalSet, compareGamingEvidenceJudgeWithRules, createRecordedGamingEvidenceJudge,
  gamingEvidenceJudgeKey, scoreGamingEvidenceJudge, type GamingRecordedEvidenceVerdict } from '../src/shared/gaming/gamingEvidenceJudge.js';
import type { GamingEvidenceJudge } from '../src/shared/gaming/gamingEvidenceJudgeCore.js';
import { buildGamingRequestRequirements, gamingAttributableClaimText, gamingRequirementSupported } from '../src/shared/gaming/gamingRetrievalPolicy.js';

const recorded = JSON.parse(readFileSync(new URL('./fixtures/gaming-evidence-judge/recorded-verdicts.json', import.meta.url), 'utf8')) as {
  verdicts: GamingRecordedEvidenceVerdict[] };
const corpora = ['v1', 'v2', 'v3', 'v4', 'v5', 'v6'].map(version => JSON.parse(readFileSync(
  new URL(`../examples/evaluation/behavioral/gaming-${version}.json`, import.meta.url), 'utf8')));

describe('recorded Gaming evidence judge', () => {
  it('replays each recorded verdict and answers no for anything unrecorded', async () => {
    const judge = createRecordedGamingEvidenceJudge(recorded.verdicts);
    const outcomes = await judge.judge(recorded.verdicts);
    expect(outcomes.map(outcome => outcome.verdict)).toEqual(recorded.verdicts.map(item => item.verdict));
    await expect(judge.judge([{ ...recorded.verdicts[0], passage: 'The storm flag is blue.' }]))
      .resolves.toEqual([{ verdict: 'no', reliedSentence: null, rejection: 'NOT_RECORDED' }]);
    expect(recorded.verdicts.every(item => item.labelledBy === 'implementer')).toBe(true);
  });

  it('refuses a recorded yes whose sentence is not in its passage, and conflicting recordings', () => {
    expect(() => createRecordedGamingEvidenceJudge([{ ...recorded.verdicts[0], reliedSentence: 'A sentence the passage never says.' }]))
      .toThrow('RELIED_SENTENCE_NOT_IN_PASSAGE');
    expect(() => createRecordedGamingEvidenceJudge([recorded.verdicts[0], { ...recorded.verdicts[0], verdict: 'no', reliedSentence: null }]))
      .toThrow('Conflicting recorded Gaming evidence verdicts.');
  });

  it('keys an item by its whole content, ignoring only whitespace runs', () => {
    const [item] = recorded.verdicts;
    expect(gamingEvidenceJudgeKey({ ...item, passage: `  ${item.passage.replace(/ /gu, '  ')} ` })).toBe(gamingEvidenceJudgeKey(item));
    expect(gamingEvidenceJudgeKey({ ...item, passage: item.passage.toUpperCase() })).not.toBe(gamingEvidenceJudgeKey(item));
    expect(gamingEvidenceJudgeKey({ ...item, part: 'another part' })).not.toBe(gamingEvidenceJudgeKey(item));
  });
});

describe('the eval set from the frozen corpora', () => {
  const items = buildGamingEvidenceJudgeEvalSet(corpora);

  it('labels each case\'s required evidence yes and other same-game evidence no', () => {
    expect(items.length).toBeGreaterThan(0);
    expect(items.filter(item => item.expected === 'yes').length).toBeGreaterThan(30);
    expect(items.filter(item => item.expected === 'no').length).toBeGreaterThan(30);
    for (const item of items.filter(entry => entry.expected === 'no'))
      expect(items.some(other => other.expected === 'yes' && other.question === item.question && other.passage === item.passage)).toBe(false);
  });

  it('is deterministic', () => {
    expect(buildGamingEvidenceJudgeEvalSet(corpora)).toEqual(items);
  });

  it('scores a judge by the unsupported passages it admits', async () => {
    const perfect = createRecordedGamingEvidenceJudge(items.map(item => ({ ...item, verdict: item.expected,
      reliedSentence: item.expected === 'yes' ? item.passage : null, labelledBy: 'corpus' as const })));
    await expect(scoreGamingEvidenceJudge(perfect, items)).resolves.toMatchObject({
      admitted: items.filter(item => item.expected === 'yes').length, unsupportedAdmitted: [], missed: [] });
    const credulous: GamingEvidenceJudge = { id: 'always-yes',
      judge: async requests => requests.map(request => ({ verdict: 'yes', reliedSentence: request.passage })) };
    const score = await scoreGamingEvidenceJudge(credulous, items);
    expect(score.unsupportedAdmitted).toHaveLength(items.filter(item => item.expected === 'no').length);
    const silent: GamingEvidenceJudge = { id: 'unavailable',
      judge: async requests => requests.map(() => ({ verdict: 'no', reliedSentence: null, rejection: 'JUDGE_UNAVAILABLE' })) };
    await expect(scoreGamingEvidenceJudge(silent, items)).resolves.toMatchObject({ admitted: 0, unsupportedAdmitted: [],
      rejections: { JUDGE_UNAVAILABLE: items.length } });
  });
});

describe('agreement between the wording rules and recorded verdicts', () => {
  /** The wording rules' answer for one recorded item, as coverage reads it today. */
  function ruleSupported(item: GamingRecordedEvidenceVerdict): boolean {
    const requirement = buildGamingRequestRequirements({ game: item.game, prompt: item.question, mode: 'guide' })
      .find(entry => entry.requirement === item.part);
    if (!requirement) throw new Error(`No requirement ${item.part}`);
    return gamingRequirementSupported(gamingAttributableClaimText(item.passage, item.game), requirement, item.passage, item.game);
  }

  it('names the passages where a judge and the rules disagree', async () => {
    const items = recorded.verdicts.map(item => ({ ...item, ruleSupported: ruleSupported(item) }));
    const report = await compareGamingEvidenceJudgeWithRules(createRecordedGamingEvidenceJudge(recorded.verdicts), items);
    expect(report).toMatchObject({ total: 7, agree: 5 });
    // The rules count a reading instruction inside a step as support.
    expect(report.ruleOnly).toEqual([5]);
    // The closed verb list rejects a step whose verbs are "wheel" and "crank".
    expect(report.judgeOnly).toEqual([6]);
  });
});
