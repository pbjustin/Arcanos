/**
 * Controller side of the profile registry: which request selects a hosted profile, and which reviewed client and
 * evaluator belong to it (profile layer).
 *
 * This code runs on the trusted controller only. A new domain adds its evaluator here, and a driver if it needs a
 * new kind of client. The shared infrastructure does not change.
 */
import { allowsRemoteClient, hostedRehearsalKindsOf, hostedRehearsalsOf, requireHosted } from './live-validation-hosted-contract.mjs';
import { CORE_DAEMON_EVALUATOR, evaluateCoreDaemonFoundation } from './live-validation-hosted-core-daemon.mjs';
import { createNativeWindowsDaemonDriver, removeConsoleSettings } from './live-validation-hosted-daemon-driver.mjs';
import { DAEMON_FERN_EVALUATOR, evaluateDaemonFern } from './live-validation-hosted-daemon-fern.mjs';
import { HOSTED_PROFILES } from './live-validation-hosted-profiles.mjs';
import { PYTHON_CLIENT_FILES } from './live-validation-hosted-python-driver.mjs';
import { evaluateHostedSuite, HOSTED_SUITE_CLIENT, HOSTED_SUITE_EVALUATOR, projectSuiteReceipt } from './live-validation-hosted-suite.mjs';
import { sha256 } from './live-validation-hosted-wire.mjs';
import { SUITES } from './live-validation-suites.mjs';

/** Each client with the capability that a profile has to declare for it. */
const DRIVERS = Object.freeze({ 'native-windows-daemon': { create: createNativeWindowsDaemonDriver, cleanup: removeConsoleSettings, nativeWindowsClient: true } });
const EVALUATORS = Object.freeze({ [CORE_DAEMON_EVALUATOR]: evaluateCoreDaemonFoundation, [DAEMON_FERN_EVALUATOR]: evaluateDaemonFern, [HOSTED_SUITE_EVALUATOR]: evaluateHostedSuite });
/** The backend is always on Railway. The client is there as well, or on this computer. */
const HOSTED_TARGETS = ['railway', 'hybrid'];

/** Why a hosted request is refused, in plain words, for the command that prints them. A test keeps this list complete. */
export const HOSTED_EXPLANATIONS = Object.freeze({
  LIVE_VALIDATION_HOSTED_ONE_SUITE_PER_RUN: 'One run on Railway checks one suite. Start one command for each, because each has its own plan and receipt.',
  LIVE_VALIDATION_HOSTED_SUITE_LOCAL_ONLY: 'This suite needs something that the candidate container does not have. Run it with --target local.',
  LIVE_VALIDATION_HOSTED_SUITE_HYBRID_UNSUPPORTED: 'A suite has no client that could run on this computer. Use --target railway, or --target local to run the suite here.',
  LIVE_VALIDATION_HOSTED_SUITE_UNPAID: 'A suite asks no provider, so it takes no spending limit and no rehearsal receipts. Authorize its free plan with --authorize-plan alone.',
  LIVE_VALIDATION_HOSTED_NATIVE_CLIENT_UNAVAILABLE: 'This profile has no client for this computer. Its client runs next to the candidate: use --target railway with --source, or with --pr and --remote-python.',
  LIVE_VALIDATION_HOSTED_REMOTE_CLIENT_UNAVAILABLE: 'This profile has no client that can run on Railway. Use --target hybrid, which runs its client on this computer.',
  LIVE_VALIDATION_HOSTED_REMOTE_PAID_UNAVAILABLE: 'The client of this profile that runs on Railway may only rehearse. Its paid run needs --target hybrid, with the client on this computer.',
  LIVE_VALIDATION_HOSTED_CLIENT_CONFLICT: '--candidate-dir, --windows-python, --driver-python, --postgres-bin and --redis-bin prepare something on this computer, but the client of this request '
    + 'runs on Railway. Leave them out, or use --target hybrid. --remote-python is the opposite of --target hybrid.',
  LIVE_VALIDATION_HOSTED_MODE_UNSUPPORTED: 'The selected client of this profile has no such rehearsal. The plan lists the ones that it has.',
  LIVE_VALIDATION_HOSTED_CONTAINER_CLIENT_REQUIRED: 'The remote Python client exists only in the Linux container of the candidate, with a user and packages of its own, so it cannot run as a process here. '
    + 'Rehearse it with node scripts/live-validation-hosted-containers.mjs --profile <profile> --remote-python, or on Railway.',
  LIVE_VALIDATION_HOSTED_DRIVER_UNSUPPORTED: '--remote-python names the Python client, and this profile has another one. Leave the option out.',
  LIVE_VALIDATION_HOSTED_POSTGRES_REQUIRED: 'A local rehearsal of this profile needs the programs of PostgreSQL 18. Name their directory with --postgres-bin.',
  LIVE_VALIDATION_PAID_PREREQUISITE_REQUIRED: 'The client on this computer needs a prepared candidate checkout (--candidate-dir) and, on Windows, --windows-python and --driver-python.',
  LIVE_VALIDATION_HOSTED_CONTROLLER_NOT_PUSHED: 'Railway builds the controller from GitHub. Commit and push this checkout first.',
  LIVE_VALIDATION_HOSTED_REDIS_REQUIRED: 'This profile needs Redis 7. On Railway the target file has to name the service candidate-redis. A local rehearsal needs --redis-bin, and because Redis '
    + 'publishes no program for Windows, use the container rehearsal there.',
  LIVE_VALIDATION_HOSTED_LOCAL_CREDENTIAL_FORBIDDEN: 'A provider key must not be on the computer that controls a hosted run. Remove the option or the variable whose name contains it. '
    + 'On Railway the key stays sealed in provider-guard.',
  LIVE_VALIDATION_HOSTED_WORKER_NOT_READY: 'The profile declares a worker, but it did not become ready. Its log in the candidate service says why.',
  LIVE_VALIDATION_HOSTED_CLIENT_NOT_STARTED: 'The client next to the candidate has not started, so there is no result to read.',
  LIVE_VALIDATION_HOSTED_SUITE_FAILED: 'The suite gave no readable result. No check of it counts.',
  LIVE_VALIDATION_HOSTED_PYTHON_UNCERTAIN: 'A question was submitted, but nobody knows whether it was answered. It was not sent again. The receipt shows what the guard has reserved for it.',
  LIVE_VALIDATION_HOSTED_REHEARSALS_REQUIRED: 'A paid run needs the signed receipts of every passed rehearsal on Railway, of exactly the same source, controller, profile, target and client.',
  LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED: 'This digest belongs to no plan that would be made now, or a paid run did not repeat its exact limits. Plan again and compare. '
    + 'If main has moved on, name the planned commit with --source and its SHA.',
  LIVE_VALIDATION_CONTROLLER_IDENTITY_INVALID: 'The session is not exactly one of the reviewed kinds: a field is missing, unknown or contradicts another one, the time is more than 30 minutes ahead, '
    + 'or a paid session does not use merged main as its controller.',
  LIVE_VALIDATION_SANDBOX_SCOPE_INVALID: 'The project, environment, four main services, volume, address or workspace are not the ones whose reviewed digest this repository pins.',
  LIVE_VALIDATION_CONTROLLER_EXPIRED: 'The session has too little time left, so nothing further was started. A paid run needs the whole duration of its profile. Nothing was spent, and the same approval works in a new session.',
  LIVE_VALIDATION_CONTROLLER_PLAN_MISMATCH: 'The approved digest is not the one that this controller computes from the session. Nothing was signed in, deployed or spent.',
  LIVE_VALIDATION_CONTROLLER_LIMITS_MISMATCH: 'The approved limits are not exactly the limits of the profile. Nothing was signed in, deployed or spent.'
});

