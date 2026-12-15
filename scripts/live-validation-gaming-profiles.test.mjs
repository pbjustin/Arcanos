import assert from 'node:assert/strict';
import test from 'node:test';
import { LIVE_VALIDATION_SEMANTIC_CASES, LIVE_VALIDATION_SEMANTIC_PROFILE } from './live-validation-budget.mjs';
import { createLiveValidationSourceGuard } from './live-validation-egress.mjs';
import {
  LIVE_VALIDATION_ALL_PROFILE_NAMES, LIVE_VALIDATION_PROFILE_NAMES,
  isLiveValidationProfileSuite, isSemanticLiveValidationSuite, readLiveValidationProfiles
} from './live-validation-profiles.mjs';

const root = import.meta.dirname + '/..';
const suite = readLiveValidationProfiles(root, LIVE_VALIDATION_SEMANTIC_PROFILE);

test('the local semantic plan binds three grounded requests followed by one spoiler-safe conversation', () => {
  assert.equal(suite.acceptanceProfile, 'gaming-semantic-v2');
  assert.equal(suite.sourceReachability, 'unverified');
  assert.equal(isSemanticLiveValidationSuite(suite), true);
  assert.equal(isLiveValidationProfileSuite(suite), true);
  assert.deepEqual(suite.profiles.map(entry => entry.id), LIVE_VALIDATION_SEMANTIC_CASES);
  const queries = suite.profiles.map(entry => entry.input.query);
  assert.deepEqual(queries.map(query => query.question), [
    'How do I complete the opening mission “The Cousins Bellic” in Grand Theft Auto IV? Use live grounded research and cite the sources for the steps. Keep the walkthrough limited to this mission.',
    'How do I complete the quest “Taking Care of Business” in Skyrim? Use live grounded research and cite the steps. Include any restrictions the source gives for completing the job.',
    'How do Sites of Grace work in Elden Ring? Use live grounded research and cite your sources.',
    'I just got off the boat in GTA IV. What now?'
  ]);
  assert.equal(new Set(queries.map(query => query.idempotencyKey)).size, 4);
  const guard = createLiveValidationSourceGuard();
  for (const [index, entry] of suite.profiles.entries()) {
    const { query, candidateUrls } = entry.input;
    assert.equal(entry.moduleId, 'gaming');
    assert.equal(query.contractVersion, 'gaming-hybrid-v2');
    assert.equal(query.storagePolicy, 'transient_only');
    assert.equal(query.spoilerTolerance, 'none');
    assert.equal(query.semanticAssistance.version, 'gaming-semantic-v2');
    assert.ok(query.semanticAssistance.interpretation);
    assert.equal(query.semanticAssistance.requiredSourceUrl, undefined);
    assert.equal(entry.expected.outcome, 'accepted');
    assert.equal(entry.expected.semanticGap, 'NONE');
    if (index === 3) {
      assert.equal(entry.caseId, 'useful_conversational_guide');
      assert.equal(query.progressPoint, 'Just got off the boat.');
      assert.equal(query.semanticAssistance.evidenceNeed, undefined);
      assert.deepEqual(candidateUrls, []);
    } else {
      assert.equal(entry.caseId, 'useful_grounded_guide');
      assert.deepEqual(entry.expected.requiredModelStages, ['intake', 'reasoning', 'final']);
      assert.equal(query.semanticAssistance.evidenceNeed, 'required');
      assert.ok(query.question.includes(query.semanticAssistance.topic));
      assert.ok(query.semanticAssistance.evidenceRequirements.length > 0);
      assert.deepEqual(candidateUrls, [
        ['https://www.grandtheftwiki.com/The_Cousins_Bellic/Walkthrough', 'https://gtadb.io/gta-4/missions/the-cousins-bellic'],
        ['https://skyrimmap.com/skyrim-thieves-guild'],
        ['https://techyorker.com/elden-ring-beginners-guide-what-to-know-before-you-start/']
      ][index]);
      assert.deepEqual(candidateUrls.map(guard), candidateUrls);
    }
  }
});

test('only the reviewed canonical semantic inputs, source order and expectations are admitted', () => {
  assert.equal(isSemanticLiveValidationSuite(Object.fromEntries(Object.entries(suite).reverse())), true);
  for (const change of [
    entries => entries.reverse(),
    entries => entries.pop(),
    entries => entries.push(entries[0]),
    entries => { entries[0].input.query.question += ' Keep it short.'; },
    entries => { entries[0].input.query.semanticAssistance.topic = 'Another Fare'; },
    entries => entries[0].input.candidateUrls.reverse(),
    entries => { entries[1].input.candidateUrls[0] = 'https://unreviewed.example/guide'; },
    entries => { entries[1].input.query.semanticAssistance.evidenceRequirements = ['Objective']; },
    entries => { entries[2].input.query.storagePolicy = 'ask_before_store'; },
    entries => { entries[2].expected.requiredModelStages = ['final']; },
    entries => { entries[3].input.query.semanticAssistance.version = 'gaming-semantic-v1'; },
    entries => { entries[3].input.query.spoilerTolerance = 'full'; },
    entries => { entries[3].input.candidateUrls = entries[0].input.candidateUrls; }
  ]) {
    const candidate = structuredClone(suite);
    change(candidate.profiles);
    assert.equal(isSemanticLiveValidationSuite(candidate), false);
    assert.equal(isLiveValidationProfileSuite(candidate), false);
  }
});

test('the semantic suite cannot be selected by Railway or substituted by a stock Gaming profile', () => {
  assert.equal(LIVE_VALIDATION_PROFILE_NAMES.includes(LIVE_VALIDATION_SEMANTIC_PROFILE), false);
  assert.equal(LIVE_VALIDATION_ALL_PROFILE_NAMES.includes(LIVE_VALIDATION_SEMANTIC_PROFILE), false);
  for (const name of LIVE_VALIDATION_PROFILE_NAMES) {
    assert.equal(isSemanticLiveValidationSuite(readLiveValidationProfiles(root, name)), false);
  }
  assert.throws(() => readLiveValidationProfiles(root, './gaming-semantic-v2'), { code: 'LIVE_VALIDATION_PROFILE_INVALID' });
});
