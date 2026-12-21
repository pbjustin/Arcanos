import { randomInt } from 'node:crypto';
import { getRequestAbortSignal } from '@arcanos/runtime';
import { IdempotencyKeyConflictError } from '@core/db/repositories/jobRepository.js';
import {
  CORE_MEMORY_READ_SCOPE, CORE_MEMORY_WRITE_SCOPE, CORE_MCP_PATH,
  coreMcpToolScope, isCoreMcpInput, isCoreMcpToolName, type CoreMcpInputs, type CoreMcpToolName,
} from '@shared/chatgpt/coreMcpContract.js';
import { CORE_GPT_ID } from '@shared/chatgpt/coreJob.js';
import { inspectChatGptCoreDiagnostics } from '@services/chatgptCoreDiagnostics.js';
import { inspectChatGptCoreProductivity } from '@services/chatgptCoreProductivity.js';
import { enqueueCoreQuery, getCoreJobResult } from '@services/chatgptCoreJobs.js';
import {
  appendCoreNote, findCoreNote, readCoreSession, startCoreSession,
} from '@services/chatgptCoreSession.js';
import { resolveCoreStorageKey } from '@services/chatgptCoreStorage.js';
import { sanitizeCoreText } from '@services/chatgptCorePrivacy.js';
import {
  buildConfirmationRequestFingerprintHash, createConfirmationChallenge, getChallengeTtlMs, verifyConfirmationChallenge,
} from '@transport/http/middleware/confirmationChallengeStore.js';
import type { ChatGptPrincipal } from './auth.js';
import {
  CHATGPT_FRONTEND, corePrincipalActorKey, corePrincipalFrontend, hasCorePermission, isCoreToolAvailableForFrontend,
} from './coreAuth.js';

const errorMessages = {
  CORE_APPROVAL_DECLINED: 'The owner did not approve this note. Core did not save it.',
  CORE_APPROVAL_EXPIRED: 'This approval expired, was already used, or belongs to another request. Repeat the same request to check the note or ask again.',
  CORE_APPROVAL_UNANSWERED: 'The owner did not answer the approval form. Core did not save the note.',
  CORE_APPROVAL_UNAVAILABLE: 'This app cannot show the approval form that a save needs. Core did not save the note.',
  CORE_CONFIRMATION_REQUIRED: 'Confirm this exact Core memory save, then return the issued confirmation token.',
  CORE_IDEMPOTENCY_CONFLICT: 'This idempotency key already identifies a different request.',
  CORE_INPUT_INVALID: 'The Core request is invalid.',
  CORE_MEMORY_LIMIT_REACHED: 'This Core session has reached its saved-note limit.',
  CORE_NOTE_TOO_LONG: 'The approval form cannot show this whole note. Shorten it or save it in parts.',
  CORE_PERMISSION_DENIED: 'The requested Core permission is required.',
  CORE_PRODUCTIVITY_UNAVAILABLE: 'Core productivity reads are unavailable.',
  CORE_SENSITIVE_INPUT: 'Remove credential-shaped data from the request and try again.',
  CORE_SESSION_NOT_FOUND: 'The Core session is unavailable.',
  CORE_STORAGE_UNAVAILABLE: 'Core storage is unavailable.',
  CORE_UNAVAILABLE: 'The Core operation could not be completed.',
} as const;

type CoreErrorCode = keyof typeof errorMessages;

/**
 * What the owner answered in the frontend's own form. The frontend sends it beside the tool arguments. A model
 * writes only the arguments, so it can neither read nor produce an approval.
 */
export interface CoreApproval {
  /** Whether this call can show a form. */
  readonly canAsk: boolean;
  readonly challengeId?: string;
  readonly answer?: 'approved' | 'declined' | 'unanswered';
}

/** The question for the owner, and the challenge that only the app returns with the answer. */
export interface CoreApprovalRequest {
  readonly ok: false;
  readonly approvalRequest: { readonly message: string; readonly challengeId: string };
}

