import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateContainers, rootRoles } from './live-validation-hosted-containers.mjs';
import { HOSTED_PROFILES } from './live-validation-hosted-profiles.mjs';

const profile = HOSTED_PROFILES.get('core-daemon-foundation');
const ids = profile.fixture.units.map(unit => unit.id);

test('a role counts as unprivileged only if its processes could be read and none is root', () => {
  const list = (...lines) => ['USER     COMMAND', ...lines].join('\n'); const good = list('node     node scripts/start-live-validation-hosted.mjs', 'node     ps -o user,args');
  const of = change => rootRoles({ guard: good, ingress: good, candidate: good, ...change });
  assert.deepEqual(of({}), []);
  assert.deepEqual(of({ candidate: list('root     node scripts/start-live-validation-hosted.mjs', 'node     node dist/start-server.js') }), ['candidate']);
  assert.deepEqual(of({ guard: list('0        node x') }), ['guard']);
  for (const nothing of ['', list(), list('node     ps -o user,args'), undefined, null]) assert.deepEqual(of({ ingress: nothing }), ['ingress'], String(nothing));
  assert.deepEqual(rootRoles(undefined), ['guard', 'ingress', 'candidate']);
});

/** A complete run of this check. Its client adds exactly one denial of its own. */
function complete() {
  const jobs = ids.map(id => ({ jobSha256: 'job ' + id, module: 'ARCANOS:CORE', action: 'query', answerSha256: 'answer ' + id }));
  return { closeReason: 'CONTROLLER_CLOSED', runOpenAtEnd: false, boundaries: { beforeAdmission: 401, unknownCredential: 401, furtherSubmission: 429 }, candidate: { deniedEgress: 1, exited: null, database: { 'gpt-jobs': [['completed', '0', '7']] } },
    client: { units: ids.map(id => ({ id, state: 'answered', answerSha256: 'answer ' + id })) }, ingress: { jobs, submissions: jobs.map(({ jobSha256 }) => ({ jobSha256 })) },
    usage: { open: true, submissions: 7, usage: { uncertain: 0, requests: 19, committedMicroUsd: 125_000 }, requests: ids.map((unit, earlier) => ({ stage: 'authority', unit, earlier })) } };
}
const judge = (change = () => {}, { rehearsal = 'normal', databaseStopped = false } = {}) => { const summary = complete(); change(summary); const { status, checks, criteria } = evaluateContainers(databaseStopped)({ profile, rehearsal, summary });
  assert.deepEqual(Object.keys(criteria), [...profile.acceptance.criteria]); return [status, Object.keys(checks).filter(name => !checks[name])]; };

test('the container check notices what its own client can show', () => {
  assert.deepEqual(judge(), ['PASS', []]);
  const cases = { answered: s => { s.client.units[0].state = 'failed'; }, jobs: s => { s.candidate.database['gpt-jobs'] = [['completed', '0', '8']]; }, context: s => { s.usage.requests[3].earlier = 0; }, module: s => { s.ingress.jobs[2].module = 'ARCANOS:GAMING'; },
    sameAnswers: s => { s.client.units[2].answerSha256 = 'other'; }, limited: s => { s.boundaries.furtherSubmission = 200; }, egress: s => { s.candidate.deniedEgress = 0; }, entrance: s => { s.boundaries.unknownCredential = 200; } };
  for (const [name, change] of Object.entries(cases)) assert.deepEqual(judge(change), ['FAILED', [name]], name);
  const failing = Object.entries(profile.synthetic.failures).filter(([, failure]) => !failure.timeout).map(([call]) => call.split('/')[1]);
  const planned = s => { for (const unit of s.client.units) if (failing.includes(unit.id)) unit.state = 'failed'; s.usage.usage.uncertain = 2; };
  assert.deepEqual(judge(planned, { rehearsal: 'failures' }), ['PASS', []]); assert.deepEqual(judge(() => {}, { rehearsal: 'failures' }), ['FAILED', ['failed', 'uncertain']], 'nothing failed');
});

test('a lost database may leave missing evidence, but no invented one', () => {
  const lost = s => { s.candidate.database = { 'gpt-jobs': null }; s.client.units.slice(3).forEach(unit => { unit.state = 'failed'; }); }; const of = change => judge(s => { lost(s); change(s); }, { databaseStopped: true });
  assert.deepEqual(of(() => {}), ['PASS', []]);
  assert.deepEqual(of(s => { s.candidate.database['gpt-jobs'] = []; }), ['FAILED', ['evidenceMissing']]);
  assert.deepEqual(of(s => { for (const unit of s.client.units) unit.state = 'answered'; }), ['FAILED', ['notInvented']]);
  assert.deepEqual(of(s => { s.candidate.exited = 1; }), ['FAILED', ['stillRunning']]); assert.deepEqual(of(s => { s.runOpenAtEnd = true; }), ['FAILED', ['closed']]);
});
