/**
 * Offline check for the initial ownership handoff. A plan marked "safe" can still
 * deploy both services or clear the web pre-deploy gate. Only adopt at zero drift.
 * Railway separately verifies the pinned change-set hash and live ETag on apply.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';

const targets = new Map([
  ['production', 'fb583147-6c39-4343-9267-500f357d25ab'],
  ['pr-preview-base-20260812', '8d5594c5-075e-4ad5-8fad-9e6e0866032d'],
]);

export function verifyAdoptionPlan(plan, environment, tree) {
  const set = plan?.changeSet;
  const declared = ['service.ARCANOS Worker', 'service.ARCANOS V2'];
  if (environment === 'production') declared.push('volume.enthusiastic-volume');
  if (!targets.has(environment) || plan?.environmentId !== targets.get(environment)
      || plan.kind !== 'railway.config.plan' || plan.version !== 1 || plan.cliVersion !== '5.91.2'
      || !/^[0-9a-f]{40}$/u.test(tree) || plan.sourceTree !== tree
      || !/^[0-9a-f]{64}$/u.test(plan.configEtag) || !/^sha256:[0-9a-f]{64}$/u.test(plan.changeSetHash)
      || plan.claim !== true || plan.destructive !== false
      || set?.version !== 1 || set.partial !== 'arcanos-app'
      || !Array.isArray(set.declared) || !isDeepStrictEqual([...set.declared].sort(), declared.sort())
      || !isDeepStrictEqual(set.changes, []) || !isDeepStrictEqual(set.diagnostics, [])) {
    throw new Error('RAILWAY_ADOPTION_PLAN_REJECTED');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [, , environment, file] = process.argv;
    const git = args => execFileSync('git', args, { encoding: 'utf8' }).trim();
    if (git(['status', '--porcelain', '--untracked-files=all'])) throw new Error('DIRTY');
    verifyAdoptionPlan(JSON.parse(readFileSync(file, 'utf8')), environment, git(['rev-parse', 'HEAD:.railway']));
    console.log('Verified the scoped, zero-change adoption plan. No changes applied.');
  } catch {
    console.error('Railway adoption requires a clean checkout and a matching zero-change plan.');
    process.exitCode = 1;
  }
}