/** Several domains need one conversation that covers them all. One domain prefers the conversation that is mainly about it, and then the suite of that module. */
function profilesOf(domains, registry) {
  const all = registry.ids.map(id => registry.get(id));
  const conversations = all.filter(profile => !profile.suite && domains.every(domain => profile.covers.includes(domain)));
  if (domains.length > 1) return conversations;
  const [primary, suites] = [conversations.filter(profile => profile.domain === domains[0]), all.filter(profile => profile.suite === domains[0])];
  return primary.length ? primary : suites.length ? suites : conversations;
}
/**
 * The one registered profile that these arguments name, or nothing. The caller blocks a Railway request that
 * selects nothing. It never tries another way to run it. Without a selection there is no default, except for the pull
 * requests that a profile names itself.
 */
export function selectHostedProfile(argv, registry = HOSTED_PROFILES) {
  const list = flag => { const at = argv.indexOf(flag); return at < 0 ? undefined : String(argv[at + 1]).split(','); };
  if (!HOSTED_TARGETS.includes(list('--target')?.join())) return undefined;
  const names = list('--profile'); const domains = list('--domain'); const suites = list('--suite');
  if (suites) {
    requireHosted(!names && !domains, 'LIVE_VALIDATION_SUITE_SELECTION_CONFLICT');
    requireHosted(suites.length === 1, 'LIVE_VALIDATION_HOSTED_ONE_SUITE_PER_RUN');
    const suite = registry.ids.map(id => registry.get(id)).find(profile => profile.suite === suites[0]);
    requireHosted(suite || Object.hasOwn(SUITES, suites[0]), 'LIVE_VALIDATION_SUITE_UNKNOWN');
    requireHosted(suite, 'LIVE_VALIDATION_HOSTED_SUITE_LOCAL_ONLY');
    return suite;
  }
  const selected = names ? names.map(name => registry.has(name) ? registry.get(name) : undefined)
    : domains ? profilesOf(domains, registry) : registry.forPullRequest(Number(list('--pr')?.join()));
  const [profile] = selected;
  return selected.length === 1 && profile && (domains ?? []).every(domain => profile.covers.includes(domain)) ? profile : undefined;
}

/**
 * Whether the client of this request runs next to the candidate (`true`) or on this computer. A combination that the
 * profile cannot serve ends here with its own reason, before any file or network is touched. Nothing is ever replaced
 * by another client. A pull request keeps the client that it always had: the native one, unless `--remote-python` says so.
 */
