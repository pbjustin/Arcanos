import { createHash } from 'node:crypto';
import { defineRailway, project, service, volume, type BuildConfig, type DeployConfig } from 'railway/iac';
import settings from './settings.json' with { type: 'json' };

// This partial owns only the application pair and the existing attachment required by web.
// A whole-project definition would also reconcile databases, other volumes and networking.
export const partial = 'arcanos-app';
const projectId = '7faf44e5-519c-4e73-8d7a-da9f389e6187';

// Omission clears this release-specific check. Supply the existing command in memory
// and verify it against the separately reviewed release digest, never a PR input.
function webPreDeploy() {
  const command = process.env.ARCANOS_IAC_WEB_PREDEPLOY;
  if (!command?.trim() || createHash('sha256').update(command).digest('hex') !== process.env.ARCANOS_IAC_WEB_PREDEPLOY_SHA256) {
    throw new Error('Missing or mismatched approved web pre-deploy check');
  }
  return { preDeployCommand: [command], preDeployTimeoutSeconds: 90 };
}

// The verification controller reads the same settings as data, without executing candidate code.
// Validation defaults are never service variables. Railway owns all roles and credentials.
export function applicationSettings(preview: boolean): { build: BuildConfig; deploy: DeployConfig } {
  const { build, deploy, preview: sealed } = settings;
  if (build.builder !== 'DOCKERFILE' || deploy.restartPolicyType !== 'ON_FAILURE'
      || sealed.restartPolicyType !== 'NEVER') throw new Error('Unexpected Railway policy');
  return {
    build: { ...build, builder: build.builder, buildEnvironment: 'V3' },
    deploy: preview
      ? { ...deploy, ...sealed, restartPolicyType: sealed.restartPolicyType }
      : { ...deploy, restartPolicyType: deploy.restartPolicyType },
  };
}

export default defineRailway(ctx => {
  const production = ctx.environmentId === 'fb583147-6c39-4343-9267-500f357d25ab'
    && ctx.environmentName === 'production';
  const preview = ctx.environmentId === '8d5594c5-075e-4ad5-8fad-9e6e0866032d'
    && ctx.environmentName === 'pr-preview-base-20260812';
  if (ctx.projectId !== projectId || ctx.projectName !== 'Arcanos' || !(production || preview)) {
    throw new Error('Unrecognized ARCANOS project or environment');
  }

  const app = { ...applicationSettings(preview), groupId: 'arcanos' };
  // Omitting this mount would detach it. Never create or resize it during adoption.
  const data = production ? volume('enthusiastic-volume', { region: 'us-east4-eqdc4a', sizeMB: 5000 }) : undefined;
  const worker = service('ARCANOS Worker', { ...app, ...(production && { preDeploy: [] }) });
  const web = service('ARCANOS V2', {
    ...app,
    ...(production && { deploy: { ...app.deploy, ...webPreDeploy() } }),
    ...(data && { volumeMounts: { '/data': data } }),
  });
  return project('Arcanos', {
    id: projectId,
    variables: { managed: false },
    resources: data ? [data, worker, web] : [worker, web],
  });
});
