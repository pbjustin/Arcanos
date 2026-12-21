/** Checked-in profile files shared by the controller and isolated runtime. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { COORDINATED_PROFILE, COORDINATED_SWTOR_CASE, LIVE_VALIDATION_CONVERSATIONAL_CASE,
  LIVE_VALIDATION_SEMANTIC_PROFILE, VERSION_CASE } from './live-validation-budget.mjs';
import { LIVE_PREVIEW_PRESENTATION_PROFILE } from './live-pr-preview-verifier.mjs';
import { LiveValidationBootstrapError, requireValidation, validationHash } from './live-validation-bootstrap.mjs';
import { LIVE_VALIDATION_CORE_DIAGNOSTIC_PROFILE, LIVE_VALIDATION_CORE_DIAGNOSTIC_SUITE,
  LIVE_VALIDATION_CORE_PROFILE, LIVE_VALIDATION_CORE_REPLACEMENT_PROFILE, LIVE_VALIDATION_CORE_SUITE,
  LIVE_VALIDATION_CORE_HONESTY_CASE, LIVE_VALIDATION_CORE_HONESTY_PROFILE, LIVE_VALIDATION_CORE_HONESTY_SUITE,
  LIVE_VALIDATION_CORE_REGRESSION_PROFILE, LIVE_VALIDATION_CORE_REGRESSION_SUITE, LIVE_VALIDATION_DAEMON_PROFILE, LIVE_VALIDATION_DAEMON_SUITE,
  LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE, LIVE_VALIDATION_DAEMON_RESILIENCE_SUITE } from './live-validation-core-policy.mjs';

export {
  LIVE_VALIDATION_CORE_PROFILE, LIVE_VALIDATION_CORE_SUITE, LIVE_VALIDATION_CORE_PR_NUMBER, LIVE_VALIDATION_CORE_CASE_IDS,
  LIVE_VALIDATION_CORE_DIAGNOSTIC_PROFILE, LIVE_VALIDATION_CORE_DIAGNOSTIC_SUITE, LIVE_VALIDATION_CORE_DIAGNOSTIC_CASE_IDS,
  LIVE_VALIDATION_CORE_REPLACEMENT_PROFILE, LIVE_VALIDATION_CORE_REGRESSION_PROFILE, LIVE_VALIDATION_CORE_REGRESSION_SUITE,
  LIVE_VALIDATION_DAEMON_PROFILE, LIVE_VALIDATION_DAEMON_SUITE,
  LIVE_VALIDATION_DAEMON_PR_NUMBER, LIVE_VALIDATION_DAEMON_CASE_IDS
} from './live-validation-core-policy.mjs';

const PROFILE_FILES = Object.freeze({
  'gaming-guide': 'profiles.json',
  'gaming-gta-iv': 'gta-iv-profiles.json',
  'gaming-gta-iv-dual': 'gta-iv-dual-profiles.json'
});

export const LIVE_VALIDATION_PROFILE_NAMES = Object.freeze(Object.keys(PROFILE_FILES));
// The semantic suite is explicit and local only. Keep it out of both Railway profile lists.
const SEMANTIC_PROFILE_DIGEST = 'eab08543786309994b39630650bf969c3132b5d8ba1c4faf62f95b8f980b996d'; // gitleaks:allow -- public profile digest
const COORDINATED_PROFILE_DIGEST = '3838f421bc0f37c3613dba6f00c442f0732da572945ef07d07ebc48c858fa5fc'; // gitleaks:allow -- public profile digest
const CORE_DIAGNOSTIC_PROFILE_DIGEST = '324efcdfc8c0be957ead9939079711c2cc88b293cf2796074dcb1ae4294fe441'; // gitleaks:allow -- public profile digest
const CORE_PROFILE_DIGESTS = Object.freeze({
  [LIVE_VALIDATION_CORE_PROFILE]: 'c91f481f776ff5000f0f2117ed3df647abca9bf5ceb608383a6791a91cf50a6a', // gitleaks:allow -- public profile digest
  [LIVE_VALIDATION_CORE_DIAGNOSTIC_PROFILE]: CORE_DIAGNOSTIC_PROFILE_DIGEST,
  [LIVE_VALIDATION_CORE_REPLACEMENT_PROFILE]: CORE_DIAGNOSTIC_PROFILE_DIGEST,
  [LIVE_VALIDATION_CORE_REGRESSION_PROFILE]: '2252d37da8d142dbe169a6f2a680fc8d1c904a70894d487eaaad47185d8de2df', // gitleaks:allow -- public profile digest
  [LIVE_VALIDATION_CORE_HONESTY_PROFILE]: '1c0b5108fd591bc19ad6212acb08340394e63ed8ca996b15b582728da7de3f71', // gitleaks:allow -- public profile digest
  [LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE]: '3e6a82b3005673a7202673d87a28b7f4bda8ea12f149c704afdec00216244b83', // gitleaks:allow -- public profile digest
  [LIVE_VALIDATION_DAEMON_PROFILE]: 'b3534460e8d51204ce5dc3e9345ab15cb75a4cad27af76c467481a6d33638f3a' // gitleaks:allow -- public profile digest
});
export const LIVE_VALIDATION_ALL_PROFILE_NAMES = Object.freeze([
  ...LIVE_VALIDATION_PROFILE_NAMES, ...Object.keys(CORE_PROFILE_DIGESTS)
    .filter(name => name !== LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE && name !== LIVE_VALIDATION_CORE_HONESTY_PROFILE)
]);

/** Admit only the reviewed Core corpus, including order, prompts and expected observations. */
export function isCoreLiveValidationSuite(suite, profile) {
  try {
    const digest = validationHash(suite);
    return profile === undefined ? Object.values(CORE_PROFILE_DIGESTS).includes(digest)
      : Object.hasOwn(CORE_PROFILE_DIGESTS, profile) && CORE_PROFILE_DIGESTS[profile] === digest;
  } catch {
    return false;
  }
}

