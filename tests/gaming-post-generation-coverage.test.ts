import { readFileSync } from 'node:fs';
import { describe, expect, test } from '@jest/globals';
import { assessGamingAnswerCoverage, checkGamingAnswerIntegrity, gamingAnswerCoversRequest, hasGamingAnswerClaimCoverage,
  type GamingAnswerRequirementDecision } from '../src/services/gamingAnswerIntegrity.js';
import { assessGamingClearEvidence, assessGamingRequestCoverage } from '../src/shared/gaming/gamingClearEvidence.js';
import { createGamingGameplaySelection, requiresGamingGameplaySelection } from '../src/services/gamingGameplaySelection.js';
import { gamingAttributableClaimText, gamingMechanicClaims, scopeGamingEvidenceParagraphs } from '../src/shared/gaming/gamingRetrievalPolicy.js';
import { buildGamingSourceEditionQualification } from '../src/shared/gaming/gamingGameIdentity.js';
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
  const covers = (answer: string, ...reasons: GamingAnswerRequirementDecision['reason'][]) => {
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
  return Object.assign(covers, { pipeline, knowledge, coverage, selection() {
    knowledge.clearEvidenceAssessment = assessGamingClearEvidence(pipeline, knowledge, { requireRequestCoverage: true });
    return createGamingGameplaySelection(pipeline, knowledge, coverage);
  } });
}