/** Apps may cut a longer form message, and the owner has to see the whole note. */
const MAX_APPROVAL_MESSAGE_LENGTH = 4_000;
/** An app may return an answer up to four minutes after Core asked. */
const APPROVAL_TTL_MS = 5 * 60_000;
/**
 * Complete emoji stay as they are. Everything else that a person could miss gets a name in square brackets: breaks
 * and extra spaces, which apps collapse, long stacks of accents, characters that are invisible, blank, overlaying or
 * enclosing, and a literal bracket that would read as a name.
 */
const emojiOrUnseen = new RegExp(String.raw`(\p{RGI_Emoji})| {2,}|\p{Mn}{5,}`
  + String.raw`|\[(?=\[\]|line break\]|carriage return\]|tab\]|\d+ spaces\]|U\+[\dA-F]{4,6}\])`
  + String.raw`|[[\p{Default_Ignorable_Code_Point}\p{C}\p{Z}\p{Me}\u0334-\u0338\u1CD4\u1CE2-\u1CE8\u20D2\u20D3\u20D8-\u20DA`
  + String.raw`\u20E5\u20E6\u20EA\u20EB\u2800\u{10A39}\u{13441}\u{13442}\u{16AF0}-\u{16AF4}\u{16FE4}\u{1BC9E}\u{1D159}\u{1D167}-\u{1D169}]--[ ]]`, 'gv');
/** Right-to-left scripts, beside which an app can show neighbouring text in another order. */
const rightToLeft = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u;
/** Letters only, so that a mark keeps its place beside right-to-left text. */
const MARK_LETTERS = 'BCDFGHJKMNPQRSTVWXZ';
/** Six letters, so that even a note full of look-alike letters is unlikely to contain one that reads as the mark. */
const MARK_LENGTH = 6;
const unicodeName = (character: string) => `[U+${character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}]`;
/** Latin letters with no ASCII base that look like no other letter. Eth's capital is left out because it is Đ's twin. */
const OTHER_LATIN_LETTERS = 'ßẞæÆøØœŒþÞðđĐħĦłŁŋŊ';
/**
 * Alphabets whose letters a reader cannot take for Latin ones, and the letters that give a word away as one of them.
 * In Cyrillic and Greek, many letters look like Latin letters, digits or small capitals, so only letters that look like
 * none of them count. Words without one, such as в or Привет, therefore get names. Japanese and Korean text mixes Han
 * characters with its own.
 */
const foreignAlphabets: readonly (readonly [alphabet: string, giveaways?: string])[] = [
  ...['Arabic', 'Hebrew', 'Syriac', 'Thaana', 'Devanagari', 'Bengali', 'Gurmukhi', 'Gujarati', 'Oriya', 'Tamil', 'Telugu',
    'Kannada', 'Malayalam', 'Sinhala', 'Thai', 'Lao', 'Tibetan', 'Myanmar', 'Khmer', 'Georgian', 'Ethiopic']
    .map(script => [`\\p{scx=${script}}`] as const),
  [String.raw`\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}\p{scx=Bopomofo}`],
  [String.raw`\p{scx=Cyrillic}`, 'ДЛФЦЫЭЮдлфцыэю'],
  [String.raw`\p{scx=Greek}`, 'ΔΘΛΞΣΦΨΩζθλξφψ'],
];
const foreignWords = foreignAlphabets.map(([alphabet, giveaways = `[${alphabet}]&&\\p{L}`]) => ({
  alphabet: new RegExp(String.raw`^[${alphabet}\p{M}\d]+$`, 'v'), giveaway: new RegExp(`[${giveaways}]`, 'v'),
}));
/**
 * Letters, digits and symbols that a form can show as they are, but that a reader could take for a letter of a mark.
 * Keys are in the form that `readAsMarkLetters` compares.
 */
