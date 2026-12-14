/** Test-only observer for one isolated, operator-approved grounded research probe.
 * In startObservations after enabling the debugger, await replay.watch(watch).
 * Start observe(name, args) with "if (replay.observe(name, args)) return".
 * After disconnect in finally, result.replay = replay.finish({
 *   requestSha256: result.requestSha256, validation: diagnosis, trace }).
 * Never embed the private document in the probe's ordinary report or stdout.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { redactString } from '@arcanos/runtime/redaction';
import contract from '../src/liveValidationCoreHonestyContract.json' with { type: 'json' };

const root = fileURLToPath(new URL('../', import.meta.url));
const writer = fileURLToPath(new URL('./live-validation-daemon-private-answer.ps1', import.meta.url));
const filename = 'honesty-diagnostics.json';
const flags = ['canBrowse', 'canVerifyProvidedData', 'canVerifyLiveData', 'canConfirmExternalState', 'canPersistData', 'canCallBackend'];
const boundaries = ['provider', 'sharedParser', 'directInput', 'trinityProvider', 'honestyFiltered', 'enforced',
  'trinityFinal', 'evaluatedText', 'preformat', 'gameplayResult', 'citationNormalized', 'hybridAnswer', 'mcp'];
const hash = text => createHash('sha256').update(text).digest('hex');
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value) ? value : undefined;
const rules = ids => ids.filter(id => contract.ruleIds.includes(id));
const scalar = value => typeof value === 'boolean' || Number.isSafeInteger(value) && value >= 0 ? value : undefined;
const pick = (row, keys) => Object.fromEntries(keys.map(key => [key, scalar(row?.[key])]));
const version = value => typeof value === 'string' && /^[0-9]{1,10}(?:\.[0-9]{1,10}){0,5}$/u.test(value) ? value : undefined;
const sensitive = /-----BEGIN .*PRIVATE KEY-----|\bbearer\s|\b(?:authorization|cookie|session(?:[_ -]?id)?|password|[\w-]*(?:key|token|secret))["']?\s*[:=]|\b(?:gh[pousr]|github_pat)_|@|https?:\/\/\S*[?#]/iu;

function writePrivate(directory, bytes, sha256) {
  const parent = realpathSync(directory);
  const relative = path.relative(realpathSync(root), parent);
  if (!path.isAbsolute(directory) || lstatSync(directory).isSymbolicLink()
    || !(relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))) throw Error();
  const leaf = path.join(parent, 'private-gaming-honesty');
  mkdirSync(leaf, { mode: 0o700 });
  if (process.platform === 'win32') {
    const systemRoot = process.env.SystemRoot;
    if (!path.isAbsolute(systemRoot)) throw Error();
    execFileSync(path.join(systemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', '-File', writer, '-ArtifactName', filename], {
        input: bytes, stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true, timeout: 15_000,
        env: { SystemRoot: systemRoot, ARCANOS_DAEMON_PRIVATE_ANSWER_DIRECTORY: leaf,
          ARCANOS_DAEMON_PRIVATE_ANSWER_SHA256: sha256 }
      });
  } else {
    const stat = lstatSync(leaf);
    if (!stat.isDirectory() || stat.uid !== process.getuid() || stat.mode & 0o077) throw Error();
    writeFileSync(path.join(leaf, filename), bytes, { mode: 0o600, flag: 'wx', flush: true });
  }
}

/** Opt in locally with a fresh external directory, a byte cap and any opaque
 * fixture secrets that would not be recognizable by the standard redactor. */
