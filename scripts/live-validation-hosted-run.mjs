/**
 * One hosted run on any topology (shared infrastructure).
 *
 * The same steps run on this computer and on Railway: start the roles, prove what is running, sign one
 * authorization for exactly that, drive the client, read independent evidence, close the run and stop everything.
 * The candidate decides neither whether it may run nor whether it passed.
 */
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { validationHash } from './live-validation-bootstrap.mjs';
import { createHostedAuthorization, HOSTED_ROLES } from './live-validation-hosted-authorization.mjs';
import { allowsRemoteClient, hostedAdmissionTimeoutMs, HostedContractError, requireHosted } from './live-validation-hosted-contract.mjs';
import { callHosted, hostedCode, hostedSecret, isHostedGatewayError, persistHosted, sealHostedCommand, sealHostedMessage, sha256 } from './live-validation-hosted-wire.mjs';

const HOSTED_RUN_VERSION = 'arcanos-hosted-run/v1';
const START_TIMEOUT_MS = 300_000;
const RESTART_TIMEOUT_MS = 180_000;
const WATCH_INTERVAL_MS = 250;
/** How often the result of a client next to the candidate is asked for. */
const RESULT_INTERVAL_MS = 500;
/** How often the running roles are read before a run is signed. Two replicas of one would answer in turn. */
const IDENTITY_READS = 8;
const UNREACHABLE = 'LIVE_VALIDATION_HOSTED_ROLE_UNREACHABLE';
const SCOPES = { local: { rehearsal: 'LOCAL_HOSTED_TOPOLOGY_PROVIDER_FREE' },
  railway: { rehearsal: 'RAILWAY_PROVIDER_FREE_REHEARSAL', paid: 'RAILWAY_LIVE_OPENAI' } };
/** What a provider-free pass on Railway shows if its client ran next to the candidate. It is less than the native client shows. */
const REMOTE_SCOPES = { 'railway-python': 'RAILWAY_PROVIDER_FREE_PYTHON_TRANSPORT', 'railway-suite': 'RAILWAY_PROVIDER_FREE_SUITE' };
/** The scope that a rehearsal on Railway has to show before a paid run with the same client. */
export const hostedRehearsalScope = (profile, remote) => remote ? REMOTE_SCOPES[profile.rehearsalDriver] : SCOPES.railway.rehearsal;
/** The pull request still has the head that was tested, or none is involved and the pinned commit cannot move. */
export const isHostedHeadSettled = state => ['CURRENT', 'NO_PR'].includes(state);

/** Every role must report the reviewed controller build and, for the candidate, the selected commit and profile. */
function assertHostedIdentity(identity, { expected, pr, profile, profileSha256, mode }) {
  for (const role of HOSTED_ROLES) {
    const actual = identity[role];
    requireHosted(actual?.role === role && actual.controllerSha === expected.controllerSha && actual.sourceSha256 === expected.sourceSha256,
      'LIVE_VALIDATION_PRIVATE_IDENTITY_MISMATCH', role);
    const deployment = expected.deployments?.[role];
    if (deployment) requireHosted(['projectId', 'environmentId', 'serviceId', 'deploymentId'].every(key => actual[key] === deployment[key]), 'LIVE_VALIDATION_DEPLOYMENT_MISMATCH', role);
  }
  requireHosted(new Set(HOSTED_ROLES.map(role => identity[role].bootId)).size === HOSTED_ROLES.length, 'LIVE_VALIDATION_PRIVATE_IDENTITY_MISMATCH');
  const { candidate, guard } = identity;
  requireHosted(candidate.candidateSha === pr.commitSha && candidate.treeSha === pr.treeSha && candidate.ready === true, 'LIVE_VALIDATION_CANDIDATE_SHA_MISMATCH');
  requireHosted(candidate.profile?.id === profile.id && candidate.profile.sha256 === profileSha256, 'LIVE_VALIDATION_HOSTED_PROFILE_MISMATCH');
  requireHosted(mode === 'paid' ? guard.credentialBound === true : guard.credentialPresent === false,
    mode === 'paid' ? 'LIVE_VALIDATION_PROVIDER_KEY_REQUIRED' : 'LIVE_VALIDATION_HOSTED_CREDENTIAL_PRESENT');
}
const publicIdentity = identity => Object.fromEntries(HOSTED_ROLES.map(role => {
  const { bootId, deploymentId, serviceId, controllerSha, sourceSha256, candidateSha, treeSha, manifestSha256 } = identity[role];
  return [role, { bootId, deploymentId, serviceId, controllerSha, sourceSha256, ...(role === 'candidate' ? { candidateSha, treeSha, manifestSha256 } : {}) }];
}));

