import { readFileSync } from 'node:fs';
import { describe, expect, test } from '@jest/globals';
import { assessGamingAnswerCoverage, checkGamingAnswerIntegrity, gamingAnswerCoversRequest,
  type GamingAnswerRequirementDecision } from '../src/services/gamingAnswerIntegrity.js';
import { assessGamingRequestCoverage } from '../src/shared/gaming/gamingClearEvidence.js';
import type { GamingEvidenceUnit } from '../src/shared/gaming/gamingEvidenceUnits.js';
import type { GamingStoredKnowledgeContext } from '../src/shared/gaming/gamingStoredEvidenceCore.js';

// Use the reviewed questions with reduced source fixtures and authored answers.
// Earlier withheld provider responses were unavailable for replay.
const profiles = JSON.parse(readFileSync(new URL('../examples/live-validation/gaming-semantic-v2-profiles.json', import.meta.url),
  'utf8')).profiles as Array<{ id: string; input: { query: { game: string; question: string } } }>;

function request(name: string) {
  const { game, question } = profiles.find(profile => profile.id === 'gaming-semantic-' + name)!.input.query;
  return { game, prompt: question };
}

const guide = 'https://guides.example/steps';
function selected(input: { game: string; prompt: string }, passage: string | GamingEvidenceUnit, other?: string) {
  const texts = [typeof passage === 'string' ? passage : passage.text, ...(other ? [other] : [])];
  const fetchedAt = '2026-12-15T00:00:00Z';
  const sources = texts.map((snippet, i) => ({ sourceId: 'guide-' + i, game: input.game, url: i ? guide + '-other' : guide,
    sourceType: 'supplied', fetchedAt, snippet }));
  const knowledge: GamingStoredKnowledgeContext = { context: texts.join('\n'), sources,
    evidence: sources.map(({ sourceId, url, snippet }, i) => ({ sourceId, publicUrl: url, text: snippet,
      recordId: 'record-' + i, revisionId: 'revision-' + i, recordType: 'guide', lexicalScore: 1, combinedScore: 1,
      evidenceUnits: !i && typeof passage !== 'string' ? [passage] : undefined, provenance: { fetchedAt } })) };
  const pipeline = { ...input, mode: 'guide' as const };
  const coverage = assessGamingRequestCoverage(pipeline, knowledge);
  expect(coverage.coverageSatisfied).toBe(true);
  return (answer: string, ...reasons: GamingAnswerRequirementDecision['reason'][]) => {
    // Even negative controls must clear the structural check so failures
    // exercise attribution to the specific requirement and its evidence.
    expect(checkGamingAnswerIntegrity({ answer, prompt: input.prompt, knowledge, advisory: false })).toBeUndefined();
    if (reasons.length) {
      expect(assessGamingAnswerCoverage(answer, pipeline, knowledge, coverage)).toEqual(reasons.map((reason, i) => ({
        requirement: coverage.requirementSupport[i].requirement, evidenceIds: coverage.requirementSupport[i].evidenceIds,
        reason, accepted: reason === 'COVERED'
      })));
    }
    return gamingAnswerCoversRequest(answer, pipeline, knowledge, coverage);
  };
}

