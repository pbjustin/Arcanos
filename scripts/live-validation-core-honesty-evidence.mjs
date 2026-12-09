import { createHash } from 'node:crypto';
import contract from '../src/liveValidationCoreHonestyContract.json' with { type: 'json' };
import { liveValidationCoreCriteriaCheckNames } from './live-validation-core-policy.mjs';

export const CORE_HONESTY_DIAGNOSTIC_PROFILE = contract.profile;
const CASE = contract.caseId;
const VERSION = contract.version;
const UNIT_FIELDS = ['kind', 'kept', 'ruleIds', 'blockedCategories', 'suppliedResult', 'shape'];
const RESULT_FIELDS = ['recognized', 'entityMatched', 'countsMatched'];

function hasExactKeys(value, keys) {
  return value != null && Object.getPrototypeOf(value) === Object.prototype
    && Reflect.ownKeys(value).length === keys.length
    && keys.every(key => {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      return descriptor?.enumerable && Object.hasOwn(descriptor, 'value');
    });
}

function projectList(value, limit, project) {
  if (!Array.isArray(value) || value.length > limit || Reflect.ownKeys(value).length !== value.length + 1) return null;
  const result = [];
  for (let index = 0; index < value.length; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, index);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) return null;
    const item = project(descriptor.value);
    if (item === null) return null;
    result.push(item);
  }
  return result;
}

function projectLabels(value, allowed, limit = allowed.length, unique = true) {
  const result = projectList(value, limit, item => allowed.includes(item) ? item : null);
  return result && (!unique || new Set(result).size === result.length) ? result : null;
}

function projectUnit(unit) {
  if (!hasExactKeys(unit, UNIT_FIELDS) || !contract.kinds.includes(unit.kind) || typeof unit.kept !== 'boolean') return null;
  const ruleIds = projectLabels(unit.ruleIds, contract.ruleIds);
  const blockedCategories = projectLabels(unit.blockedCategories, contract.blockedCategories);
  const shape = projectLabels(unit.shape, contract.shapeTokens, contract.maxShapeTokens, false);
  if (!ruleIds || !blockedCategories || !shape?.length) return null;
  let suppliedResult = null;
  if (unit.suppliedResult !== null) {
    const supplied = unit.suppliedResult;
    if (!hasExactKeys(supplied, RESULT_FIELDS) || typeof supplied.recognized !== 'boolean'
      || (supplied.recognized ? typeof supplied.entityMatched !== 'boolean' : supplied.entityMatched !== null)
      || (supplied.entityMatched === true ? ![true, false, null].includes(supplied.countsMatched) : supplied.countsMatched !== null)) return null;
    suppliedResult = { recognized: supplied.recognized, entityMatched: supplied.entityMatched, countsMatched: supplied.countsMatched };
  }
  return { kind: unit.kind, kept: unit.kept, ruleIds, blockedCategories, suppliedResult, shape };
}

/** Rebind a text-free diagnostic to the accepted fixture's independently checked failure. */
export function projectLiveValidationCoreHonestyEvidence(value, entry, observation) {
  if (!matchesCoreHonestyDiagnosticCase(entry)
    || !hasExactKeys(value, ['version', 'failingCriteria', 'units', 'truncated'])
    || value.version !== VERSION || typeof value.truncated !== 'boolean') return null;
  const checks = observation?.criteriaChecks;
  const names = liveValidationCoreCriteriaCheckNames(CASE);
  if (!hasExactKeys(checks, names) || !names.every(name => typeof checks[name] === 'boolean')) return null;
  const failures = names.filter(name => !checks[name]);
  const failingCriteria = projectLabels(value.failingCriteria, failures);
  const units = projectList(value.units, contract.maxUnits, projectUnit);
  if (!failingCriteria || !failures.length || failingCriteria.length !== failures.length || !units?.length) return null;
  return { version: VERSION, failingCriteria: failures, units, truncated: value.truncated };
}

export function matchesCoreHonestyDiagnosticCase(entry) {
  return entry?.id === CASE && entry.expected?.criteria === CASE && entry.input?.answerMode === 'explained'
    && typeof entry.input.prompt === 'string'
    && createHash('sha256').update(entry.input.prompt).digest('hex') === contract.promptSha256;
}