const markLookAlikes = new Map(Object.entries({
  B: 'ßẞВвЬьЪъΒβ8₿', C: 'СсҪҫϹϲς¢₵', D: 'ĐđðԀԁ', F: 'ҒғϜϝ₣', G: 'ԌԍБб6₲', H: 'ĦħНнҢңҺһΗ', J: 'ЈјϳͿ',
  K: 'КкҚқҜҝҞҟҠҡӃӄΚκϰ₭', M: 'МмӍӎΜϺϻ', N: 'ŊŋПпИиΝη₦', P: 'ÞþРрҎҏΡρϱ₱₽', Q: 'ԚԛϘϙ', R: 'ЯяГг℞℟', S: 'Ѕѕ5$',
  T: 'ТтҬҭΤτ₮₸', V: 'Ѵѵν∨√', W: 'ԜԝШшЩщѠѡω₩', X: 'ХхҲҳӼӽӾӿЖжΧχ×⨯✕✗', Z: 'Ζ2',
}).flatMap(([letter, lookAlikes]) => [...lookAlikes.normalize('NFKD')].map(character => [character, letter])));
/** Negative circled and negative squared capitals and regional indicators, which have no decomposition, in A to Z order. */
const enclosedCapitals = [0x1F150, 0x1F170, 0x1F1E6];

function nameUnseen(part: string, emoji?: string): string {
  if (emoji) return emoji;
  if (part === '\n') return '[line break]';
  if (part === '\r') return '[carriage return]';
  if (part === '\t') return '[tab]';
  if (part === '[') return '[[]';
  if (part.startsWith(' ')) return `[${part.length} spaces]`;
  return [...part].map(unicodeName).join('');
}

/** A Latin letter or digit that reads as itself: ASCII, an ASCII letter with accents, or one of the other Latin letters. */
function isPlainLatin(character: string): boolean {
  return /^[\dA-Za-z]$/u.test(character) || OTHER_LATIN_LETTERS.includes(character)
    || (character.normalize('NFC') === character && /^[A-Za-z]\p{M}+$/u.test(character.normalize('NFD')));
}

/**
 * Name every letter or number of a word that could pass for another, such as a Cyrillic а among Latin letters. A word
 * entirely in one other alphabet keeps its letters if one of them gives it away, as the Д does in Дом. A mark on i or j
 * can take the place of its dot, so it gets a name unless the two make one letter, as in í.
 */
function nameLookAlikes(word: string): string {
  const foreign = !/[A-Za-z]/u.test(word)
    && foreignWords.some(({ alphabet, giveaway }) => alphabet.test(word) && giveaway.test(word));
  return word.replace(/([\p{L}\p{N}])(\p{M}*)/gu, (letter: string, character: string, marks: string) =>
    (foreign || isPlainLatin(character) ? character : unicodeName(character))
    + (/\p{Soft_Dotted}/u.test(character) && [...letter.normalize('NFC')].length > 1 ? [...marks].map(unicodeName).join('') : marks));
}

/** What the owner reads. Each part that a person could miss or mistake for something else gets a name. */
function showNote(text: string): string {
  const nameWords = (part: string) => part.replace(/[\p{L}\p{M}\p{N}]+/gu, nameLookAlikes);
  let shown = '';
  let end = 0;
  for (const match of text.matchAll(emojiOrUnseen)) {
    shown += nameWords(text.slice(end, match.index)) + nameUnseen(match[0], match[1]);
    end = match.index + match[0].length;
  }
  return shown + nameWords(text.slice(end));
}

/** Read the form as letters only, as a quick reader could: without accents, and with look-alikes read as letters. */
function readAsMarkLetters(shown: string): string {
  return [...shown.normalize('NFKD').replace(/\p{M}/gu, '')].map(character => {
    const point = character.codePointAt(0)!;
    const first = enclosedCapitals.find(start => point >= start && point < start + 26);
    return first === undefined ? markLookAlikes.get(character) ?? character.toUpperCase() : String.fromCodePoint(0x41 + point - first);
  }).join('');
}

/** Core picks the mark after it knows what the owner will read, so the form cannot seem to contain it and end early. */
function chooseMark(shown: string): string {
  const read = readAsMarkLetters(shown);
  let mark: string;
  do {
    mark = Array.from({ length: MARK_LENGTH }, () => MARK_LETTERS[randomInt(MARK_LETTERS.length)]).join('');
  } while (read.includes(mark));
  return mark;
}