describe('post-generation coverage of cited gameplay instructions', () => {
  const route = 'The Cousins Bellic/Walkthrough You are in East Hook and have to drive to the Hove Beach Safehouse in Hove Beach. '
    + 'Just follow the GPS route, which takes you right next to the cab depot. When you arrive at the apartment, a new cutscene begins. '
    + 'When it ends, you will complete the mission.';
  const navigate = 'Drive to the Hove Beach Safehouse in Hove Beach and follow the GPS route.';

  test('a selected route includes every action, even when only the endpoint was needed for legacy coverage', () => {
    const fixture = selected(request('mission'), route);
    const selector = fixture.selection()!;
    const { facts } = JSON.parse(selector.sourceCatalog);
    const answer = selector.render(JSON.stringify({ claims: [facts[0].id] }));
    expect(answer).toBe('### The Cousins Bellic\n1. You are in East Hook and have to drive to the Hove Beach Safehouse in Hove Beach. [1]\n'
      + '2. Just follow the GPS route, which takes you right next to the cab depot. [1]\n'
      + '3. When you arrive at the apartment, a new cutscene begins. [1]\n4. When it ends, you will complete the mission. [1]');
    expect(selector.matches(answer.split('\n').at(-1)!)).toBe(false);
    expect(selector.matches(answer.replace('Hove Beach', 'South Beach'))).toBe(false);
    expect(selector.matches(answer.replace('Just follow', 'Do not follow'))).toBe(false);
    expect(selector.matches(answer + ' You also earn 700 credits. [1]')).toBe(false);
    expect(fixture(answer)).toBe(true);
  });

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

  test('a route modifier must identify the same journey and the same directions', () => {
    const covers = selected(request('mission'), route);
    const drive = 'Drive to the Hove Beach Safehouse';
    expect(covers(drive + ' using the GPS route. [1]', 'COVERED')).toBe(true);
    expect(covers(drive + ' via the GPS route. [1]', 'COVERED')).toBe(true);
    expect(covers(drive + ' via the coastal route. [1]', 'ACTION_MISMATCH')).toBe(false);
    expect(covers('Walk to the Hove Beach Safehouse using the GPS route. [1]')).toBe(false);
    expect(covers('Drive to East Hook using the GPS route. [1]')).toBe(false);
    expect(covers('For Another Fare, ' + drive + ' via the GPS route. [1]', 'OBJECTIVE_MISMATCH')).toBe(false);
    expect(covers(drive + ' using the GPS route only at night. [1]')).toBe(false);
  });

  test('only the validated arrival and outcome may follow the matching cited route', () => {
    const covers = selected(request('mission'), route, 'Another Fare: Follow the taxi. The mission ends.');
    const outcome = 'When you arrive at the apartment, a new cutscene begins. When it ends, you will complete the mission.';
    expect(covers(navigate + ' ' + outcome + ' [1]', 'COVERED')).toBe(true);
    expect(covers(navigate + ' [1] ' + outcome + ' [2]')).toBe(false);
    expect(covers(navigate + ' ' + outcome.replace('apartment', 'depot') + ' [1]')).toBe(false);
    expect(covers(navigate.replace('GPS', 'coastal') + ' ' + outcome + ' [1]')).toBe(false);
    expect(covers(outcome + ' [1]')).toBe(false);
  });

  test('a selected procedure retains its required arrival and rejects a shortened or changed ending', () => {
    const input = { game: 'Cloud Fallow', prompt: 'How do I finish the mission “Night Shift”?' };
    const route = 'Night Shift Walkthrough\n1. Walk to the garage.\n2. Enter the car.\n';
    const arrival = 'After you arrive at Bridge, the mission ends.';
    const outcome = 'When it ends, you complete the mission.';
    const fixture = selected(input, route + arrival + '\n' + outcome);
    const selector = fixture.selection()!;
    const [fact] = JSON.parse(selector.sourceCatalog).facts;
    expect(fact.steps).toEqual(['Walk to the garage.', 'Enter the car.', arrival, outcome]);
    const answer = selector.render(JSON.stringify({ claims: [fact.id] }));
    const firstTwo = '### Night Shift\n1. Walk to the garage. [1]\n2. Enter the car. [1]';
    expect(answer).toBe(firstTwo + '\n3. ' + arrival + ' [1]\n4. ' + outcome + ' [1]');
    expect(fixture(answer)).toBe(true);
    for (const invalid of [firstTwo, answer.replace('Bridge', 'Station'), answer.replace('3. ' + arrival + ' [1]\n', '')]) {
      expect(selector.matches(invalid)).toBe(false);
      expect(fixture(invalid)).toBe(false);
    }
  });

  test('a separate arrival must be safe and fit the procedure budget, while unconditional outcomes stay optional', () => {
    const input = { game: 'Cloud Fallow', prompt: 'How do I finish the mission “Night Shift”?' };
    const route = 'Night Shift Walkthrough\n1. Walk to the garage.\n2. Enter the car.\n';
    const firstTwo = '### Night Shift\n1. Walk to the garage. [1]\n2. Enter the car. [1]';
    const ordinary = selected(input, route + 'The mission ends.').selection()!;
    expect(ordinary.render(JSON.stringify({ claims: [JSON.parse(ordinary.sourceCatalog).facts[0].id] }))).toBe(firstTwo);
    const ending = 'Once you reach Bridge, a cutscene begins. When it ends, you complete the mission.';
    expect(selected(input, route + ending.replace('Bridge', 'Bridge and open the gate')).selection()).toBeUndefined();
    const long = route + '3. Drive to the inn.\n4. Park the car.\n5. Enter the inn.\n6. Collect the key.\n7. Open the gate.\n';
    expect(selected(input, long + ending).selection()).toBeUndefined();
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

  test('an affirmative player frame preserves the complete list and its restriction', () => {
    const covers = selected(request('quest'), row);
    const collect = recipients.replace('Collect', 'collect');
    expect(covers('You must ' + collect + ' without killing anyone. [1]', 'COVERED')).toBe(true);
    expect(covers('To finish Taking Care of Business, you need to ' + collect + '. Do not kill anyone. [1]', 'COVERED')).toBe(true);
    expect(covers('You must ' + collect + '. [1]', 'MISSING_RESTRICTION')).toBe(false);
    expect(covers('You must ' + collect + '. Do not kill Keerava. [1]', 'RESTRICTION_MISMATCH')).toBe(false);
    expect(covers('You must ' + collect.replace('Pawned Prawn', 'Bunkhouse') + ' without killing anyone. [1]', 'ACTION_MISMATCH')).toBe(false);
    expect(covers('You must not ' + collect + ' without killing anyone. [1]')).toBe(false);
    expect(covers('You must ' + collect + ' without killing anyone. Buy a coat. [1]')).toBe(false);
  });

  test('only the outcome in the same validated objective row can accompany a restricted action', () => {
    const reward = 'You are now a member and Tonilia gives you the Thieves Guild Armor';
    const rewardFields = [fields[0], { ...fields[1], value: debts + ' without killing anyone. ' + reward }];
    const covers = selected(request('quest'), { ...row, fields: rewardFields,
      text: rewardFields.map(field => field.label + ': ' + field.value).join('; ') });
    const action = debts + ' without killing anyone. ';
    expect(covers(action + reward + '. [1]', 'COVERED')).toBe(true);
    expect(covers(action + reward.replace('Armor', 'Gold') + '. [1]')).toBe(false);
    expect(covers(debts + '. ' + reward + '. [1]')).toBe(false);
    expect(covers(reward + '. [1]')).toBe(false);
  });

  test('a copied reward cannot authorize an additional instruction', () => {
    const action = debts + ' without killing anyone. ';
    const extra = 'Tonilia gives you the armor and you can kill everyone.';
    const extended = [fields[0], { ...fields[1], value: action + extra }];
    const covers = selected(request('quest'), { ...row, fields: extended,
      text: extended.map(field => field.label + ': ' + field.value).join('; ') });
    expect(covers(action + extra + ' [1]')).toBe(false);
  });

  const use = 'Sites of Grace serve as useful points for progression and orientation.';
  const mechanic = 'Use Sites of Grace to make progress ' + use;
  test('three reviewed profile shapes produce cited claims from authored passages', () => {
    for (const [name, source, expected] of [['mission', route, 'Just follow the GPS route, which takes you right next to the cab depot.'],
      ['quest', row, debts + ' without killing anyone.'], ['mechanic', mechanic, use]] as const) {
      const fixture = selected(request(name), source);
      const selector = fixture.selection()!;
      expect(selector).toBeDefined();
      const { facts } = JSON.parse(selector.sourceCatalog);
      const answer = selector.render(JSON.stringify({ claims: facts.map((fact: { id: string }) => fact.id) }));
      expect(answer).toContain(expected + ' [1]');
      expect(fixture(answer)).toBe(true);
    }
  });

  test('each rendered objective retains its complete source wording and cannot borrow another block', () => {
    const input = { game: 'Tideglass', prompt: 'How do I finish the quest “First Light”? How do I complete the quest “Last Light”?' };
    const fixture = selected(input, 'To finish First Light, bring 2 parcels to Vale, where entry is limited to dawn.',
      'To finish Last Light, bring 3 lanterns to Sol without ringing the bell.');
    const first = '### First Light\n1. Bring 2 parcels to Vale, where entry is limited to dawn. [1]';
    const last = '### Last Light\n1. Bring 3 lanterns to Sol without ringing the bell. [2]';
    const both = first + '\n\n' + last;
    const selector = fixture.selection()!;
    const claims = JSON.parse(selector.sourceCatalog).facts.map((fact: { id: string }) => fact.id);
    expect(selector.render(JSON.stringify({ claims: claims.reverse() }))).toBe(both);
    expect(fixture(both, 'COVERED', 'COVERED')).toBe(true);
    for (const invalid of [first, last, both.replace('[1]', '[2]'), both.replace('[2]', '[1]'),
      both.replace(', where entry is limited to dawn', ''), both.replace('dawn', 'dusk'),
      both.replace(' without ringing the bell', ''), both.replace('Last Light', 'First Light'),
      first + '\n\nSkip the gate. [1]\n\n' + last, both + '\n\n' + last,
      'Buy a coat. [1]\n\n' + both, both + '\n\n### Other\n1. Open the gate. [2]']) {
      expect(fixture(invalid)).toBe(false);
    }
  });

  test('a rendered objective can share an answer with an independently verified mechanic', () => {
    const input = { game: 'Tideglass', prompt: 'How do I finish the quest “First Light”? What do Amber Shrines do?' };
    const fixture = selected(input, 'To finish First Light, bring 2 parcels to Vale, where entry is limited to dawn.',
      'Amber Shrines restore health.');
    const selector = fixture.selection()!;
    const claims = JSON.parse(selector.sourceCatalog).facts.map((fact: { id: string }) => fact.id);
    const answer = selector.render(JSON.stringify({ claims }));
    expect(answer).toContain('where entry is limited to dawn. [1]\n\nAmber Shrines restore health. [2]');
    expect(fixture(answer)).toBe(true);
    expect(fixture(answer.replace('health', 'mana'))).toBe(false);
    expect(fixture(answer.replace('[2]', '[1]'))).toBe(false);
    expect(fixture(answer + '\n\nSkip the gate. [1]')).toBe(false);
  });

  test('a rendered objective and a separate location must each match their own complete cited block', () => {
    const input = { game: 'Wild Vista', prompt: 'How do I complete "Night Shift", and where can I find Amber Shrines?' };
    const place = 'Amber Shrines are found in Golden Vale.';
    const covers = selected(input, 'To complete Night Shift, park in the destination marker.', place);
    const objective = '### Night Shift\n1. Park in the destination marker. [1]';
    const location = place + ' [2]';
    const answer = objective + '\n\n' + location;
    expect(covers(answer, 'COVERED', 'COVERED')).toBe(true);
    expect(covers(location + '\n\n' + objective)).toBe(true);
    for (const invalid of [objective, answer.replace('[2]', '[1]'), answer.replace('Golden Vale', 'Silver Vale'),
      answer + '\n\n' + location, answer + '\n\nBuy a coat. [2]', answer + ' Buy a coat. [2]']) {
      expect(covers(invalid)).toBe(false);
    }
    const multi = selected(input, 'Night Shift: Get into the car. Park in the destination marker.', place);
    expect(multi(answer.replace('1. Park', '1. Get into the car. [1]\n2. Park'))).toBe(true);
    expect(multi(answer)).toBe(false);
  });

  test('only the exact standalone notices established by the selected source can precede a route', () => {
    const input = { game: 'Tideglass', prompt: 'How do I finish the quest “First Light”?' };
    const fixture = selected(input, 'To finish First Light, bring 2 parcels to Vale, where entry is limited to dawn.');
    const route = '### First Light\n1. Bring 2 parcels to Vale, where entry is limited to dawn. [1]';
    const edition = buildGamingSourceEditionQualification('base-game', input);
    const partial = 'Some selected source material was only partially extracted. This answer is limited to the intact passages available for review.';
    expect(edition).toContain('The cited guide reports edition:');
    const prefixed = edition + '\n\n' + partial + '\n\n' + route;
    expect(fixture(prefixed)).toBe(false);
    fixture.knowledge.sources[0].freshnessMetadata = { edition: 'base-game', partialExtraction: true };
    expect(fixture(prefixed)).toBe(true);
    for (const invalid of [prefixed.replace('base-game', 'other'), prefixed.replace('only partially', 'fully'),
      prefixed.replace('dawn', 'dusk'), edition + ' ' + route, edition + '\n\nBuy a coat.\n\n' + route,
      route + '\n\n' + partial, edition + '\n\n' + prefixed]) expect(fixture(invalid)).toBe(false);
  });

  test('each objective needs its own complete selection, including restrictions and assigned citations', () => {
    const input = { game: 'Tideglass', prompt: 'How do I finish the quest “Quiet Bell”? How do I complete the quest “Last Light”?' };
    const fixture = selected(input, 'To finish Quiet Bell, open the gate without ringing the bell.',
      'To finish Last Light, bring 3 lanterns to Sol.');
    const selector = fixture.selection()!;
    const { facts } = JSON.parse(selector.sourceCatalog);
    const ids = facts.map((fact: { id: string }) => fact.id);
    expect(ids).toHaveLength(2);
    expect(() => selector.render(JSON.stringify({ claims: [ids[0]] }))).toThrow();
    expect(() => selector.render(JSON.stringify({ claims: [ids[1]] }))).toThrow();
    const answer = selector.render(JSON.stringify({ claims: ids.reverse() }));
    expect(answer).toBe('### Quiet Bell\n1. Open the gate without ringing the bell. [1]\n\n### Last Light\n1. Bring 3 lanterns to Sol. [2]');
    expect(selector.matches(answer.replace('without ringing', 'while ringing'))).toBe(false);
    expect(selector.matches(answer.replace('[1]', '[2]'))).toBe(false);
    fixture.knowledge.evidence![0].revisionId = 'changed';
    expect(selector.matches(answer)).toBe(false);
    expect(() => selector.render(JSON.stringify({ claims: ids }))).toThrow();
  });

  test.each(['Where can I find Hoppers?', 'Can Hoppers move water?', 'How do I craft Hoppers?'])(
    'topic overlap cannot convert a different question into a function request: %s', prompt => {
      const input = { game: 'Cloud Fallow', mode: 'guide' as const, prompt, semanticTerms: ['hoppers', 'items'] };
      expect(requiresGamingGameplaySelection(input)).toBe(false);
    });

  test('keeps every requested subject and rejects forged references', () => {
    const input = { game: 'Elden Ring', prompt: 'How do Sites of Grace and Golden Seeds work?' };
    const fixture = selected(input, 'Sites of Grace restore health.', 'Golden Seeds increase flask charges.');
    const selector = fixture.selection()!;
    const ids: string[] = JSON.parse(selector.sourceCatalog).facts.map((fact: { id: string }) => fact.id);
    expect(ids).toHaveLength(2);
    expect(() => selector.render(JSON.stringify({ claims: [ids[0]] }))).toThrow();
    expect(selector.render(JSON.stringify({ claims: ids }))).toBe('Sites of Grace restore health. [1]\n\nGolden Seeds increase flask charges. [2]');
    fixture.coverage.requirementSupport[0].evidenceIds = ['record-1'];
    expect(fixture.selection()).toBeUndefined();
  });

  test('a location lookup requires an actual destination even when suggested terminology describes a use', () => {
    const input = { game: 'Delta Hearth', prompt: 'Where can I locate Sun Dials?', semanticTerms: ['function'] };
    const fixture = selected(input, 'Sun Dials are found near the Observatory.');
    expect(fixture('Sun Dials are near the Observatory. [1]')).toBe(true);
    expect(fixture('Sun Dials are near the Wharf. [1]')).toBe(false);
    expect(fixture('Sun Dials let you measure time. [1]')).toBe(false);
  });

  test('an acquired game preamble does not suppress the supported function', () => {
    const input = { game: 'Cloud Fallow', prompt: 'What do Hoppers do?' };
    const selector = selected(input, 'In Cloud Fallow, Hoppers restore 12 stamina.').selection()!;
    expect(selector.render(JSON.stringify({ claims: [JSON.parse(selector.sourceCatalog).facts[0].id] })))
      .toBe('Hoppers restore 12 stamina. [1]');
  });

  test('a condition in the question must survive selection', () => {
    const input = { game: 'Cloud Fallow', prompt: 'How do Hoppers work without redstone?' };
    expect(selected(input, 'Hoppers move items between containers only with redstone.').selection()).toBeUndefined();
    expect(selected(input, 'Hoppers move items between containers.').selection()).toBeUndefined();
    const selector = selected(input, 'Hoppers move items between containers without redstone.').selection()!;
    expect(selector.render(JSON.stringify({ claims: [JSON.parse(selector.sourceCatalog).facts[0].id] })))
      .toBe('Hoppers move items between containers without redstone. [1]');
    const fronted = selected(input, 'Without redstone, Hoppers move items between containers.').selection()!;
    expect(fronted.render(JSON.stringify({ claims: [JSON.parse(fronted.sourceCatalog).facts[0].id] })))
      .toBe('Without redstone, Hoppers move items between containers. [1]');
  });

  test('a negative passive idiom does not supply an effect', () => {
    expect(gamingMechanicClaims('Hoppers can be used to no avail.',
      { relation: 'function', terms: ['hoppers'], requirement: 'requested function' })).toEqual([]);
  });

  test.each(['can be used to reset progress; only after dusk.',
    'can be used to reset progress. This is false.', 'can be used to reset progress. It costs 12 mana.',
    'can be used to reset progress. Visit the tower. Hoppers can be used to reset progress. This requires two gems.',
    'restore 3 HP but testing does not verify its use.', 'let you restore health but the source does not verify its use.',
    'can be used to reset progress. This requires two gems.', 'can be used to reset progress. It needs a key.',
    'can be used to reset progress. Never reset progress.'])('cannot turn an incomplete passive effect into an unconditional fact: %s', predicate => {
    const input = { game: 'Cloud Fallow', prompt: 'What do Hoppers do?' };
    expect(selected(input, 'Hoppers ' + predicate).selection()).toBeUndefined();
  });

  test.each([
    'When health is low, Amber Shrines restore health.',
    'Amber Shrines restore health when health is low.'
  ])('binds the requested condition and citation in either position: %s', source => {
    const input = { game: 'Wild Vista', prompt: 'What do Amber Shrines do when health is low?' };
    const fixture = selected(input, 'Amber Shrines restore health when health is high.', source);
    const selector = fixture.selection()!;
    expect(selector).toBeDefined();
    const { facts } = JSON.parse(selector.sourceCatalog);
    expect(facts).toEqual([expect.objectContaining({ effect: source, source: 2 })]);
    const answer = selector.render(JSON.stringify({ claims: [facts[0].id] }));
    expect(answer).toBe(source + ' [2]');
    expect(fixture(answer)).toBe(true);
    expect(fixture(source + ' [1]')).toBe(false);
  });

  test.each([
    'Amber Shrines restore health.',
    'When health is not low, Amber Shrines restore health.',
    'Amber Shrines restore health when health is not low.',
    'When health is high, Amber Shrines restore health when health is low.',
    'When health is low, Amber Shrines restore health when health is high.'
  ])('rejects missing or conflicting conditions in %s', source => {
    const input = { game: 'Wild Vista', prompt: 'What do Amber Shrines do when health is low?' };
    expect(selected(input, source).selection()).toBeUndefined();
  });

  test('a separate warning stays relevant without borrowing another paragraph’s procedure', () => {
    const input = { game: 'Wild Vista', mode: 'guide' as const, prompt: 'How do Amber Shrines work?' };
    const fact = 'Amber Shrines restore 20 health.';
    expect(scopeGamingEvidenceParagraphs(fact + '\n\nOnly at dawn.', input)).toBe('');
    expect(scopeGamingEvidenceParagraphs('Reach the harbor. Check the map before leaving.\n\n' + fact, input)).toBe(fact);
  });

  test('keeps a complete source qualification even when the legacy action key omitted an aside', () => {
    const input = { game: 'Cloud Fallow', prompt: 'How do I finish the quest “First Light”?' };
    const selector = selected(input, 'To finish First Light, bring 2 parcels to Vale, where entry is limited to dawn.').selection()!;
    expect(selector.render(JSON.stringify({ claims: [JSON.parse(selector.sourceCatalog).facts[0].id] })))
      .toBe('### First Light\n1. Bring 2 parcels to Vale, where entry is limited to dawn. [1]');
  });

  test('does not select one of two incompatible quantities for the same claim', () => {
    const game = 'Cloud Fallow';
    expect(selected({ game, prompt: 'What do Hoppers do?' },
      'Hoppers restore 12 stamina. Hoppers restore 20 stamina.').selection()).toBeUndefined();
    expect(selected({ game, prompt: 'How do I finish the quest “First Light”?' },
      'To finish First Light, bring 2 parcels to Vale. To finish First Light, bring 4 parcels to Vale.').selection()).toBeUndefined();
  });

  test('accepts the requested game’s registered alias without inventing cross-edition equivalence', () => {
    const input = { ...request('quest'), game: 'The Elder Scrolls V: Skyrim' };
    const selector = selected(input, row).selection()!;
    expect(selector.render(JSON.stringify({ claims: [JSON.parse(selector.sourceCatalog).facts[0].id] })))
      .toContain(debts + ' without killing anyone.');
    expect(requiresGamingGameplaySelection({ ...input, mode: 'guide',
      prompt: input.prompt.replace('in Skyrim', 'in Oblivion') })).toBe(false);
  });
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

  test('distinguishes the requested game in a function statement from a claim about location', () => {
    const covers = selected(request('mechanic'), mechanic, 'Sites of Grace let you rest.');
    const scoped = use.replace('Grace serve', 'Grace in Elden Ring serve');
    expect(covers(scoped + ' [1]', 'COVERED')).toBe(true);
    expect(covers(scoped + ' [2]', 'CITATION_MISMATCH')).toBe(false);
    expect(covers(scoped.replace('Elden Ring', 'Skyrim') + ' [1]', 'UNSUPPORTED_LOCATION')).toBe(false);
    expect(covers(scoped.replace('serve', 'do not serve') + ' [1]')).toBe(false);
    expect(covers(scoped + ' They are found near Northport. [1]', 'UNSUPPORTED_LOCATION')).toBe(false);
    expect(covers(scoped + ' They grant unlimited runes. [1]', 'UNSUPPORTED_CLAIM')).toBe(false);
    expect(covers(use + ' They are found in Elden Ring. [1]', 'UNSUPPORTED_LOCATION')).toBe(false);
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

  test('a different game binds the trail and terminal event to its own objective', () => {
    const input = { game: 'Tideglass', prompt: 'How do I complete the quest “Lantern Duty”?' };
    const covers = selected(input, 'Lantern Duty: Travel to the watchtower in Northport. Follow the blue trail. The quest ends.');
    const instruction = 'Travel to the watchtower in Northport via the blue trail. The quest ends.';
    expect(covers(instruction + ' [1]', 'COVERED')).toBe(true);
    expect(covers(instruction.replace('blue', 'red') + ' [1]')).toBe(false);
    expect(covers(instruction.replace(' in Northport', '') + ' [1]')).toBe(false);
  });

  test('another quest accepts a separate prohibition only for the same restricted object', () => {
    const input = { game: 'Harbor Light', prompt: 'How do I finish the quest “Safe Delivery”?' };
    const covers = selected(input, 'To finish Safe Delivery, deliver the package without breaking the seal.');
    expect(covers('Deliver the package. Don’t break the seal. [1]')).toBe(true);
    expect(covers('Deliver the package. Don’t break the lock. [1]')).toBe(false);
    expect(covers('Deliver the package. Break the seal. [1]')).toBe(false);
    const action = 'Deliver the package without breaking the seal. ';
    const extra = 'When you arrive at the tower and break the seal, a new cutscene begins. When it ends, you will complete the quest.';
    const extended = selected(input, 'To finish Safe Delivery, ' + action + extra);
    expect(extended(action + extra + ' [1]')).toBe(false);
  });

  test('another game keeps its own mechanic, subject and quantity', () => {
    const input = { game: 'Wild Vista', prompt: 'How do Amber Shrines work?' };
    const covers = selected(input, 'Use Amber Shrines to restore 20 health.');
    expect(covers('Amber Shrines in Wild Vista restore 20 HP. [1]', 'COVERED')).toBe(true);
    expect(covers('Amber Shrines in Wild Vista restore 200 HP. [1]', 'UNSUPPORTED_CLAIM')).toBe(false);
    expect(covers('Amber Shrines in Wild Vista only restore 20 HP. [1]')).toBe(false);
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

  test.each(['Amber Shrines', 'Amber Shrines in Wild Vista'])('preserves the entire effect of %s', subject => {
    const input = { game: 'Wild Vista', prompt: 'How do Amber Shrines work?' };
    const covers = selected(input, 'Amber Shrines restore 20 health.');
    expect(covers(subject + ' restore 20 health and recharge at dusk. [1]')).toBe(false);
    const conditional = selected(input, 'Amber Shrines restore 20 health when you rest.');
    expect(conditional(subject + ' restore 20 health when you rest and grant unlimited gold. [1]')).toBe(false);
    expect(conditional(subject + ' restore 20 health when you rest and are found in Stone Bay. [1]')).toBe(false);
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
    expect(covers(quest + ' Amber Shrines in Wild Vista restore health. [2]', 'COVERED', 'COVERED')).toBe(true);
    expect(covers(quest + ' Amber Shrines in Wild Vista restore mana. [2]', 'COVERED', 'UNSUPPORTED_CLAIM')).toBe(false);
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

describe('prose checked against the acquired sentences of its cited source', () => {
  // One page can be acquired as several records. Each text in `records` is one record of the same page.
  function acquired(input: { game: string; prompt: string; mode?: 'guide' | 'build' }, records: string[], other?: string) {
    const fetchedAt = '2026-12-15T00:00:00Z';
    const pages = [records, ...(other ? [[other]] : [])];
    const sources = pages.map((texts, i) => ({ sourceId: 'page-' + i, game: input.game, url: guide + '-' + i,
      sourceType: 'supplied', fetchedAt, snippet: texts.join(' ') }));
    const knowledge: GamingStoredKnowledgeContext = { context: pages.flat().join('\n'), sources,
      evidence: pages.flatMap((texts, i) => texts.map((text, part) => ({ sourceId: sources[i].sourceId, publicUrl: sources[i].url, text,
        recordId: `record-${i}:${part}`, revisionId: 'revision-' + i, recordType: 'guide', lexicalScore: 1, combinedScore: 1,
        provenance: { fetchedAt } }))) };
    const pipeline = { mode: 'guide' as const, ...input };
    const coverage = assessGamingRequestCoverage(pipeline, knowledge);
    expect(coverage.coverageSatisfied).toBe(true);
    return (answer: string) => {
      const decisions = assessGamingAnswerCoverage(answer, pipeline, knowledge, coverage);
      // A guide answer written as prose is delivered only when every row is supported.
      return { reasons: decisions.map(row => row.reason), delivered: hasGamingAnswerClaimCoverage(decisions) };
    };
  }

  const stages = 'Classic Ventures span five stages and Expert Ventures span eight.';
  const challenges = 'Classic Ventures and Expert Ventures are subscriber challenges.';
  const rewards = 'Players earn Origin Story gear as rewards for completing Venture stages.';
  const ventures = () => acquired({ game: 'Star Wars: The Old Republic', prompt: 'Tell me more about ventures in Star Wars: The Old Republic' },
    [`In the game Star Wars: The Old Republic, ${challenges} ${stages} ${rewards}`],
    'In the game Star Wars: The Old Republic, Ventures require a subscription.');

  test('a sentence that no claim pattern reads is supported as a complete sentence of the source it cites', () => {
    const assess = ventures();
    // The stage sentence has no verb the claim patterns know. Its support is the acquired sentence itself.
    expect(gamingAttributableClaimText(stages, 'Star Wars: The Old Republic')).toBe('');
    expect(assess(stages + ' [1]')).toEqual({ reasons: ['COVERED'], delivered: true });
    expect(assess(`${challenges} ${stages} ${rewards} [1]`)).toEqual({ reasons: ['COVERED', 'COVERED', 'COVERED'], delivered: true });
  });

  test.each([
    ['a changed number', stages.replace('five', 'six') + ' [1]', ['NOT_ASSESSED']],
    ['a shortened sentence', 'Classic Ventures span five stages. [1]', ['UNSUPPORTED_CLAIM']],
    ['an added clause', stages.replace('eight.', 'eight on every difficulty.') + ' [1]', ['NOT_ASSESSED']],
    ['a citation to another source', stages + ' [2]', ['NOT_ASSESSED']],
    ['no citation', stages, ['NOT_ASSESSED']],
    ['an added sentence that no source holds', `${stages} [1] Expert Ventures span ten stages on the hardest setting. [1]`,
      ['COVERED', 'NOT_ASSESSED']]
  ])('the same sentence with %s is not delivered', (_name, answer, reasons) => {
    expect(ventures()(answer)).toEqual({ reasons, delivered: false });
  });

  const setup = 'In Elden Ring, the base-game solo PvE Samurai Uchigatana bleed setup uses the starting katana and Unsheathe.';
  const limit = 'Repeated attacks build bleed only against vulnerable enemies;';
  const action = 'preserve stamina to dodge safely.';
  const vigor = 'For Elden Ring base-game Samurai solo PvE, Vigor allocation through level 50 prioritizes survival before Dexterity.';
  const samurai = () => acquired({ game: 'Elden Ring', mode: 'build', prompt: 'Explain Uchigatana bleed setup; Vigor allocation through level 50.' },
    [`${setup} ${limit} ${action}`, `${vigor} This allocation assumes the starting Uchigatana requirements are already met.`]);

  test('a restriction in another clause of the action’s own sentence stays beside it in a paragraph drawn from two records', () => {
    // Citation parsing splits the sentence at its semicolon, and the paragraph is no single record's text.
    expect(samurai()(`${setup} ${limit} ${action} ${vigor} [1]`))
      .toEqual({ reasons: ['COVERED', 'COVERED', 'COVERED', 'COVERED'], delivered: true });
  });

  test.each([
    ['is dropped', `${setup} Preserve stamina to dodge safely. ${vigor} [1]`, ['COVERED', 'MISSING_RESTRICTION', 'COVERED']],
    ['is moved behind another sentence', `${limit.replace(';', '.')} ${vigor} Preserve stamina to dodge safely. [1]`,
      ['COVERED', 'MISSING_RESTRICTION', 'NOT_ASSESSED']],
    ['is reworded', `${setup} Repeated attacks build bleed against most enemies; ${action} ${vigor} [1]`,
      ['COVERED', 'MISSING_RESTRICTION', 'COVERED', 'NOT_ASSESSED']]
  ])('the action is rejected when that clause %s', (_name, answer, reasons) => {
    expect(samurai()(answer)).toEqual({ reasons, delivered: false });
  });
});