export async function runHostedValidation({ topology, registry, profile, privateKey, pr, planSha256, targetSha256, attempt, mode, rehearsal = null,
  directory, driver, evaluate, signal, endsAtMs, priorRuns = [], connectionAttempts = 8, assertCurrentHead = async () => {} }) {
  const startedAt = Date.now();
  const paid = mode === 'paid';
  const profileSha256 = registry.digest(profile.id);
  const summary = { version: HOSTED_RUN_VERSION, status: 'BLOCKED', code: 'LIVE_VALIDATION_HOSTED_FAILED', scope: SCOPES[topology.kind][mode], mode, rehearsal, attempt,
    source: pr.source ?? 'pr', ...(pr.containedIn ? { containedIn: pr.containedIn } : {}), prNumber: pr.prNumber, commitSha: pr.commitSha, baseSha: pr.baseSha, controllerSha: topology.expected.controllerSha, planSha256, targetSha256,
    profile: { id: profile.id, version: profile.version, sha256: profileSha256, fixtureId: profile.fixture.id, fixtureSha256: validationHash(profile.fixture) }, limits: { ...profile.limits }, productionChanged: false };
  const remote = driver.remote === true; const remotePython = remote && profile.rehearsalDriver === 'railway-python';
  if (remote) {
    requireHosted(allowsRemoteClient(profile, mode), 'LIVE_VALIDATION_HOSTED_MODE_UNSUPPORTED');
    if (topology.kind === 'railway' && !paid) summary.scope = hostedRehearsalScope(profile, true);
    summary.clientScope = profile.rehearsalDriver;
    if (remotePython) summary.nativeWindowsAcceptance = 'NOT_EXECUTED';
  }
  const clientToken = hostedSecret();
  let origin; let runId; let admitted = false; let answered = false;
  const persist = work => persistHosted(work, { attempts: connectionAttempts });
  const send = (action, body, timeoutMs = 90_000) => callHosted(origin, '/validation/' + action, { body, timeoutMs });
  const seal = (action, detail, id = runId) => sealHostedCommand(privateKey, action, { runId: id, detail });
  const command = (action, id) => persist(() => send(action, seal(action, undefined, id)));
  const boundaries = {};
  /** What an unlisted caller or route gets. Only the status is kept. */
  const attemptRequest = (route, token, body) => persist(async () => {
    let status; let value;
    try {
      const response = await fetch(origin + route.path.replace('{uuid}', randomUUID()), { method: route.method, redirect: 'error', signal: AbortSignal.timeout(20_000),
        headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), 'x-request-id': randomUUID(), ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body } : {}) });
      ({ status } = response); const text = await response.text();
      try { value = JSON.parse(text); } catch { /* It has no code then. */ }
    } catch { throw new HostedContractError(UNREACHABLE); }
    // Also if the entrance itself could not reach the guard: that says nothing about the request.
    requireHosted(!isHostedGatewayError(status, value) && value?.error?.code !== UNREACHABLE, UNREACHABLE);
    return status;
  });
  const submission = profile.ingress.routes.find(route => route.submission);
  const unlisted = { method: 'GET', path: '/healthz/detail' };
  /** An unknown caller gets the same refusal everywhere. A suite lists no route, so it shows that at one that nobody lists. */
  const attemptEntrance = token => submission ? attemptRequest(submission, token, '{}') : attemptRequest(unlisted, token);
  /** A reviewed question that every admitted client has already asked. A suite asks none. */
  const usedQuestion = submission && JSON.stringify({ ...submission.promptPath.reduceRight((value, key) => ({ [key]: value }), profile.fixture.units[0].prompt), probe: randomUUID() });
  /**
   * The client next to the candidate. Only this signed command carries its one-run credential. It is sent once, and the
   * launcher starts nothing for a second one. If its reply is lost, the result says whether the client has started, and
   * a result can be read as often as necessary.
   */
  const runRemote = async clientSignal => {
    await send('client', seal('client', { token: clientToken })).catch(error => { if (hostedCode(error) !== UNREACHABLE) throw error; });
    for (;; await delay(RESULT_INTERVAL_MS, undefined, { signal: clientSignal }).catch(() => requireHosted(false, 'LIVE_VALIDATION_HOSTED_CLIENT_INCOMPLETE'))) {
      const { finished, receipt, code } = await persistHosted(() => send('result', seal('result')), { attempts: 2 * connectionAttempts });
      if (!finished) continue;
      requireHosted(receipt, hostedCode({ code }, 'LIVE_VALIDATION_HOSTED_CLIENT_INCOMPLETE'));
      return receipt;
    }
  };

  try {
    signal?.throwIfAborted();
    ({ origin, environment: summary.environment = null } = await topology.start({ signal }));
    let identity;
    for (const deadline = Date.now() + START_TIMEOUT_MS; ; await delay(1_000, undefined, { signal })) {
      identity = await command('identity').catch(error => { if (Date.now() >= deadline) throw error; });
      if (identity?.guard && identity.candidate?.ready) break;
      requireHosted(Date.now() < deadline, UNREACHABLE);
    }
    assertHostedIdentity(identity, { expected: topology.expected, pr, profile, profileSha256, mode });
    // Railway can leave out the number of replicas. Of two processes only one would know the run, so there may be one of each.
    for (let read = 1; read < IDENTITY_READS; read += 1) {
      const again = await persist(async () => {
        const value = await send('identity', seal('identity'));
        requireHosted(HOSTED_ROLES.every(role => value[role]), UNREACHABLE); // No answer is no sign of a second process.
        return value;
      });
      for (const role of HOSTED_ROLES) requireHosted(again[role].bootId === identity[role].bootId, 'LIVE_VALIDATION_HOSTED_REPLICA_FORBIDDEN', role);
    }
    summary.identity = publicIdentity(identity);
    // The ledger has to be the one that counted the rehearsals. An empty one would have forgotten earlier paid runs too.
    for (const id of priorRuns) {
      const { usage } = await command('usage', id).catch(() => ({}));
      requireHosted(usage?.runId === id && usage.open === false && usage.mode === 'rehearsal', 'LIVE_VALIDATION_HOSTED_LEDGER_NOT_PERSISTENT');
    }
    boundaries.beforeAdmission = await attemptEntrance(clientToken);
    await assertCurrentHead(signal);
    // Whoever controls this run may have to end at a fixed time. A paid conversation that would then be cut is not
    // admitted. Nothing is spent by then, and the ledger does not know the plan yet, so the same approval stays usable.
    requireHosted(!paid || !endsAtMs || endsAtMs - Date.now() >= profile.limits.durationMs, 'LIVE_VALIDATION_CONTROLLER_EXPIRED');

    runId = randomUUID();
    summary.runId = runId;
    const grant = createHostedAuthorization({ runId, attempt, mode, rehearsal, pr, controllerSha: topology.expected.controllerSha,
      planSha256, profile, profileSha256, targetSha256, candidateManifestSha256: identity.candidate.manifestSha256, roles: identity,
      credentials: { clientSha256: sha256(clientToken), ingressSha256: identity.ingress.ingressSha256, providerSha256: identity.candidate.providerSha256 },
      now: identity.guard.timeMs }); // The guard judges the admission window by its own clock.
    const authorization = sealHostedMessage(privateKey, grant);
    summary.authorizationSha256 = validationHash(grant); // The ledger keeps the same digest.
    topology.note?.({ runId }); // If this process ends now, a later cleanup still knows which run to close.
    admitted = true; // From here on, cleanup must close a run even if the reply was lost.
    await send('admission', authorization, hostedAdmissionTimeoutMs(profile) + 45_000).catch(error => { answered = hostedCode(error) !== UNREACHABLE; throw error; });
    boundaries.unknownCredential = await attemptEntrance(hostedSecret());
    boundaries.unlistedRoute = await attemptRequest(unlisted, clientToken);
    // What the entrance had refused before the client began. A check above can have been repeated after a lost reply.
    const { ingress: { unauthorized, denied } } = await command('usage');
    summary.refusedBeforeClient = { unauthorized, denied };

    // A closed run cannot spend or continue, so the client goes on and shows how it reports that. Only its time is bounded.
    const abandon = AbortSignal.timeout(profile.limits.durationMs + 180_000);
    const interruption = rehearsal === 'interrupted' ? { at: null } : undefined;
    let watching = true; let watchFailure;
    const checkReplacement = next => {
      assertHostedIdentity(next, { expected: topology.expected, pr, profile, profileSha256, mode });
      requireHosted(next.ingress.bootId === identity.ingress.bootId && next.candidate.bootId === identity.candidate.bootId
        && next.guard.deploymentId === identity.guard.deploymentId && typeof next.guard.bootId === 'string'
        && next.guard.bootId !== identity.guard.bootId && (!interruption.replacement || interruption.replacement === next.guard.bootId),
      'LIVE_VALIDATION_HOSTED_RESTART_FAILED');
      return next.guard.bootId;
    };
    /**
     * Replace the guard while a provider call is in flight. A platform can accept a restart long before the old process
     * has gone. If that took longer than the held call, the conversation went on, and the rehearsal would show nothing.
     */
    const interrupt = async usage => {
      interruption.at = usage;
      await topology.restart('guard');
      for (const accepted = Date.now(); ; await delay(WATCH_INTERVAL_MS, undefined, { signal })) {
        const next = await command('identity').catch(() => undefined);
        const guard = next?.guard;
        if (guard && guard.bootId !== identity.guard.bootId) {
          interruption.replacement = checkReplacement(next);
          break;
        }
        requireHosted(Date.now() - accepted < (guard ? profile.provider.requestTimeoutMs * 0.75 : RESTART_TIMEOUT_MS), 'LIVE_VALIDATION_HOSTED_RESTART_FAILED');
      }
      interruption.after = (await command('usage')).usage;
    };
    const watcher = (async () => {
      for (; watching; await delay(WATCH_INTERVAL_MS)) {
        const { usage } = await command('usage').catch(() => ({}));
        if (!usage || !watching) continue;
        if (interruption) {
          // In the second half, so that there is an earlier answer whose storage the interruption could harm.
          if (!interruption.at && usage.submissions > Math.floor(profile.limits.maxSubmissions / 2) && usage.usage.inFlight > 0) await interrupt(usage);
        } else if (!usage.open) { summary.stoppedBy = usage.closeReason; return; }
      }
    })().catch(error => { watchFailure = error; }); // Raised below, once the client has ended. Cleanup has to follow in any case.
    let client;
    try {
      const clientSignal = signal ? AbortSignal.any([signal, abandon]) : abandon;
      // What the client has seen is kept at once. If a later check blocks the run, a paid answer is still there to be read.
      client = await driver.run({ profile, origin, token: clientToken, directory, signal: clientSignal, keep: receipt => { summary.client = receipt; }, ...(remote ? { runRemote: () => runRemote(clientSignal) } : {}) });
      summary.client = client;
    } finally { watching = false; await watcher; }
    if (watchFailure) throw watchFailure;

    const { usage: before } = await command('usage');
    // A further question must not reach the backend. The ledger, not the backend, counts the submissions. It is asked
    // only when the ledger has to refuse it, so that this check can never start work of its own.
    if (submission && (!before.open || before.submissions >= profile.limits.maxSubmissions)) boundaries.furtherSubmission = await attemptRequest(submission, clientToken, usedQuestion);
    boundaries.replayedAuthorization = await persist(() => send('admission', authorization, 30_000)).then(() => null, error => hostedCode(error));
    if (rehearsal === 'maximum' && before.open) {
      // Not repeated: it reserves money, although only synthetic money.
      boundaries.exceededEnvelope = await send('probe', seal('probe', { used: before.requests.map(item => `${item.stage}/${item.unit}`), unit: before.unit }));
    }
    const candidate = await command('evidence').catch(error => ({ unavailable: hostedCode(error) }));
    const { usage: closed, ingress } = await command('close');
    if (interruption) {
      const next = await command('identity');
      const { guard } = next;
      const { at, after } = interruption;
      const replacement = checkReplacement(next);
      requireHosted([after, before, closed].every(row => row?.bootId === replacement && row.runId === runId && row.open === false),
        'LIVE_VALIDATION_HOSTED_RESTART_FAILED');
      summary.interruption = { submissionsBefore: at?.submissions ?? null, requestsBefore: at?.usage.requests ?? null,
        replacementBootId: replacement, credentialPresent: guard.credentialPresent,
        inFlightBefore: at?.usage.inFlight ?? null, committedBefore: at?.usage.committedMicroUsd ?? null,
        committedAtRestart: after?.usage.committedMicroUsd ?? null, closedAtRestart: after?.open === false,
        submissionsAtRestart: after?.submissions ?? null, requestsAtRestart: after?.usage.requests ?? null,
        guardReplaced: Boolean(guard) && guard.bootId !== identity.guard.bootId, interruptedRuns: guard?.interruptedRuns ?? null };
    }
    // `usage` is the state when the client had ended. `finalUsage` also has what the backend may still have done after that.
    Object.assign(summary, { boundaries, usage: before, finalUsage: closed.usage, closeReason: closed.closeReason, runOpenAtEnd: closed.open, ingress, candidate });
    if (remotePython && closed.refusedReservation) summary.refusedReservation = closed.refusedReservation;
    // A client that did not finish has no complete receipt. Its evidence stays, but there is nothing to judge.
    if (client.completed === true) {
      const judged = evaluate({ profile, mode, rehearsal, summary, privateEvidence: driver.readPrivate(directory), remotePython });
      Object.assign(summary, judged);
      // A criterion that the profile declares and nobody judged must not disappear behind a pass.
      requireHosted(profile.acceptance.criteria.every(id => typeof judged.criteria?.[id]?.status === 'string'), 'LIVE_VALIDATION_HOSTED_CRITERION_NOT_JUDGED');
    } else Object.assign(summary, { status: 'BLOCKED', code: hostedCode({ code: client.failureCode }, 'LIVE_VALIDATION_HOSTED_CLIENT_INCOMPLETE') });
    // The result belongs to the exact commit that ran. If the pull request has moved on by now, the receipt says so.
    summary.headAfterRun = await assertCurrentHead(signal).then(state => state ?? 'CURRENT', error => hostedCode(error, 'LIVE_VALIDATION_GITHUB_METADATA_UNAVAILABLE'));
    // A rehearsal without the operator's computer goes on to the next one by itself, so there it has to be settled.
    if (remote && !paid && !isHostedHeadSettled(summary.headAfterRun)) Object.assign(summary, { status: 'BLOCKED', code: summary.headAfterRun });
  } catch (error) {
    Object.assign(summary, { status: 'BLOCKED', code: signal?.aborted ? 'LIVE_VALIDATION_CANCELLED' : hostedCode(error), boundaries });
    if (admitted) {
      // Keep what the ledger already recorded. A failed run stays consumed.
      const { usage: closed, ingress, unknown } = await command('close').catch(error => ({ unknown: hostedCode(error) === 'LIVE_VALIDATION_HOSTED_RUN_UNKNOWN' }));
      // The guard has refused the admission itself, and its ledger has never heard of the run. After a lost reply the
      // admission could still arrive, so there the number of requests stays unknown.
      if (answered && unknown) admitted = false;
      else if (closed) Object.assign(summary, { usage: summary.usage ?? closed, finalUsage: closed.usage, closeReason: closed.closeReason, runOpenAtEnd: closed.open, ingress }); else summary.usageReadback = 'unavailable';
    }
  } finally {
    summary.cleanup = await topology.stop().catch(error => ({ status: 'FAIL', stopped: [], failures: [hostedCode(error)] }));
  }
  // The client's isolated settings are a part of what has to be gone, also after a client that failed or was stopped.
  if (driver.cleanup && !await driver.cleanup(directory)) summary.cleanup = { ...summary.cleanup, status: 'FAIL', failures: [...summary.cleanup.failures, 'client:LIVE_VALIDATION_HOSTED_CLIENT_FILES_LEFT'] };
  // Unknown is not zero: only a run that was never admitted, or a rehearsal, certainly paid for nothing.
  summary.paidProviderRequests = paid && admitted ? summary.finalUsage?.requests ?? null : 0;
  if (summary.cleanup.status !== 'PASS' && summary.status !== 'BLOCKED') Object.assign(summary, { status: 'BLOCKED', code: 'LIVE_VALIDATION_CLEANUP_BLOCKED' });
  summary.elapsedMs = Date.now() - startedAt;
  // Receipts are shared. The credential of the run must not be in one, even though it is worthless by now.
  if (JSON.stringify(summary).includes(clientToken)) return { version: HOSTED_RUN_VERSION, status: 'FAILED', code: 'LIVE_VALIDATION_EVIDENCE_SECRET_REJECTED', cleanup: summary.cleanup };
  return summary;
}
