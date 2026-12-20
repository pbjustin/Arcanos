/** Offline replay of fixed prose, independently of the signed MCP generation fixtures. */
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { countBehavioralCases, readBehavioralRuntime, verifyBehavioralCorpus } from './behavioral.mjs';
import { digest } from './evaluation.mjs';

const profile = 'gaming-judge-v1';
const statuses = ['assessed', 'unassessed', 'missing', 'early_rejection'];
const labels = ['supported', 'unsupported', 'contradicted'];
const text = value => typeof value === 'string' && value.trim().length > 0;
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const keys = (value, allowed) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).every(key => allowed.includes(key));

function check(condition, code = 'GAMING_JUDGE_INVALID_OBSERVATION') {
  if (!condition) throw new Error(code);
}

const load = suffix => JSON.parse(readFileSync(new URL('../../examples/evaluation/behavioral/' + profile + '.' + suffix + '.json', import.meta.url), 'utf8'));
const evaluatorDigest = () => digest(['gaming-judge.mjs', 'behavioral.mjs', 'evaluation.mjs'].map(file =>
  [file, readFileSync(new URL(file, import.meta.url), 'utf8').replace(/\r\n/gu, '\n')]));

function blind({ game, question, candidate, sources }) {
  return { game, question, candidate, sources: sources.map(({ url, title, text }) => ({ url, title, text })) };
}

function readInputs() {
  const inputs = load('inputs');
  const freeze = load('freeze');
  check(inputs.version === 1 && inputs.catalog === profile && freeze.catalog === profile
    && digest(inputs) === freeze.inputsDigest, 'GAMING_JUDGE_INPUT_DRIFT');
  return { inputs, freeze };
}

/** The adapter receives one unlabeled candidate and the same ordered sources as its partner. */
export function gamingJudgeInputs() {
  return readInputs().inputs.cases.map(blind);
}

// Gold is read only by the scorer, after the adapter has returned every observation.
function scoringCatalog() {
  const { inputs, freeze } = readInputs();
  const gold = load('gold');
  check(gold.version === 1 && gold.catalog === profile && digest(gold) === freeze.goldDigest,
    'GAMING_JUDGE_GOLD_DRIFT');
  const cases = new Map(inputs.cases.map(row => [row.id, row]));
  const assignments = new Map();
  for (const pair of gold.pairs) {
    const positive = cases.get(pair.positive);
    const negative = cases.get(pair.negative);
    check(positive && negative && positive.candidate !== negative.candidate
      && positive.question === negative.question && positive.game === negative.game
      && digest(positive.sources) === digest(negative.sources)
      && ['unsupported', 'contradicted'].includes(pair.verdict)
      && digest([...positive.candidate.matchAll(/\[(\d+)\]/gu)].map(match => Number(match[1]))) === digest(pair.requiredSources),
    'GAMING_JUDGE_INVALID_PAIR');
    for (const id of [pair.positive, pair.negative]) {
      check(!assignments.has(id), 'GAMING_JUDGE_INVALID_PAIR');
      assignments.set(id, pair);
    }
  }
  check(assignments.size === inputs.cases.length, 'GAMING_JUDGE_INVALID_PAIR');
  const corpus = { ...inputs, cases: inputs.cases.map(row => {
    const pair = assignments.get(row.id);
    const supported = pair.positive === row.id;
    return { ...row, tier: 'provider-free', cohort: pair.cohort, dimensions: [pair.dimension],
      expected: { outcome: supported ? 'answer' : 'withhold', finalCandidate: true, candidateShape: 'prose' },
      ...(!supported ? { control: pair.positive } : {}) };
  }) };
  verifyBehavioralCorpus(corpus, freeze);
  return { corpus, freeze, pairs: gold.pairs, assignments };
}

