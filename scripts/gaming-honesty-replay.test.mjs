import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { createGamingHonestyReplay } from './gaming-honesty-replay.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const first = 'The latest notes report reduced attack damage. [2]';
const second = 'I confirmed the build is live.';
const removed = 'The current release doubles health.';
const ids = ['CURRENT_EXTERNAL_MODEL_CLAIM'];
const index = 'https://publisher.example/updates';
const article = index + '/release';
const candidate = {
  pre: [first, second, removed].join('\n'), filtered: [first, second].join('\n'), enforced: first,
  ruleIds: ids, blockedOrRewrittenClaims: [second],
  capabilities: { canVerifyLiveData: false, canConfirmExternalState: false, canVerifyProvidedData: true, extra: 'omit-me' },
  provenance: { requestSha256: hash('question'), clearEvidenceAssessment: { decision: 'accept',
    subjectHash: hash('evidence'), contextFingerprint: hash('scope'), extra: 'omit-me' },
    current: true, effectivePatch: '2.1', effectiveBuild: '2.2', verifiedAsOf: '2026-01-02T00:00:00.000Z',
    platforms: ['PC'], selectedUrls: [index, article], requiredArticleUrl: article },
  validation: { rows: [{ articleCited: true, supportedCount: 1, claimCount: 0, extra: 'omit-me' }],
    patchConclusion: { covered: false, negativeCount: 0, hasFix: false }, claimGatePassed: false },
  trace: { provider: { sha256: hash('before') }, hybridAnswer: { sha256: hash(first) }, extra: 'omit-me' }
};

function fixture(t) {
  const directory = mkdtempSync(path.join(tmpdir(), 'arcanos-private-gaming-'));
  const leaf = path.join(directory, 'private-gaming-honesty');
  const file = path.join(leaf, 'honesty-diagnostics.json');
  t.after(() => {
    if (existsSync(file)) unlinkSync(file);
    if (existsSync(leaf)) rmdirSync(leaf);
    rmdirSync(directory);
  });
  return { file, options: { directory, maxBytes: 131_072, sensitiveValues: ['opaque-sentinel'] } };
}

test('private replay retains only the observed claim boundaries, even when the final gate fails', t => {
  const { options, file } = fixture(t);
  const replay = createGamingHonestyReplay(options);
  replay.observeUnit({ text: first, kept: true, ruleIds: [] });
  replay.observeUnit({ text: removed, kept: false, ruleIds: ids });
  const receipt = replay.retain(candidate);
  const bytes = readFileSync(file);
  assert.deepEqual(receipt, { status: 'RETAINED', sha256: hash(bytes) });
  assert.doesNotMatch(bytes.toString(), /omit-me|publisher\.example/u);
  const saved = JSON.parse(bytes);
  assert.deepEqual(saved.removed, [{ text: removed, ruleIds: ids }]);
  assert.deepEqual(saved.ruleIds, ids);
  assert.deepEqual(saved.blockedOrRewrittenClaims, [second]);
  for (const name of ['pre', 'filtered', 'enforced']) {
    assert.deepEqual(saved.stages[name], { text: candidate[name], sha256: hash(candidate[name]) });
  }
  assert.equal(saved.capabilities.canConfirmExternalState, false);
  assert.equal(saved.provenance.contextFingerprint, hash('scope'));
  assert.deepEqual(saved.provenance.selectedUrlHashes, [hash(index), hash(article)]);
  assert.equal(saved.provenance.requiredArticleUrlHash, hash(article));
  assert.equal(saved.validation.rows[0].claimCount, 0);
  assert.equal(saved.validation.patchConclusion.covered, false);
  assert.equal(saved.validation.claimGatePassed, false);
  assert.equal(saved.fingerprints.hybridAnswer, hash(first));
  if (process.platform !== 'win32') assert.equal(lstatSync(file).mode & 0o077, 0);
  assert.equal(createGamingHonestyReplay(options).retain(candidate).status, 'FAILED');
  assert.deepEqual(readFileSync(file), bytes);
});

test('sensitive text at any stage, an unsafe destination or an excessive byte count cannot be retained', t => {
  const { options, file } = fixture(t);
  const replay = createGamingHonestyReplay(options);
  replay.observeUnit({ kept: false, text: 'sessionId: example', ruleIds: ids });
  assert.equal(replay.retain(candidate).status, 'WITHHELD');
  for (const changes of [
    { pre: 'Bearer example' }, { filtered: 'opaque-sentinel' }, { enforced: 'https://example.org/?code=1234' },
    { blockedOrRewrittenClaims: ['postgres://example.invalid/db'] }, { provenance: { ...candidate.provenance, platforms: ['opaque-sentinel'] } }
  ]) assert.deepEqual(createGamingHonestyReplay(options).retain({ ...candidate, ...changes }), { status: 'WITHHELD' });
  assert.equal(createGamingHonestyReplay({ ...options, maxBytes: 20 }).retain(candidate).status, 'WITHHELD');
  assert.equal(createGamingHonestyReplay({ ...options, directory: process.cwd() }).retain(candidate).status, 'FAILED');
  assert.equal(existsSync(file), false);
});

test('isolated probe watches keep private events and pre-binding checks out of the public diagnosis', async t => {
  const { options, file } = fixture(t);
  const replay = createGamingHonestyReplay(options);
  const watches = new Map();
  await replay.watch((file, needle, expr) => watches.set(needle, expr));
  // Exercise the fixed observation expressions against synthetic frame locals.
  const emit = (needle, locals) => assert.equal(replay.observe(...runInNewContext(
    '(function(name,...args){return [name,args]})(' + watches.get(needle) + ')', locals)), true);
  const { provenance, validation, trace } = candidate;
  emit('const preparedKnowledge = ', { clearEvidenceAssessment: provenance.clearEvidenceAssessment,
    freshness: { ...provenance, usable: true }, usable: { sources: [{ url: index }, { url: article }] },
    requiredArticle: article, releaseIndex: { platforms: ['PC'],
      currentnessMetadata: { evidenceRefs: [{ url: article, contentHash: hash('source') }] } } });
  emit('if (verificationRule) {', { line: removed, verificationRule: undefined, impliesCurrentExternalState: true, reported: false });
  emit('const finalText = enforcedFinalOutput.text;', { finalOutput: { output: candidate.pre },
    honestyFilteredFinal: { text: candidate.filtered, ruleIds: ids }, capabilityFlags: candidate.capabilities, reviewGamingClaim() {},
    enforcedFinalOutput: { text: first, blockedOrRewrittenClaims: [second] } });
  assert.equal(replay.observe('claimStart', []), true);
  assert.equal(replay.observe('bound', []), false);
  assert.equal(replay.observe('claimStart', []), false);
  assert.equal(replay.finish({ requestSha256: provenance.requestSha256, validation, trace }).status, 'RETAINED');
  const saved = JSON.parse(readFileSync(file));
  assert.deepEqual(saved.removed, [{ text: removed, ruleIds: ids, publisherSupport: false }]);
  assert.deepEqual(saved.validation.patchConclusion, validation.patchConclusion);
  assert.equal(saved.provenance.publisherReviewActive, true);
  assert.deepEqual(saved.provenance.evidenceRefs, [{ urlHash: hash(article), contentHash: hash('source') }]);
  assert.equal(saved.provenance.current, true);
  assert.equal(saved.stages.pre.text, candidate.pre);
});
