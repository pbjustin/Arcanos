/**
 * Controller side of the profile registry: which request selects a hosted profile, and which reviewed client and
 * evaluator belong to it (profile layer).
 *
 * This code runs on the operator's computer only. A new domain adds its evaluator here, and a driver if it needs a
 * new kind of client. The shared infrastructure does not change.
 */
import { requireHosted } from './live-validation-hosted-contract.mjs';
import { CORE_DAEMON_EVALUATOR, evaluateCoreDaemonFoundation } from './live-validation-hosted-core-daemon.mjs';
import { createNativeWindowsDaemonDriver, removeConsoleSettings } from './live-validation-hosted-daemon-driver.mjs';
import { HOSTED_PROFILES } from './live-validation-hosted-profiles.mjs';

/** Each client with the capability that a profile has to declare for it. */
const DRIVERS = Object.freeze({ 'native-windows-daemon': { create: createNativeWindowsDaemonDriver, cleanup: removeConsoleSettings, nativeWindowsClient: true } });
const EVALUATORS = Object.freeze({ [CORE_DAEMON_EVALUATOR]: evaluateCoreDaemonFoundation });

/**
 * The one registered profile that these arguments name, or nothing. The caller blocks a Railway request that
 * selects nothing. It never tries another way to run it.
 */
export function selectHostedProfile(argv, registry = HOSTED_PROFILES) {
  const list = flag => { const at = argv.indexOf(flag); return at < 0 ? undefined : String(argv[at + 1]).split(','); };
  if (list('--target')?.join() !== 'railway') return undefined;
  const names = list('--profile'); const domains = list('--domain');
  const selected = names ? names.map(name => registry.has(name) ? registry.get(name) : undefined)
    : domains ? [...new Set(domains.flatMap(domain => registry.forDomain(domain)))]
      : registry.forPullRequest(Number(list('--pr')?.join()));
  const [profile] = selected;
  return selected.length === 1 && profile && (domains ?? []).every(domain => profile.covers.includes(domain)) ? profile : undefined;
}
function driverOf(profile) {
  const driver = Object.hasOwn(DRIVERS, profile.driver) ? DRIVERS[profile.driver] : undefined;
  requireHosted(driver?.nativeWindowsClient === profile.infrastructure.nativeWindowsClient, 'LIVE_VALIDATION_HOSTED_DRIVER_UNSUPPORTED', profile.driver);
  return driver;
}
export const createHostedDriver = (profile, options) => driverOf(profile).create(options);
/** For a controller that disappeared: remove what its client left in this directory. Returns whether nothing is left. */
export const cleanHostedClient = (profile, directory) => driverOf(profile).cleanup(directory);
export function hostedEvaluator(profile) {
  const { evaluator } = profile.acceptance;
  requireHosted(Object.hasOwn(EVALUATORS, evaluator), 'LIVE_VALIDATION_HOSTED_EVALUATOR_UNSUPPORTED', evaluator);
  return EVALUATORS[evaluator];
}