/** Bind all four ordered requests, their source leads, hints and expected observations. */
export function isSemanticLiveValidationSuite(suite) {
  try {
    return validationHash(suite) === SEMANTIC_PROFILE_DIGEST;
  } catch {
    return false;
  }
}

/** Project only after verifying the complete reviewed corpus. Hash the
 * resulting suite at both ends of local admission, before any acquisition. */
export function scopedLiveValidationSuite(suite, gamingCase) {
  if (gamingCase === undefined) return suite;
  if (suite?.acceptanceProfile === COORDINATED_PROFILE) {
    requireValidation(validationHash(suite) === COORDINATED_PROFILE_DIGEST, 'LIVE_VALIDATION_PROFILE_INVALID');
    requireValidation(gamingCase === COORDINATED_SWTOR_CASE, 'LIVE_VALIDATION_GAMING_CASE_INVALID');
  } else requireValidation(isSemanticLiveValidationSuite(suite), 'LIVE_VALIDATION_PROFILE_INVALID');
  if (gamingCase === VERSION_CASE) {
    // Opt-in only. Keep the default suite and existing hosted receipts unchanged.
    const entry = JSON.parse(readFileSync(new URL('../examples/live-validation/gaming-semantic-version.json', import.meta.url), 'utf8'));
    requireValidation(validationHash(entry) === 'c14aed10ec3dd8a25998ccb72ab51d3a485135dcd9d7a851c93f9f58eff754d7', // gitleaks:allow -- public profile digest
      'LIVE_VALIDATION_PROFILE_INVALID');
    return { ...suite, profiles: [entry] };
  }
  const profiles = suite.profiles.filter(entry => entry.id === gamingCase);
  requireValidation(profiles.length === 1, 'LIVE_VALIDATION_GAMING_CASE_INVALID');
  return { ...suite, profiles };
}

export const LIVE_VALIDATION_PAIRED_SUITE = 'paired-gta-iv-v1';
export const LIVE_VALIDATION_PAIRED_PROFILE = 'gaming-gta-iv-dual';
export const LIVE_VALIDATION_CONVERSATIONAL_CASE_ID = 'useful_conversational_guide';

export function isPairedLiveValidationSuite(suite) {
  return suite?.acceptanceProfile === LIVE_VALIDATION_PAIRED_SUITE;
}

