import assert from 'node:assert/strict';
import test from 'node:test';
import { declaredServiceLimits, evaluateContainers, rootRoles, startWords } from './live-validation-hosted-containers.mjs';
import { HOSTED_PROFILES } from './live-validation-hosted-profiles.mjs';
import { HOSTED_SERVICE_BUILDS, HOSTED_SERVICE_NAMES } from './live-validation-hosted-target.mjs';

const profile = HOSTED_PROFILES.get('core-daemon-foundation');
const ids = profile.fixture.units.map(unit => unit.id);

test('a container gets the limits and the start command that the infrastructure file declares', () => {
  const limits = declaredServiceLimits();
  assert.deepEqual(limits['candidate-backend'], { cpu: 2, mebibytes: 2_048 });
  for (const name of Object.values(HOSTED_SERVICE_NAMES)) assert.ok(limits[name].cpu > 0 && limits[name].mebibytes > 0, name);
  // A service without limits is refused. It does not get those of the next one.
  const file = names => names.map(([name, deploy]) => `service('${name}', {\n${deploy ? '    deploy: deploy(1, 256),\n' : ''}  });`).join('\n');
  const all = Object.values(HOSTED_SERVICE_NAMES).map(name => [name, true]);
  assert.equal(declaredServiceLimits(file(all))['candidate-redis'].mebibytes, 256);
  for (let index = 0; index < all.length; index += 1) assert.throws(() => declaredServiceLimits(file(all.map(([name], at) => [name, at !== index]))), { code: 'LIVE_VALIDATION_HOSTED_INFRASTRUCTURE_UNSUPPORTED' }, all[index][0]);
  assert.deepEqual(startWords(HOSTED_SERVICE_BUILDS.postgres.startCommand), ['timeout', '-s', 'INT', '3600', 'docker-entrypoint.sh', 'postgres']);
  const [shell, flag, script, ...rest] = startWords(HOSTED_SERVICE_BUILDS.redis.startCommand);
  assert.deepEqual([shell, flag, rest], ['/bin/sh', '-c', []]); assert.match(script, /^exec timeout -s TERM 3600 docker-entrypoint\.sh redis-server .*--requirepass \$REDIS_PASSWORD$/u);
});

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

test('a declared worker has to be ready until the end, and it has to have done every job', () => {
  const withWorker = { ...profile, infrastructure: { ...profile.infrastructure, workers: 1 } }; const alive = { ready: true, exited: null }; const own = [['f', 'async-queue-slot-1', '5'], ['f', 'async-queue-slot-2', '2']];
  const of = (worker, rows) => { const summary = complete(); Object.assign(summary.candidate, { worker }); if (rows) summary.candidate.database['job-workers'] = rows; const { status, checks } = evaluateContainers(false)({ profile: withWorker, rehearsal: 'normal', summary }); return [status, checks.worker]; };
  assert.deepEqual(of(alive, own), ['PASS', true]);
  for (const worker of [undefined, { ready: false, exited: null }, { ready: false, exited: 1 }]) assert.deepEqual(of(worker, own), ['FAILED', false], JSON.stringify(worker));
  // Seen in a real run: the worker was ready, and the web process had answered every question.
  for (const rows of [[['t', 'api:priority-gpt-direct', '7']], [own[0], ['t', 'api:priority-gpt-direct', '1']], [], undefined]) assert.deepEqual(of(alive, rows), ['FAILED', false], JSON.stringify(rows));
  assert.equal(Object.hasOwn(evaluateContainers(false)({ profile, rehearsal: 'normal', summary: complete() }).checks, 'worker'), false);
});

test('a lost database may leave missing evidence, but no invented one', () => {
  const lost = s => { s.candidate.database = { 'gpt-jobs': null }; s.client.units.slice(3).forEach(unit => { unit.state = 'failed'; }); }; const of = change => judge(s => { lost(s); change(s); }, { databaseStopped: true });
  assert.deepEqual(of(() => {}), ['PASS', []]);
  assert.deepEqual(of(s => { s.candidate.database['gpt-jobs'] = []; }), ['FAILED', ['evidenceMissing']]);
  assert.deepEqual(of(s => { for (const unit of s.client.units) unit.state = 'answered'; }), ['FAILED', ['notInvented']]);
  assert.deepEqual(of(s => { s.candidate.exited = 1; }), ['FAILED', ['stillRunning']]); assert.deepEqual(of(s => { s.runOpenAtEnd = true; }), ['FAILED', ['closed']]);
});