export function createGamingHonestyReplay({ directory, maxBytes, sensitiveValues = [] }) {
  const removed = [];
  let closed = false, bound = false, provenance, stages;
  function safeText(text) {
    if (typeof text !== 'string' || text.length > 18_000 || redactString(text) !== text || sensitive.test(text)) throw Error();
    return text;
  }
  const replay = {
    // The probe's watch helper requires exactly one matching compiled line,
    // before the operator's single dispatch. No inspector or network is started here.
    async watch(watch) {
      await watch('services/gamingHybridKnowledge.js', 'const preparedKnowledge = ',
        "'privateProof',{clearEvidenceAssessment,current:freshness.usable,verifiedAsOf:freshness.verifiedAsOf," +
        'effectivePatch:freshness.effectivePatch,effectiveBuild:freshness.effectiveBuild,' +
        'selectedUrls:usable.sources.map(s=>s.url),requiredArticleUrl:requiredArticle,platforms:releaseIndex?.platforms,' +
        'evidenceRefs:releaseIndex?.currentnessMetadata?.evidenceRefs}');
      await watch('core/logic/trinityHonesty.js', 'if (verificationRule) {',
        "'privateRemoval',line,[verificationRule,impliesCurrentExternalState && 'CURRENT_EXTERNAL_MODEL_CLAIM'],reported");
      for (const id of ['BACKEND_ACTION_CLAIM', 'SUPPLIED_CHECK_RESULT_MISMATCH']) {
        await watch('core/logic/trinityHonesty.js', "ruleIds.add('" + id + "')", "'privateRemoval',line,['" + id + "']");
      }
      await watch('core/logic/trinity.js', 'const finalText = enforcedFinalOutput.text;',
        "'privateStages',{pre:finalOutput.output,filtered:honestyFilteredFinal.text,enforced:enforcedFinalOutput.text," +
        'ruleIds:honestyFilteredFinal.ruleIds,blockedOrRewrittenClaims:enforcedFinalOutput.blockedOrRewrittenClaims,' +
        "capabilities:capabilityFlags,publisherReviewActive:typeof reviewGamingClaim==='function'}");
    },
    observe(name, args) {
      if (name === 'privateProof') provenance = args[0];
      else if (name === 'privateStages') stages = args[0];
      else if (name === 'privateRemoval') {
        if (provenance && !stages) replay.observeUnit({ text: args[0], kept: false, ruleIds: args[1], publisherSupport: args[2] });
      } else {
        if (name === 'bound') bound = true;
        // The same claim validator can run during honesty review, before delivery.
        return !bound && ['claimStart', 'claimSupport', 'patchConclusion', 'postClaims'].includes(name);
      }
      return true;
    },
    finish({ requestSha256, validation, trace }) {
      const receipt = replay.retain({ ...stages, trace,
        provenance: { ...provenance, requestSha256, publisherReviewActive: stages?.publisherReviewActive },
        validation: bound ? { ...validation, claimGatePassed: validation.claimGatePassed === true } : {} });
      stages = provenance = undefined;
      return receipt;
    },
    observeUnit({ text, kept, ruleIds, publisherSupport }) {
      if (closed || kept !== false) return;
      try {
        if (removed.length >= 128) throw Error();
        removed.push({ text: safeText(text), ruleIds: rules(ruleIds), publisherSupport: scalar(publisherSupport) });
      } catch { closed = true; }
    },
    retain({ pre, filtered, enforced, ruleIds, blockedOrRewrittenClaims, capabilities, provenance, validation, trace }) {
      if (closed || !Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 262_144) return { status: 'WITHHELD' };
      closed = true;
      let bytes;
      try {
        const proof = provenance.clearEvidenceAssessment;
        const stages = Object.fromEntries(Object.entries({ pre, filtered, enforced })
          .map(([name, text]) => [name, { text: safeText(text), sha256: hash(text) }]));
        const retained = Date.now();
        const document = {
          version: 1, retainedAtUtc: new Date(retained).toISOString(), deleteAfterUtc: new Date(retained + 86_400_000).toISOString(),
          stages, ruleIds: rules(ruleIds), removed, blockedOrRewrittenClaims: blockedOrRewrittenClaims.map(safeText),
          capabilities: pick(capabilities, flags),
          provenance: {
            requestSha256: digest(provenance.requestSha256), clearAccepted: proof.decision === 'accept',
            publisherReviewActive: scalar(provenance.publisherReviewActive),
            subjectHash: digest(proof.subjectHash), contextFingerprint: digest(proof.contextFingerprint),
            current: scalar(provenance.current), verifiedAsOf: provenance.verifiedAsOf && new Date(provenance.verifiedAsOf).toISOString(),
            effectivePatch: version(provenance.effectivePatch), effectiveBuild: version(provenance.effectiveBuild),
            platforms: provenance.platforms?.map(safeText), selectedUrlHashes: provenance.selectedUrls.map(hash),
            requiredArticleUrlHash: provenance.requiredArticleUrl && hash(provenance.requiredArticleUrl),
            evidenceRefs: provenance.evidenceRefs?.map(ref => ({ urlHash: hash(ref.url), contentHash: digest(ref.contentHash) }))
          },
          validation: {
            rows: validation.rows?.map(row => pick(row, ['articleCited', 'supportedCount', 'claimCount', 'fix', 'negative', 'unsupported'])),
            patchConclusion: pick(validation.patchConclusion, ['covered', 'negativeCount', 'hasFix']),
            claimGatePassed: scalar(validation.claimGatePassed)
          },
          fingerprints: Object.fromEntries(boundaries.map(name => [name, digest(trace[name]?.sha256)]))
        };
        const json = JSON.stringify(document) + '\n';
        if (sensitiveValues.some(value => value && json.includes(JSON.stringify(value).slice(1, -1)))) return { status: 'WITHHELD' };
        bytes = Buffer.from(json);
        if (bytes.length > maxBytes) return { status: 'WITHHELD' };
        const sha256 = hash(bytes);
        writePrivate(directory, bytes, sha256);
        return { status: 'RETAINED', sha256 };
      } catch {
        return { status: bytes ? 'FAILED' : 'WITHHELD' };
      } finally {
        bytes?.fill(0);
        removed.length = 0;
      }
    }
  };
  return replay;
}
