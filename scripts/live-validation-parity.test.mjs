import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { HOSTED_PROFILES } from './live-validation-hosted-profiles.mjs';
import { compareWithProduction, hostedProfileSettings, localRunSettings, PARITY_SCOPE, readProductionExpectations, startupCheckSettings } from './live-validation-parity.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = name => readFileSync(path.join(ROOT, name), 'utf8');
const expectations = readProductionExpectations(read);
const profile = HOSTED_PROFILES.get('core-daemon-foundation');
const statusOf = report => Object.fromEntries(report.rows.map(row => [row.setting, row.status]));
const placeholders = Object.entries(expectations.variables).filter(([, value]) => value.startsWith('$')).map(([name]) => name);

test('missing candidate settings cannot supply production or startup evidence', () => {
  const older = name => {
    if (name === '.railway/settings.json') throw new Error('Missing candidate settings');
    return read(name);
  };
  for (const load of [readProductionExpectations, startupCheckSettings]) {
    assert.throws(() => load(older), /Missing candidate settings/u);
  }
});

test('a hosted profile is compared with every tracked setting, and each difference has a reason', () => {
  const report = compareWithProduction(expectations, hostedProfileSettings(profile, read)); const status = statusOf(report);
  for (const setting of [...Object.keys(expectations.build), ...Object.keys(expectations.deploy), ...Object.keys(expectations.variables)]) assert.ok(status[setting], setting);
  assert.deepEqual(['build.builder', 'build.command', 'build.node', 'deploy.healthcheckPath'].map(name => status[name]), ['SAME', 'SAME', 'SAME', 'SAME']);
  for (const name of ['build.dockerfilePath', 'deploy.startCommand', 'deploy.restartPolicyType', 'deploy.drainingSeconds', 'deploy.processes', 'NODE_ENV', 'RAILWAY_ENVIRONMENT']) assert.equal(status[name], 'DIFFERENT', name);
  assert.ok(report.rows.every(row => row.reason.length > 20));
  // It never sounds like a comparison with production itself.
  assert.deepEqual([report.scope, report.productionRead, report.same + report.different + report.notVerified], [PARITY_SCOPE, false, report.rows.length]);
});

test('a value that only Railway knows is never verified, not even by the same text', () => {
  assert.ok(placeholders.includes('DATABASE_URL') && placeholders.includes('AI_MODEL') && placeholders.length > 10);
  const equal = { ...hostedProfileSettings(profile, read), variables: Object.fromEntries(placeholders.map(name => [name, expectations.variables[name]])) };
  for (const effective of [hostedProfileSettings(profile, read), equal]) { const status = statusOf(compareWithProduction(expectations, effective)); for (const name of placeholders) assert.equal(status[name], 'NOT_VERIFIED', name); }
});

test('a setting of the worker counts only if a worker runs', () => {
  const effective = hostedProfileSettings(profile, read); const variables = { ...effective.variables, JOB_WORKER_CONCURRENCY: '2', JOB_WORKER_MAX_RETRIES: '0' };
  const names = ['JOB_WORKER_CONCURRENCY', 'JOB_WORKER_MAX_RETRIES', 'QUEUE_FAILED_JOB_CLEANUP_ENABLED'];
  const of = processes => { const status = statusOf(compareWithProduction(expectations, { ...effective, variables, processes })); return names.map(name => status[name]); };
  assert.deepEqual(of(['web']), ['NOT_VERIFIED', 'NOT_VERIFIED', 'NOT_VERIFIED']);
  assert.deepEqual(of(['web', 'worker']), ['SAME', 'DIFFERENT', 'DIFFERENT']);
  const both = hostedProfileSettings({ ...profile, infrastructure: { ...profile.infrastructure, redis: { major: 7 }, workers: 1 } }, read);
  assert.deepEqual([both.processes, both.generated.includes('REDIS_URL'), effective.generated.includes('REDIS_URL')], [['web', 'worker'], true, false]);
});

test('what only the validation sets is listed, because nobody knows what production uses', () => {
  const row = compareWithProduction(expectations, hostedProfileSettings(profile, read)).rows.find(item => item.setting === 'GPT_JOB_MAX_RETRIES');
  assert.deepEqual([row.expected, row.effective, row.status], [null, '0', 'NOT_VERIFIED']);
});