export function selectRemoteClient(args, profile, { native = Object.hasOwn(DRIVERS, profile.driver) } = {}) {
  const hybrid = args.target === 'hybrid';
  requireHosted(!hybrid || !profile.suite, 'LIVE_VALIDATION_HOSTED_SUITE_HYBRID_UNSUPPORTED');
  requireHosted(!hybrid || !args.remotePython, 'LIVE_VALIDATION_HOSTED_CLIENT_CONFLICT');
  const remote = !hybrid && Boolean(args.source || args.remotePython || profile.suite);
  const paid = args.maxSpendMicroUsd || args.maxRequests || args.rehearsalReceipts;
  if (remote) {
    requireHosted(profile.rehearsalDriver, 'LIVE_VALIDATION_HOSTED_REMOTE_CLIENT_UNAVAILABLE');
    requireHosted(!args.remotePython || profile.rehearsalDriver === 'railway-python', 'LIVE_VALIDATION_HOSTED_DRIVER_UNSUPPORTED');
    requireHosted(!args.windowsPython && !args.driverPython && (args.rehearse || !args.candidateDirectory && !args.postgresBin && !args.redisBin), 'LIVE_VALIDATION_HOSTED_CLIENT_CONFLICT');
    requireHosted(!paid || !profile.suite, 'LIVE_VALIDATION_HOSTED_SUITE_UNPAID');
    requireHosted(!paid || allowsRemoteClient(profile, 'paid'), 'LIVE_VALIDATION_HOSTED_REMOTE_PAID_UNAVAILABLE');
    // The launcher starts this client only in a container, where it can give it another user. A suite needs no such user.
    requireHosted(!args.rehearse || profile.suite, 'LIVE_VALIDATION_HOSTED_CONTAINER_CLIENT_REQUIRED');
  } else requireHosted(native, 'LIVE_VALIDATION_HOSTED_NATIVE_CLIENT_UNAVAILABLE');
  requireHosted(!args.rehearsal || (remote ? hostedRehearsalsOf(profile) : hostedRehearsalKindsOf(profile)).includes(args.rehearsal), 'LIVE_VALIDATION_HOSTED_MODE_UNSUPPORTED');
  return remote;
}
function driverOf(profile) {
  const driver = Object.hasOwn(DRIVERS, profile.driver) ? DRIVERS[profile.driver] : undefined;
  requireHosted(driver?.nativeWindowsClient === profile.infrastructure.nativeWindowsClient, 'LIVE_VALIDATION_HOSTED_DRIVER_UNSUPPORTED', profile.driver);
  return driver;
}
export const createHostedDriver = (profile, options) => driverOf(profile).create(options);
/** Read Git blobs as opaque data. No client checkout, Python or candidate dependency runs on the controller. */
export function createRemoteRehearsalDriver(profile, readBlob) {
  requireHosted(profile.rehearsalDriver === 'railway-python' && [CORE_DAEMON_EVALUATOR, DAEMON_FERN_EVALUATOR].includes(profile.acceptance.evaluator),
    'LIVE_VALIDATION_HOSTED_DRIVER_UNSUPPORTED');
  const expected = Object.entries(PYTHON_CLIENT_FILES).map(([key, file]) => [key, sha256(readBlob(file))]);
  return {
    remote: true, readPrivate: () => null,
    async run({ runRemote }) {
      const client = await runRemote();
      requireHosted(client?.id === profile.rehearsalDriver && expected.every(([key, hash]) => client.runtime?.[key] === hash)
        && /^3\.[1-9]\d\.\d+$/u.test(client.runtime.python), 'LIVE_VALIDATION_HOSTED_PYTHON_MISMATCH');
      return client;
    }
  };
}
/** The client that runs next to the candidate. A suite reads nothing from the candidate's commit on this side. */
export function createRemoteHostedDriver(profile, readBlob) {
  if (profile.rehearsalDriver !== HOSTED_SUITE_CLIENT) return createRemoteRehearsalDriver(profile, readBlob);
  return {
    remote: true, readPrivate: () => null,
    async run({ runRemote }) {
      const client = await runRemote();
      requireHosted(client?.id === HOSTED_SUITE_CLIENT && client.suite === profile.suite, 'LIVE_VALIDATION_HOSTED_DRIVER_UNSUPPORTED');
      return { id: client.id, suite: client.suite, completed: client.completed === true, ...projectSuiteReceipt(client) };
    }
  };
}
/** For a controller that disappeared: remove what its client left in this directory. Returns whether nothing is left. A client on Railway leaves nothing here. */
export const cleanHostedClient = (profile, directory) => Object.hasOwn(DRIVERS, profile.driver) ? driverOf(profile).cleanup(directory) : true;
export function hostedEvaluator(profile) {
  const { evaluator } = profile.acceptance;
  requireHosted(Object.hasOwn(EVALUATORS, evaluator), 'LIVE_VALIDATION_HOSTED_EVALUATOR_UNSUPPORTED', evaluator);
  return EVALUATORS[evaluator];
}