describe('post-generation coverage of cited gameplay instructions', () => {
  const route = 'The Cousins Bellic/Walkthrough You are in East Hook and have to drive to the Hove Beach Safehouse in Hove Beach. '
    + 'Just follow the GPS route, which takes you right next to the cab depot. When you arrive at the apartment, a new cutscene begins. '
    + 'When it ends, you will complete the mission.';
  const navigate = 'Drive to the Hove Beach Safehouse in Hove Beach and follow the GPS route.';

  test.each([
    navigate,
    'Drive to the Hove Beach Safehouse in Hove Beach by following the GPS route.',
    'Follow the GPS route to drive to the Hove Beach Safehouse in Hove Beach.',
    'Drive to the Hove Beach Safehouse, following the GPS route.',
    '### The Cousins Bellic\n1. Drive to the Hove Beach Safehouse.\n2. Follow the GPS route.',
    'For “The Cousins Bellic”, drive to the Hove Beach Safehouse by following the GPS route.',
    'Drive to the Hove Beach Safehouse by following the GPS route to complete “The Cousins Bellic”.',
    'In Grand Theft Auto IV, drive to the Hove Beach Safehouse by following the GPS route.',
    'For The Cousins Bellic, drive to the Hove Beach Safehouse and follow the GPS route.'
  ])('preserves the destination and route in %s', answer => {
    expect(selected(request('mission'), route)(answer + ' [1]')).toBe(true);
  });

  test.each([
    navigate.replace('Drive', 'For Another Fare, drive'),
    navigate.replace('Drive', 'Do not drive'),
    'Follow the GPS route.',
    navigate.replace('in Hove Beach', 'in East Hook'),
    navigate.replace('GPS route', 'coastal route'),
    '### Another Fare\n' + navigate,
    '“Another Fare”\n' + navigate,
    'For “Another Fare”, ' + navigate,
    '“For Another Fare,” drive to the Hove Beach Safehouse by following the GPS route.',
    '“Do not” drive to the Hove Beach Safehouse by following the GPS route.',
    'Drive to the Hove Beach Safehouse by following the GPS route to complete “Another Fare”.',
    navigate + ' For Another Fare, buy a coat.',
    navigate + ' Bonus: Buy a coat.',
    '### The Cousins Bellic\n“' + navigate + '”',
    'Buy a coat. ' + navigate
  ])('withholds an incorrect or unsupported route in %s', answer => {
    expect(selected(request('mission'), route)(answer + ' [1]')).toBe(false);
  });

  test('attributes even a verbatim route to its own objective and cited record', () => {
    const covers = selected(request('mission'), route, 'Another Fare: Enter the car. Follow the taxi. The mission ends.');
    expect(covers('Follow the GPS route to drive to the Hove Beach Safehouse. [1](' + guide + ')', 'COVERED')).toBe(true);
    expect(covers(navigate.replace('Drive', 'For Another Fare, drive') + ' [1]', 'OBJECTIVE_MISMATCH')).toBe(false);
    expect(covers(navigate + ' [2]', 'CITATION_MISMATCH')).toBe(false);
    expect(covers('Buy a coat. ' + navigate + ' [1]', 'UNSUPPORTED_CLAIM')).toBe(false);
  });

  test.each([
    'Buy a coat. [2] ' + navigate + ' [1]',
    navigate + ' [1] Do not drive to the Hove Beach Safehouse in Hove Beach. [2]'
  ])('an unrelated citation cannot hide an unsupported step in %s', answer => {
    const covers = selected(request('mission'), route, 'Another Fare: Enter the car. Follow the taxi. The mission ends.');
    expect(covers(answer)).toBe(false);
  });

  const debts = 'Collect debts from Keerava (Bee and Barb), Bersi Honey-Hand (Pawned Prawn) and Haelga (Bunkhouse)';
  const recipients = 'Collect the debts from Keerava at the Bee and Barb, Bersi Honey-Hand at the Pawned Prawn, and Haelga at the Bunkhouse';
  const fields = [{ label: 'Quest', value: 'Taking Care of Business' },
    { label: 'What happens', value: debts + ' without killing anyone. The quest ends.' }];
  const row: GamingEvidenceUnit = { id: 'quest', kind: 'table_row', text: fields.map(field => field.label + ': ' + field.value).join('; '),
    fields, context: { scope: 'table:0/row:2' }, integrity: { status: 'complete', reasons: [] },
    provenance: { sourceUrl: guide, strategy: 'html_table', policyVersion: 'gaming-evidence-units/v1',
      locator: 'html_table:element:2', representation: 'html_dom' } };

  test.each([
    debts + ' without killing anyone.',
    recipients + ' without killing anyone.',
    debts + '. Do not kill anyone.',
    recipients + '. Do not kill anyone.'
  ])('keeps every debtor, location and the prohibition in %s', answer => {
    expect(selected(request('quest'), row)(answer + ' [1]')).toBe(true);
  });

  test.each([
    debts + '.',
    debts + ' while killing anyone.',
    debts + '. Kill anyone.',
    debts + '. Do not kill Keerava.',
    recipients.replace('Haelga', 'Brynjolf') + ' without killing anyone.',
    recipients.replace('Pawned Prawn', 'Bunkhouse') + ' without killing anyone.',
    recipients.replace(', Bersi Honey-Hand at the Pawned Prawn', '') + ' without killing anyone.'
  ])('rejects a changed debtor, location or restriction in %s', answer => {
    expect(selected(request('quest'), row)(answer + ' [1]')).toBe(false);
  });

  test('a prohibition cannot complete a different objective or borrow a second citation', () => {
    const covers = selected(request('quest'), row, 'Loud and Clear: Collect the ledger without killing anyone. The quest ends.');
    expect(covers(debts + '. [1]', 'MISSING_RESTRICTION')).toBe(false);
    expect(covers(debts + ' while killing anyone. [1]', 'RESTRICTION_MISMATCH')).toBe(false);
    expect(covers(debts.replace('Haelga', 'Brynjolf') + ' without killing anyone. [1]', 'ACTION_MISMATCH')).toBe(false);
    expect(covers(debts + '. [1] Do not kill anyone. [2]')).toBe(false);
    expect(covers(debts + '. [1] For Loud and Clear, do not kill anyone. [1]')).toBe(false);
    expect(covers(debts + '. [1] Do not kill anyone. [1]', 'COVERED')).toBe(true);
  });

  const use = 'Sites of Grace serve as useful points for progression and orientation.';
  const mechanic = 'Use Sites of Grace to make progress ' + use;
  test.each([
    use,
    'Sites of Grace act as useful points for progression and orientation.',
    'Sites of Grace can be used to make progress.',
    use + ' You can use them to make progress.',
    'You can use Sites of Grace to make progress.'
  ])('credits the same supported function in %s', answer => {
    expect(selected(request('mechanic'), mechanic)(answer + ' [1]')).toBe(true);
  });

  test.each([
    'Sites of Grace act as checkpoints.',
    'Sites of Grace grant unlimited runes.',
    use + ' They do not serve as useful points for progression and orientation.',
    use + ' You cannot use Sites of Grace to make progress.',
    use + ' You cannot use them to make progress.',
    use + ' They no longer serve as useful points for progression and orientation.',
    use + ' You can use them to make new runes.',
    use + ' They are checkpoints.',
    use + ' This grants unlimited runes.',
    use + ' You cannot make progress with them.',
    use + ' Each Site of Grace grants unlimited runes.',
    use + ' In Skyrim, they grant extra runes.',
    'Sites of Grace act as useful points for progression and orientation and grant unlimited runes.',
    'Sites of Grace can be used to grant unlimited runes.',
    use + ' They act as useful points for progression and orientation only after resting.',
    use + ' They also grant unlimited runes.',
    'In Skyrim, Sites of Grace serve as useful points for progression and orientation.'
  ])('withholds unsupported or contradictory functions in %s', answer => {
    expect(selected(request('mechanic'), mechanic)(answer + ' [1]')).toBe(false);
  });

  test('a valid source number still needs to support the particular paraphrased claim', () => {
    const covers = selected(request('mechanic'), mechanic, 'Sites of Grace let you rest.');
    const claim = 'Sites of Grace act as useful points for progression and orientation.';
    expect(covers(claim + ' [1]', 'COVERED')).toBe(true);
    expect(covers(claim + ' [2]', 'CITATION_MISMATCH')).toBe(false);
  });

  test('each requested function retains its own verdict and evidence even when the first claim fails', () => {
    const input = { game: 'Elden Ring', prompt: 'How do Sites of Grace and Golden Seeds work?' };
    const seeds = 'Golden Seeds increase flask charges.';
    const covers = selected(input, 'Sites of Grace restore health.', seeds);
    expect(covers('Sites of Grace restore mana. [1] ' + seeds + ' [2]', 'UNSUPPORTED_CLAIM', 'COVERED')).toBe(false);
    expect(covers('Sites of Grace replenish HP. [1]', 'COVERED', 'MISSING_CLAIM')).toBe(false);
  });

  test('binds a follow-up to the last named mechanic without transferring evidence or citations', () => {
    const input = { game: 'Wild Vista', prompt: 'How do Amber Shrines and Golden Seeds work?' };
    const shrines = 'Amber Shrines restore health.';
    const seeds = 'Golden Seeds increase flask charges.';
    const covers = selected(input, shrines, seeds);
    const both = shrines + ' [1] ' + seeds + ' [2] ';
    expect(covers(both + 'Use them to increase flask charges. [2]', 'COVERED', 'COVERED')).toBe(true);
    expect(covers(both + 'They increase flask charges. [2]')).toBe(true);
    expect(covers(both + 'Use them to restore health. [1]', 'COVERED', 'UNSUPPORTED_CLAIM')).toBe(false);
    expect(covers(both + 'Use them to increase flask charges. [1]', 'COVERED', 'CITATION_MISMATCH')).toBe(false);
    expect(covers(both + 'They do not increase flask charges. [2]')).toBe(false);
    expect(covers(both + shrines + ' [1] Use them to restore health. [1]')).toBe(true);
    expect(covers(both + 'Use them to grant gold. [2]')).toBe(false);
  });

  test('another game keeps its own destination, route and location qualifier', () => {
    const input = { game: 'Tideglass', prompt: 'How do I complete the quest “Lantern Duty”?' };
    const covers = selected(input, 'Lantern Duty: Travel to the watchtower in Northport. Follow the lanterns. The quest ends.');
    expect(covers('Travel to the watchtower in Northport by following the lanterns. [1]')).toBe(true);
    expect(covers('Travel to the watchtower by following the lanterns. [1]')).toBe(false);
    expect(covers('For The Cousins Bellic, travel to the watchtower in Northport and follow the lanterns. [1]')).toBe(false);
  });

  test('another quest accepts a separate prohibition only for the same restricted object', () => {
    const input = { game: 'Harbor Light', prompt: 'How do I finish the quest “Safe Delivery”?' };
    const covers = selected(input, 'To finish Safe Delivery, deliver the package without breaking the seal.');
    expect(covers('Deliver the package. Don’t break the seal. [1]')).toBe(true);
    expect(covers('Deliver the package. Don’t break the lock. [1]')).toBe(false);
    expect(covers('Deliver the package. Break the seal. [1]')).toBe(false);
  });

  test('another game keeps its own mechanic, subject and quantity', () => {
    const input = { game: 'Wild Vista', prompt: 'How do Amber Shrines work?' };
    const covers = selected(input, 'Use Amber Shrines to restore 20 health.');
    expect(covers('You can use Amber Shrines to restore 20 HP. [1]')).toBe(true);
    expect(covers('Amber Shrines can be used to restore 20 HP. [1]')).toBe(true);
    expect(covers('You can use Amber Shrines to restore 200 HP. [1]')).toBe(false);
    expect(covers('You can use Amber Shrines to restore 20 HP. That also grants unlimited gold. [1]')).toBe(false);
    expect(covers('You can use Amber Shrines to restore 20 HP. An Amber Shrine increases your level. [1]')).toBe(false);
    expect(covers('You can use Sites of Grace to restore 20 HP. [1]')).toBe(false);
  });

  test('a negated source condition stays attached to its effect', () => {
    const input = { game: 'Wild Vista', prompt: 'How do Amber Shrines work?' };
    const effect = 'Amber Shrines restore 20 health only when you are not in combat.';
    const covers = selected(input, effect);
    expect(covers(effect + ' [1]')).toBe(true);
    expect(covers(effect.replace('not ', '') + ' [1]')).toBe(false);
  });

  test('checks every effect after coordinated objects against the selected sentence', () => {
    const source = 'Sites of Grace let you rest, replenish health and flasks, and fast travel between discovered locations.';
    const covers = selected(request('mechanic'), source);
    expect(covers(source + ' [1]')).toBe(true);
    expect(covers(source.replace('discovered', 'all') + ' [1]')).toBe(false);
  });

  test.each(['restore health and other merchants replenish flasks', 'let you rest and nearby merchants replenish health'])(
    'does not borrow a later predicate from a different actor after %s', lead => {
      const covers = selected(request('mechanic'), 'Sites of Grace ' + lead + ' and grant unlimited runes.');
      expect(covers('Sites of Grace grant unlimited runes. [1]')).toBe(false);
    });

  test('only a complete cited explanation can accompany the established function', () => {
    const input = { game: 'Wild Vista', prompt: 'How do Amber Shrines work?' };
    const effect = 'Amber Shrines restore 20 health.';
    const detail = 'These Amber Shrines help beginners during early combat.';
    const covers = selected(input, effect + ' ' + detail, 'Amber Shrines restore 20 health.');
    expect(covers(effect + ' ' + detail + ' [1]')).toBe(true);
    expect(covers(effect + ' [1] ' + detail + ' [2]')).toBe(false);
    expect(covers(detail + ' [1]')).toBe(false);
    expect(covers(effect + ' ' + detail.replace('early', 'all') + ' [1]')).toBe(false);
  });

  test('keeps distinct quest and mechanic requirements independent in either order', () => {
    const input = { game: 'Wild Vista', prompt: 'How do I complete the quest “Safe Delivery”? How do Amber Shrines work?' };
    const task = 'Deliver the package without breaking the seal.';
    const effect = 'Amber Shrines restore health.';
    const covers = selected(input, 'To finish Safe Delivery, ' + task, effect);
    const quest = 'For Safe Delivery, ' + task + ' [1]';
    expect(covers(quest + ' ' + effect + ' [2]', 'COVERED', 'COVERED')).toBe(true);
    expect(covers(effect + ' [2] ' + quest, 'COVERED', 'COVERED')).toBe(true);
    expect(covers(quest + ' ' + effect.replace('health', 'mana') + ' [2]')).toBe(false);
  });

  test('a separate prohibition still needs the exact object, polarity and owner', () => {
    const input = { game: 'Wild Vista', prompt: 'How do I complete the quest “Safe Delivery”?' };
    const covers = selected(input, 'To finish Safe Delivery, deliver the parcel without dropping the parcel.');
    const steps = 'Deliver the parcel. Do not drop the parcel.';
    expect(covers(steps + ' [1]')).toBe(true);
    expect(covers(steps + ' For best results, drop the parcel. [1]')).toBe(false);
    expect(covers(steps.replace('drop the parcel', 'drop the seal') + ' [1]')).toBe(false);
  });
});
