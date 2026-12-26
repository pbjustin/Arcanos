/**
 * Registered hosted profiles. This list is the only place that connects a domain with the shared infrastructure.
 *
 * To add coverage: write a definition, review it, and add it here with its digest. The digest changes with every
 * edit of the definition. A new client or a new verdict also needs a driver or an evaluator in the controller.
 */
import coreDaemonFoundation from '../examples/live-validation/hosted-core-daemon-foundation.json' with { type: 'json' };
import { createHostedProfileRegistry } from './live-validation-hosted-contract.mjs';

export const HOSTED_PROFILES = createHostedProfileRegistry([
  { definition: coreDaemonFoundation, sha256: '249b9feed3d12eec85135a7e9cb62cbc8653a9eded71ce053e08f1aa9f4401ec' } // gitleaks:allow -- public profile digest
]);
