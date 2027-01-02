// Only the separate hosted validation controller reads historical root indexes.
const shared = ['build.buildCommand', 'build.builder', 'build.cache', 'build.env', 'deploy.drainingSeconds', 'deploy.env'];
const deploy = ['deploy.healthcheckPath', 'deploy.healthcheckTimeout', 'deploy.restartPolicyMaxRetries',
  'deploy.restartPolicyType', 'deploy.startCommand'];
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const empty = value => record(value) && Object.keys(value).length === 0;

export function matchesRootIndex(mapping) {
  const fields = [...shared, ...deploy];
  return record(mapping) && Object.keys(mapping).length === fields.length
    && fields.every(key => mapping[key] === '$.' + key);
}

/** The caller must separately attest the effective service manifest and deployment identity. */
export function hasNoFileOverrides(meta) {
  if (!record(meta) || meta.configFile != null) return false;
  const { build, deploy: runtime } = meta.serviceManifest ?? {};
  if (!record(build) || !record(runtime) || build.env != null || build.cache != null || runtime.env != null) return false;
  return (meta.propertyFileMapping == null || empty(meta.propertyFileMapping))
    && (meta.fileServiceManifest == null || empty(meta.fileServiceManifest));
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
