import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { createRailwayContext } from 'railway/iac';

import define, { partial } from '../.railway/railway.ts';
import settings from '../.railway/settings.json' with { type: 'json' };
import { validateConfig } from './validate-railway-compatibility.js';
import { verifyAdoptionPlan } from './verify-railway-iac-plan.mjs';

const production = {
  projectId: '7faf44e5-519c-4e73-8d7a-da9f389e6187', projectName: 'Arcanos',
  environmentId: 'fb583147-6c39-4343-9267-500f357d25ab', environmentName: 'production',
};
const base = { ...production, environmentId: '8d5594c5-075e-4ad5-8fad-9e6e0866032d', environmentName: 'pr-preview-base-20260812' };
const graph = target => define(createRailwayContext({ command: 'plan', ...target }));
const hash = text => createHash('sha256').update(text).digest('hex');
const guard = 'node approved-release-check.mjs';
const inputs = ['ARCANOS_IAC_WEB_PREDEPLOY', 'ARCANOS_IAC_WEB_PREDEPLOY_SHA256'];
function withGuard(t) {
  const before = inputs.map(key => process.env[key]);
  t.after(() => inputs.forEach((key, i) => {
    if (before[i] === undefined) delete process.env[key];
    else process.env[key] = before[i];
  }));
  process.env[inputs[0]] = guard;
  process.env[inputs[1]] = hash(guard);
}

test('production owns only the web and worker pair and preserves the existing web attachment and release gate', t => {
  withGuard(t);
  assert.equal(partial, 'arcanos-app');
  assert.deepEqual(validateConfig(settings), []);
  const result = graph(production);
  assert.equal(result.id, production.projectId);
  assert.deepEqual(result.variables, { managed: false });
  const { resources } = result;
  assert.deepEqual(resources.map(r => r.address), ['volume.enthusiastic-volume', 'service.ARCANOS Worker', 'service.ARCANOS V2']);
  const [data, worker, web] = resources;
  assert.deepEqual(data.config, { region: 'us-east4-eqdc4a', sizeMB: 5000 });
  assert.deepEqual(web.volumeAttachments, { [data.name]: { volume: data.address, mountPath: '/data', volumeConfig: data.config } });
  assert.equal(worker.volumeAttachments, undefined);
  for (const service of [worker, web]) {
    assert.equal(service.groupId, 'arcanos');
    assert.deepEqual(service.build, { ...settings.build, buildEnvironment: 'V3' });
    assert.deepEqual(service.deploy, { ...settings.deploy, ...(service === web
      ? { preDeployCommand: [guard], preDeployTimeoutSeconds: 90 } : { preDeployCommand: [] }) });
    for (const key of ['source', 'variables', 'networking', 'configFile', 'tracing', 'cdn']) assert.equal(service[key], undefined);
  }
});

test('missing or unapproved production pre-deploy checks fail closed', t => {
  withGuard(t);
  process.env[inputs[0]] += ' --bypass';
  assert.throws(() => graph(production), /pre-deploy check/u);
  delete process.env[inputs[0]];
  assert.throws(() => graph(production), /pre-deploy check/u);
});

test('the isolated base has only two sealed roles, no credentials, release gate, mounts, retries or cron', t => {
  withGuard(t);
  const result = graph(base);
  assert.deepEqual(result.variables, { managed: false });
  assert.deepEqual(result.resources.map(r => r.name), ['ARCANOS Worker', 'ARCANOS V2']);
  for (const service of result.resources) {
    assert.deepEqual(service.build, { ...settings.build, buildEnvironment: 'V3' });
    // The SDK omits nulls. The controller additionally checks the effective absence of each override.
    assert.deepEqual(service.deploy, {
      startCommand: 'node scripts/start-railway-service-with-integrity.mjs --pr-preview-app-safe-v1',
      healthcheckPath: '/readyz', healthcheckTimeout: 300, drainingSeconds: 60, restartPolicyType: 'NEVER',
    });
    for (const key of ['variables', 'networking', 'volumeAttachments', 'source', 'configFile']) assert.equal(service[key], undefined);
  }
});

test('names and IDs must agree and no other environment can become an application target', t => {
  withGuard(t);
  for (const target of [production, base]) {
    for (const key of Object.keys(target)) {
      for (const value of [undefined, 'other']) assert.throws(() => graph({ ...target, [key]: value }), /Unrecognized/u);
    }
    for (const environmentName of ['pr-676861-1', 'core-preview', 'isolated-validation', 'live-validation']) {
      assert.throws(() => graph({ ...target, environmentName }), /Unrecognized/u);
    }
  }
  assert.throws(() => graph({ ...production, environmentId: base.environmentId }), /Unrecognized/u);
});

test('the adoption check refuses other owners, environments, revisions and every resource or variable mutation', t => {
  withGuard(t);
  for (const target of [production, base]) {
    const tree = 'a'.repeat(40);
    const plan = {
      kind: 'railway.config.plan', version: 1, cliVersion: '5.91.2', sourceTree: tree,
      environmentId: target.environmentId, configEtag: hash('snapshot'), changeSetHash: 'sha256:' + hash('plan'),
      destructive: false, claim: true,
      changeSet: { version: 1, partial, declared: graph(target).resources.map(r => r.address), changes: [], diagnostics: [] },
    };
    const verify = candidate => verifyAdoptionPlan(candidate, target.environmentName, tree);
    verify(plan);
    const { claim, ...noClaim } = plan;
    assert.throws(() => verify(noClaim), /REJECTED/u);
    for (const delta of [
      { claim: !claim }, { claim: 'true' }, { configEtag: 'unknown' }, { changeSetHash: 'unknown' },
      { destructive: true }, { sourceTree: 'b'.repeat(40) }, { environmentId: 'another' },
    ]) {
      assert.throws(() => verify({ ...plan, ...delta }), /REJECTED/u);
    }
    const { declared } = plan.changeSet;
    for (const delta of [
      { partial: '*' }, { declared: declared.slice(1) }, { declared: [...declared, 'database.Postgres'] }, { diagnostics: ['conflict'] },
      ...['service.delete', 'volume.delete', 'volume.unmount', 'variable.delete', 'resource.update', 'domain.create', 'networking.update']
        .map(kind => ({ changes: [{ kind, severity: 'safe' }] })),
    ]) assert.throws(() => verify({ ...plan, changeSet: { ...plan.changeSet, ...delta } }), /REJECTED/u);
  }
});

test('no second root override and no changes to the transitional file while old deployments read it', () => {
  assert.equal(existsSync('railway.toml'), false);
  assert.equal(hash(readFileSync('railway.json', 'utf8').replaceAll('\r\n', '\n')),
    'ec08878272a29dd999f1d8d8473a244f4aff689b237d04ac9321f2f7c72b5364');
});