/** Ask about the exact note. Its length, the rules for reading it and its marks come before it. */
function approvalMessage(text: string): string {
  const shown = showNote(text);
  const length = [...text].length;
  const mark = chooseMark(shown);
  return `Save this whole note to ARCANOS Core, exactly as written? It has ${length} ${length === 1 ? 'character' : 'characters'}`
    + ` and is everything between the two ${mark} marks.`
    + (shown === text ? '' : ' Square brackets name characters that you could miss or mistake for others, such as a line break.')
    + (rightToLeft.test(text) ? ' Right-to-left text can appear in another order.' : '')
    + ` ${mark} ${shown} ${mark}`;
}

function failure(code: CoreErrorCode) {
  return { ok: false as const, error: { code, message: errorMessages[code] } };
}

function checkInputText(value: string, key: Buffer): string {
  const text = value.trim();
  if (!text || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(text)) {
    throw new Error('CORE_INPUT_INVALID');
  }
  if (sanitizeCoreText(text, key) !== text) throw new Error('CORE_SENSITIVE_INPUT');
  return text;
}

/**
 * Models choose idempotency keys, so two frontends can choose the same one. The verified frontend keeps their
 * sessions, jobs and saves apart. ChatGPT keys keep the form that its stored records already use.
 */
function separateFrontendKeys<Input extends object>(frontend: string, input: Input): Input {
  return frontend !== CHATGPT_FRONTEND && 'idempotencyKey' in input
    ? { ...input, idempotencyKey: `${frontend}/${input.idempotencyKey}` } : input;
}

async function saveConfirmedNote(
  key: Buffer, owner: string, input: CoreMcpInputs['writeCoreMemory'], approval?: CoreApproval,
) {
  const { idempotencyKey, sessionId, confirmationToken } = input;
  const text = checkInputText(input.text, key);
  const session = await readCoreSession(key, owner, sessionId);
  if (!session) return failure('CORE_SESSION_NOT_FOUND');
  const prior = findCoreNote(session, idempotencyKey);
  if (prior) {
    return prior.text === text ? { ok: true as const, sessionId } : failure('CORE_IDEMPOTENCY_CONFLICT');
  }

  const confirmationPath = `${CORE_MCP_PATH}/writeCoreMemory`;
  const fingerprint = buildConfirmationRequestFingerprintHash({ sessionId, text, idempotencyKey });
  const binding = { actorKey: owner, principalId: owner, workspaceId: CORE_GPT_ID };
  const isConfirmed = (token?: string) =>
    Boolean(token && verifyConfirmationChallenge(token, 'POST', confirmationPath, fingerprint, binding));
  if (approval?.answer) {
    // Every answer spends its challenge, so a refusal cannot become an approval later.
    const confirmed = isConfirmed(approval.challengeId);
    if (approval.answer === 'declined') return failure('CORE_APPROVAL_DECLINED');
    if (approval.answer === 'unanswered') return failure('CORE_APPROVAL_UNANSWERED');
    if (!confirmed) return failure('CORE_APPROVAL_EXPIRED');
  } else if (approval) {
    if (!approval.canAsk) return failure('CORE_APPROVAL_UNAVAILABLE');
    const message = approvalMessage(text);
    if (message.length > MAX_APPROVAL_MESSAGE_LENGTH) return failure('CORE_NOTE_TOO_LONG');
    const challenge = createConfirmationChallenge(
      'POST', confirmationPath, CORE_GPT_ID, fingerprint, binding, Math.max(getChallengeTtlMs(), APPROVAL_TTL_MS));
    const request: CoreApprovalRequest = { ok: false, approvalRequest: { message, challengeId: challenge.id } };
    return request;
  } else if (!isConfirmed(confirmationToken)) {
    const challenge = createConfirmationChallenge('POST', confirmationPath, CORE_GPT_ID, fingerprint, binding);
    return {
      ...failure('CORE_CONFIRMATION_REQUIRED'),
      confirmationToken: challenge.id,
      confirmationExpiresAt: new Date(challenge.expiresAt).toISOString(),
    };
  }
  return await appendCoreNote(key, owner, sessionId, idempotencyKey, text)
    ? { ok: true as const, sessionId } : failure('CORE_SESSION_NOT_FOUND');
}