test('the check of the production start is described as it is written', () => {
  const effective = startupCheckSettings(read); const source = read('scripts/live-validation-startup.mjs');
  assert.ok(source.includes(`const START_COMMAND = '${effective.deploy['deploy.startCommand'].replace('node ', '')}';`));
  assert.ok(source.includes("PUBLIC_PROVIDER_RATE_LIMIT_NAMESPACE: 'validation-startup'") && source.includes("ask(web.port, '/readyz')"));
  // Everything that the check makes up is named here, and nothing else is.
  const block = /common = \{[\s\S]*?\};/u.exec(source)[0] + /env: \{ \.\.\.common,[^}]*\}/u.exec(source)[0];
  const made = [...block.matchAll(/\b([A-Z][A-Z0-9_]{3,})(?=: )/gu)].map(match => match[1]).filter(name => !['HOME', 'USERPROFILE', 'TEMP', 'TMPDIR', 'PATH', 'HOST', 'PUBLIC_PROVIDER_RATE_LIMIT_NAMESPACE'].includes(name));
  assert.deepEqual([...new Set(made)].sort(), [...effective.generated].sort());
  const status = statusOf(compareWithProduction(expectations, effective));
  assert.deepEqual(['deploy.startCommand', 'deploy.healthcheckPath', 'NODE_ENV', 'RAILWAY_ENVIRONMENT', 'JOB_WORKER_CONCURRENCY'].map(name => status[name]), ['SAME', 'SAME', 'SAME', 'SAME', 'SAME']);
  assert.deepEqual(['REDIS_URL', 'AI_MODEL', 'deploy.drainingSeconds'].map(name => status[name]), ['NOT_VERIFIED', 'NOT_VERIFIED', 'NOT_VERIFIED']);
});

test('a suite runs no backend, so only its build can be compared', () => {
  const suite = { ...profile, suite: 'docs' }; const report = compareWithProduction(expectations, hostedProfileSettings(suite, read));
  assert.ok(report.rows.filter(row => row.status !== 'NOT_VERIFIED').every(row => row.setting.startsWith('build.')));
  assert.equal(report.rows.length, Object.values(expectations).flatMap(Object.keys).length);
});

test('a run on this computer reports only what it observed, and no address or credential', () => {
  const report = compareWithProduction(expectations, localRunSettings({ node: '24.18.1', startCommand: expectations.deploy['deploy.startCommand'], readinessPath: '/readyz', processes: ['web', 'worker'],
    variables: { ...Object.fromEntries(Object.entries(expectations.variables).filter(([, value]) => !value.startsWith('$'))), DATABASE_URL: 'postgresql://user:mock-value@127.0.0.1:5432/x', REDIS_URL: 'redis://127.0.0.1:6379', ARCANOS_GPT_ACCESS_TOKEN: 'mock-access', SOME_SWITCH: 'a1b2c3d4'.repeat(5), PUBLIC_PROVIDER_RATE_LIMIT_NAMESPACE: 'validation-startup' } }));
  const status = statusOf(report); const text = JSON.stringify(report);
  assert.deepEqual(['deploy.startCommand', 'deploy.healthcheckPath', 'NODE_ENV', 'JOB_WORKER_MAX_RETRIES'].map(name => status[name]), ['SAME', 'SAME', 'SAME', 'SAME']);
  assert.deepEqual(['build.command', 'build.env.NODE_ENV', 'deploy.drainingSeconds'].map(name => status[name]), ['NOT_VERIFIED', 'NOT_VERIFIED', 'NOT_VERIFIED'], 'left out by the caller');
  assert.equal(status['deploy.processes'], 'DIFFERENT', 'two processes are not two services');
  for (const hidden of ['mock-value', '127.0.0.1', 'mock-access', 'a1b2c3d4']) assert.ok(!text.includes(hidden), hidden);
  assert.equal(report.rows.find(row => row.setting === 'PUBLIC_PROVIDER_RATE_LIMIT_NAMESPACE').effective, 'validation-startup');
});