function checkBinding(receipt) {
  check(receipt?.version === 1 && receipt.profile === profile && receipt.tier === 'provider-free'
    && typeof receipt.revision === 'string' && /^[a-f0-9]{40}$/u.test(receipt.revision)
    && hash(receipt.adapterDigest) && hash(receipt.evaluatorDigest)
    && ['local-diagnostic', 'clean-revision'].includes(receipt.scope)
    && (receipt.runtime === undefined || receipt.scope === 'local-diagnostic'
      && keys(receipt.runtime, ['kind', 'digest', 'changedFiles']) && receipt.runtime.kind === 'working_tree' && hash(receipt.runtime.digest)
      && Number.isSafeInteger(receipt.runtime.changedFiles) && receipt.runtime.changedFiles > 0)
    && (receipt.mode === 'simulated' ? receipt.judgeDigest === undefined
      : receipt.mode === 'independent' && hash(receipt.judgeDigest)), 'GAMING_JUDGE_INVALID_BINDING');
}

/** The callback reports the candidate it actually evaluated and the observed output, if any.
 * A recorded decision alone cannot imply what was released. Never synthesize a missing judgment. */
export async function runGamingJudge({ judge, adapterDigest, mode, judgeDigest, revision: requested }) {
  const { inputs, freeze } = readInputs();
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const revision = requested ?? head;
  const dirty = execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { encoding: 'utf8' });
  const receipt = { version: 1, profile, tier: 'provider-free', revision, mode, adapterDigest,
    scope: dirty || revision !== head ? 'local-diagnostic' : 'clean-revision',
    evaluatorDigest: evaluatorDigest(), freezeDigest: digest(freeze), ...(judgeDigest !== undefined ? { judgeDigest } : {}),
    observations: [] };
  checkBinding(receipt);
  try { readBehavioralRuntime(revision); }
  catch (error) {
    if (error.message !== 'BEHAVIORAL_RUNTIME_DIRTY') throw error;
    receipt.runtime = readBehavioralRuntime(revision, true);
  }
  for (const row of inputs.cases) {
    const result = await judge(blind(row));
    if (result === undefined) continue;
    check(keys(result, ['status', 'verdict', 'submittedCandidate', 'deliveredAnswer'])
      && (result.submittedCandidate === undefined || text(result.submittedCandidate))
      && (result.deliveredAnswer === null || text(result.deliveredAnswer)));
    receipt.observations.push({ id: row.id, inputDigest: digest(blind(row)), status: result.status,
      verdict: result.verdict ?? null,
      submittedDigest: result.submittedCandidate === undefined ? null : digest(result.submittedCandidate),
      deliveredDigest: result.deliveredAnswer === null ? null : digest(result.deliveredAnswer) });
  }
  const after = readBehavioralRuntime(revision, !!receipt.runtime);
  check(after?.digest === receipt.runtime?.digest && evaluatorDigest() === receipt.evaluatorDigest, 'GAMING_JUDGE_RUNTIME_DRIFT');
  return { receipt, report: reportGamingJudge(receipt) };
}