/** Preserve the existing Gaming contracts and require the exact Core corpus for Core admission. */
export function isLiveValidationProfileSuite(suite) {
  if ([LIVE_VALIDATION_CORE_SUITE, LIVE_VALIDATION_CORE_DIAGNOSTIC_SUITE, LIVE_VALIDATION_CORE_REGRESSION_SUITE,
    LIVE_VALIDATION_CORE_HONESTY_SUITE,
    LIVE_VALIDATION_DAEMON_SUITE, LIVE_VALIDATION_DAEMON_RESILIENCE_SUITE].includes(suite?.acceptanceProfile)) {
    return isCoreLiveValidationSuite(suite);
  }
  if (suite?.acceptanceProfile === LIVE_VALIDATION_SEMANTIC_PROFILE) return isSemanticLiveValidationSuite(suite);
  const paired = isPairedLiveValidationSuite(suite);
  const entries = suite?.profiles;
  if (suite?.version !== 2 || !paired && suite.acceptanceProfile !== LIVE_PREVIEW_PRESENTATION_PROFILE
    || !Array.isArray(entries) || entries.length !== 2
    || !entries.every(entry => entry?.moduleId === 'gaming' && entry.input?.query?.storagePolicy === 'transient_only')) return false;
  const [first, second] = entries;
  if (!paired) return first.id === 'gaming-guide-positive' && first.caseId === 'useful_grounded_guide'
    && second.id === 'gaming-guide-negative' && second.caseId === 'incompatible_source';
  return first.id === LIVE_VALIDATION_CONVERSATIONAL_CASE && first.caseId === LIVE_VALIDATION_CONVERSATIONAL_CASE_ID
    && Array.isArray(first.input.candidateUrls) && first.input.candidateUrls.length === 0
    && first.input.query.semanticAssistance?.version === 'gaming-semantic-v1'
    && !first.input.query.semanticAssistance.evidenceNeed && !first.input.query.semanticAssistance.requiredSourceUrl
    && first.input.clarificationReplies === undefined && second.input.clarificationReplies === undefined
    && first.expected?.outcome === 'accepted' && first.expected.semanticGap === 'NONE'
    && second.id === 'gaming-guide-positive' && second.caseId === 'useful_grounded_guide'
    && Array.isArray(second.input.candidateUrls) && second.input.candidateUrls.length === 1
    && second.expected?.outcome === 'accepted' && second.expected.semanticGap === 'NONE'
    && Array.isArray(second.expected.requiredModelStages) && second.expected.requiredModelStages.length === 3
    && ['intake', 'reasoning', 'final'].every(stage => second.expected.requiredModelStages.includes(stage));
}

export function readLiveValidationProfiles(root, name) {
  if (name === COORDINATED_PROFILE) {
    const suite = JSON.parse(readFileSync(path.join(root, 'examples/live-validation', name + '-profiles.json'), 'utf8'));
    requireValidation(validationHash(suite) === COORDINATED_PROFILE_DIGEST, 'LIVE_VALIDATION_PROFILE_INVALID');
    return suite;
  }
  if (name === LIVE_VALIDATION_CORE_HONESTY_PROFILE) {
    const regression = readLiveValidationProfiles(root, LIVE_VALIDATION_CORE_REGRESSION_PROFILE);
    const suite = {
      ...regression, acceptanceProfile: LIVE_VALIDATION_CORE_HONESTY_SUITE,
      profiles: regression.profiles.filter(entry => entry.id === LIVE_VALIDATION_CORE_HONESTY_CASE)
    };
    requireValidation(isCoreLiveValidationSuite(suite, name), 'LIVE_VALIDATION_PROFILE_INVALID');
    return suite;
  }
  const semantic = name === LIVE_VALIDATION_SEMANTIC_PROFILE;
  requireValidation(semantic || LIVE_VALIDATION_ALL_PROFILE_NAMES.includes(name) || name === LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE,
    'LIVE_VALIDATION_PROFILE_INVALID');
  const core = Object.hasOwn(CORE_PROFILE_DIGESTS, name);
  const fixture = name === LIVE_VALIDATION_CORE_REPLACEMENT_PROFILE ? LIVE_VALIDATION_CORE_DIAGNOSTIC_PROFILE : name;
  try {
    const suite = JSON.parse(readFileSync(path.join(root, 'examples/live-validation', core || semantic ? fixture + '-profiles.json' : PROFILE_FILES[name]), 'utf8'));
    requireValidation(semantic ? isSemanticLiveValidationSuite(suite) : suite?.acceptanceProfile !== LIVE_VALIDATION_SEMANTIC_PROFILE,
      'LIVE_VALIDATION_PROFILE_INVALID');
    requireValidation(!core || isCoreLiveValidationSuite(suite, name), 'LIVE_VALIDATION_PROFILE_INVALID');
    return suite;
  } catch {
    throw new LiveValidationBootstrapError('LIVE_VALIDATION_PROFILE_INVALID');
  }
}
