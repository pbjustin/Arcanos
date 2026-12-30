// Railway can index a transitional commit even when it applies no file settings.
// These are the complete observed mappings, never a source of deployment defaults.
const shared = ['build.buildCommand', 'build.builder', 'build.cache', 'build.env', 'deploy.drainingSeconds', 'deploy.env'];
const deploy = ['deploy.healthcheckPath', 'deploy.healthcheckTimeout', 'deploy.restartPolicyMaxRetries',
  'deploy.restartPolicyType', 'deploy.startCommand'];
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const empty = value => record(value) && Object.keys(value).length === 0;

export function matchesRootIndex(mapping, preview = false) {
  const fields = preview ? [...deploy, 'deploy.preDeployCommand', 'deploy.cronSchedule'] : deploy;
  const prefix = preview ? '$.environments.pr.' : '$.';
  return record(mapping) && Object.keys(mapping).length === shared.length + fields.length
    && shared.every(key => mapping[key] === '$.' + key)
    && fields.every(key => mapping[key] === prefix + key);
}

/** The caller must separately attest the effective service manifest and deployment identity. */
export function hasNoFileOverrides(meta, preview = false) {
  if (!record(meta) || meta.configFile != null) return false;
  const { build, deploy: runtime } = meta.serviceManifest ?? {};
  if (!record(build) || !record(runtime) || build.env != null || build.cache != null || runtime.env != null) return false;
  if (meta.propertyFileMapping == null || empty(meta.propertyFileMapping)) {
    return meta.fileServiceManifest == null || empty(meta.fileServiceManifest);
  }
  return meta.rootDirectory === null && empty(meta.fileServiceManifest)
    && matchesRootIndex(meta.propertyFileMapping, preview);
}

/** Normal app roles only. Each caller also checks its own source, target and pre-deploy policy. */
export function matchesApplicationManifest(meta, settings) {
  if (!hasNoFileOverrides(meta) || meta.rootDirectory !== null) return false;
  const { build, deploy: runtime } = meta.serviceManifest;
  return build.buildEnvironment === 'V3'
    && Object.entries(settings.build).every(([key, expected]) => build[key] === expected)
    && Object.entries(settings.deploy).every(([key, expected]) => runtime[key] === expected)
    && runtime.cronSchedule === null && runtime.numReplicas === 1
    && record(runtime.multiRegionConfig) && Object.keys(runtime.multiRegionConfig).length === 1
    && runtime.multiRegionConfig['us-east4-eqdc4a']?.numReplicas === 1;
}
