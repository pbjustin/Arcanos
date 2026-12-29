/**
 * Registered hosted profiles. This list is the only place that connects a domain with the shared infrastructure.
 *
 * To add coverage: write a definition, review it, and add it here with its digest. The digest changes with every
 * edit of the definition. A new client or a new verdict also needs a driver or an evaluator in the controller.
 */
import coreDaemonFern from '../examples/live-validation/hosted-core-daemon-fern.json' with { type: 'json' };
import coreDaemonFoundation from '../examples/live-validation/hosted-core-daemon-foundation.json' with { type: 'json' };
import { validationHash } from './live-validation-bootstrap.mjs';
import { createHostedProfileRegistry, defineHostedProfile } from './live-validation-hosted-contract.mjs';
import { HOSTED_SUITE_DEFINITIONS } from './live-validation-hosted-suite.mjs';

/**
 * The conversation about Fern on the way that a job takes in production if the web process does not answer it at once:
 * Redis admits each question, and a separate worker does the job. It can only rehearse.
 */
const { candidate, acceptance } = coreDaemonFern;
const coreDaemonFernWorker = { ...coreDaemonFern, id: 'core-daemon-fern-worker', domain: 'worker', covers: ['worker', 'daemon'], modes: ['rehearsal'], remoteModes: ['rehearsal'],
  infrastructure: { ...coreDaemonFern.infrastructure, redis: { major: 7 }, workers: 1 },
  candidate: { ...candidate, environment: { ...candidate.environment, PRIORITY_QUEUE_ENABLED: 'false', PUBLIC_PROVIDER_RATE_LIMIT_STORE: 'redis', PUBLIC_PROVIDER_RATE_LIMIT_NAMESPACE: 'hosted-validation' },
    databaseEvidence: [...candidate.databaseEvidence, { id: 'job-workers',
      sql: "SELECT coalesce(last_worker_id, 'none') LIKE '%direct%' AS direct, last_worker_id, count(*) FROM job_data WHERE job_type = 'gpt' GROUP BY 1, 2 ORDER BY 1, 2" }] },
  acceptance: { ...acceptance, criteria: [...acceptance.criteria, 'worker'] },
  unsupported: ['A paid run. The profile core-daemon-fern has one', 'Production mode of the backend, which requires a public gateway address', ...coreDaemonFern.unsupported.slice(2)] };

export const HOSTED_PROFILES = createHostedProfileRegistry([
  { definition: coreDaemonFoundation, sha256: '249b9feed3d12eec85135a7e9cb62cbc8653a9eded71ce053e08f1aa9f4401ec' }, // gitleaks:allow -- public profile digest
  { definition: coreDaemonFern, sha256: '5f0dbe4043570dbfbf502a74a3fe1ffdf9f57454ab60b65f5b4983aace589a53' }, // gitleaks:allow -- public profile digest
  // A pinned digest keeps an unreviewed edit from spending anything. These cannot spend: the first one has no paid mode,
  // and the contract accepts a suite only without a question, a route, a model and any limit above zero. So their
  // digests are computed. Each plan still names them, and a changed definition needs a new approval all the same.
  ...[coreDaemonFernWorker, ...HOSTED_SUITE_DEFINITIONS].map(definition => ({ definition, sha256: validationHash(defineHostedProfile(definition)) }))
]);