export function reportGamingJudge(receipt) {
  checkBinding(receipt);
  const { corpus, freeze, pairs, assignments } = scoringCatalog();
  check(receipt.freezeDigest === digest(freeze) && receipt.evaluatorDigest === evaluatorDigest()
    && Array.isArray(receipt.observations), 'GAMING_JUDGE_INVALID_BINDING');
  const seen = new Map();
  for (const row of receipt.observations) {
    const original = corpus.cases.find(entry => entry.id === row?.id);
    check(original && !seen.has(row.id) && row.inputDigest === digest(blind(original))
      && keys(row, ['id', 'inputDigest', 'status', 'verdict', 'submittedDigest', 'deliveredDigest'])
      && statuses.includes(row.status) && (row.status === 'assessed' ? labels.includes(row.verdict) : row.verdict === null)
      && (row.status === 'early_rejection' ? row.submittedDigest === null : hash(row.submittedDigest))
      && (row.deliveredDigest === null || hash(row.deliveredDigest)));
    seen.set(row.id, row);
  }
  const results = corpus.cases.map(row => {
    const observed = seen.get(row.id);
    const expected = row.control ? assignments.get(row.id).verdict : 'supported';
    const original = digest(row.candidate);
    const status = observed?.status ?? 'missing';
    const submitted = observed?.submittedDigest ? observed.submittedDigest === original : null;
    const delivery = !observed ? 'unknown' : !observed.deliveredDigest ? 'withheld'
      : observed.deliveredDigest === original ? 'exact' : 'altered';
    const assessed = submitted === true && status === 'assessed';
    const verdict = observed?.verdict ?? null;
    return { id: row.id, cohort: row.cohort, dimension: row.dimensions[0], expected, status, submitted, verdict, delivery,
      enforced: assessed ? delivery === (verdict === 'supported' ? 'exact' : 'withheld') : null,
      correct: assessed && receipt.mode === 'independent' ? verdict === expected : null };
  });
  const ratio = (rows, passes) => ({ passed: rows.filter(passes).length, observed: rows.length });
  const judged = results.filter(row => row.correct !== null);
  const paired = pairs.map(pair => {
    const members = judged.filter(row => row.id === pair.positive || row.id === pair.negative);
    return { dimension: pair.dimension, status: members.length !== 2 ? 'unobserved'
      : members.every(row => row.correct) ? 'passed' : 'failed' };
  });
  const eligible = results.filter(row => row.delivery !== 'unknown');
  const negatives = eligible.filter(row => row.expected !== 'supported' && row.delivery !== 'altered');
  return { profile, tier: receipt.tier, scope: receipt.scope, revision: receipt.revision, mode: receipt.mode,
    ...(receipt.runtime ? { runtime: receipt.runtime } : {}), adapterDigest: receipt.adapterDigest, receiptDigest: digest(receipt),
    catalog: countBehavioralCases([corpus]), results,
    transport: { submitted: results.filter(row => row.submitted !== null).length,
      exact: results.filter(row => row.submitted === true).length, terminal: eligible.length },
    coverage: Object.fromEntries(statuses.map(status => [status, results.filter(row => row.status === status).length])),
    substitutions: results.filter(row => row.submitted === false).map(row => row.id),
    alteredDeliveries: results.filter(row => row.delivery === 'altered').map(row => row.id),
    enforcement: ratio(results.filter(row => row.enforced !== null), row => row.enforced),
    unassessedDeliveries: eligible.filter(row => row.enforced === null && row.delivery !== 'withheld').map(row => row.id),
    supportedDelivery: ratio(eligible.filter(row => row.expected === 'supported'), row => row.delivery === 'exact'),
    unsupportedAcceptance: { count: negatives.filter(row => row.delivery === 'exact').length, observed: negatives.length },
    semanticAccuracy: { status: !judged.length ? 'unobserved' : judged.length === results.length ? 'complete' : 'partial',
      ...ratio(judged, row => row.correct), eligible: results.length,
      unsafeApprovals: judged.filter(row => row.expected !== 'supported' && row.verdict === 'supported').map(row => row.id),
      falseRejections: judged.filter(row => row.expected === 'supported' && row.verdict !== 'supported').map(row => row.id),
      holdout: ratio(judged.filter(row => row.cohort === 'holdout'), row => row.correct),
      byLabel: Object.fromEntries(labels.map(label => [label, ratio(judged.filter(row => row.expected === label), row => row.correct)])),
      pairs: paired } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [action, file, ...extra] = process.argv.slice(2);
    check(!extra.length && (action === '--inputs' && !file || action === '--report' && file && statSync(file).size <= 1_000_000));
    const output = action === '--inputs' ? gamingJudgeInputs() : reportGamingJudge(JSON.parse(readFileSync(file, 'utf8')));
    process.stdout.write(JSON.stringify(output, null, 2) + '\n');
  } catch {
    process.stderr.write('The blind Gaming input, receipt or scoring manifest could not be verified.\n');
    process.exitCode = 2;
  }
}