/** Execute only the authorized, fixed Core tools admitted by the dedicated OAuth verifier. */
export async function executeCoreMcp(
  principal: ChatGptPrincipal, name: CoreMcpToolName, rawInput: unknown,
  { requestId, approval }: { requestId?: string; traceId?: string; approval?: CoreApproval } = {},
) {
  if (!isCoreMcpToolName(name) || !hasCorePermission(principal, coreMcpToolScope(name))) {
    return failure('CORE_PERMISSION_DENIED');
  }
  const frontend = corePrincipalFrontend(principal);
  if (!isCoreToolAvailableForFrontend(frontend, name, approval !== undefined)) return failure('CORE_PERMISSION_DENIED');
  if (!isCoreMcpInput(name, rawInput) || (frontend !== CHATGPT_FRONTEND && 'confirmationToken' in rawInput)) {
    return failure('CORE_INPUT_INVALID');
  }
  const input = separateFrontendKeys(frontend, rawInput);
  getRequestAbortSignal()?.throwIfAborted();
  const owner = corePrincipalActorKey(principal);
  const canReadSession = () => hasCorePermission(principal, CORE_MEMORY_READ_SCOPE);
  try {
    if (name === 'inspectCoreDiagnostics') {
      const args = input as CoreMcpInputs['inspectCoreDiagnostics'];
      return { ok: true as const, ...await inspectChatGptCoreDiagnostics(args.area) };
    }
    if (name === 'readCoreProductivity') {
      const args = input as CoreMcpInputs['readCoreProductivity'];
      const result = await inspectChatGptCoreProductivity(args.view, owner);
      return result ? { ok: true as const, ...result } : failure('CORE_PRODUCTIVITY_UNAVAILABLE');
    }

    const key = resolveCoreStorageKey();
    switch (name) {
      case 'coreAsk': {
        const args = input as CoreMcpInputs['coreAsk'];
        if (args.sessionId && (!canReadSession() || !hasCorePermission(principal, CORE_MEMORY_WRITE_SCOPE))) {
          return failure('CORE_PERMISSION_DENIED');
        }
        const prompt = checkInputText(args.prompt, key);
        if (args.sessionId && !await readCoreSession(key, owner, args.sessionId)) {
          return failure('CORE_SESSION_NOT_FOUND');
        }
        const jobId = await enqueueCoreQuery(key, owner, { ...args, prompt }, requestId);
        return await getCoreJobResult(key, owner, jobId, canReadSession, true);
      }
      case 'getCoreJobResult': {
        const { jobId } = input as CoreMcpInputs['getCoreJobResult'];
        return await getCoreJobResult(key, owner, jobId, canReadSession);
      }
      case 'startCoreSession': {
        const { idempotencyKey } = input as CoreMcpInputs['startCoreSession'];
        return { ok: true as const, sessionId: await startCoreSession(key, owner, idempotencyKey) };
      }
      case 'readCoreMemory': {
        const { sessionId } = input as CoreMcpInputs['readCoreMemory'];
        const session = await readCoreSession(key, owner, sessionId);
        return session
          ? { ok: true as const, sessionId, notes: session.notes.map(note => note.text) }
          : failure('CORE_SESSION_NOT_FOUND');
      }
      case 'writeCoreMemory':
        return await saveConfirmedNote(key, owner, input as CoreMcpInputs['writeCoreMemory'],
          frontend === CHATGPT_FRONTEND ? undefined : approval);
    }
  } catch (error) {
    getRequestAbortSignal()?.throwIfAborted();
    if (error instanceof IdempotencyKeyConflictError) return failure('CORE_IDEMPOTENCY_CONFLICT');
    if (error instanceof Error && Object.hasOwn(errorMessages, error.message)) {
      return failure(error.message as CoreErrorCode);
    }
    return failure('CORE_UNAVAILABLE');
  }
}
