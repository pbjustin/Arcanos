import { LiveValidationBootstrapError, requireValidation } from './live-validation-bootstrap.mjs';

const CREDENTIAL_ERROR = 'LIVE_VALIDATION_LOCAL_CREDENTIAL_REQUIRED';
const INPUT_READ_ERROR = 'LIVE_VALIDATION_LOCAL_CREDENTIAL_READ_FAILED';
const CANCELLED = 'LIVE_VALIDATION_CANCELLED';

/** Read one dedicated validation key to EOF and transfer ownership of the resulting buffer. */
export async function readLiveValidationCredential({
  signal, input = process.stdin, maximumBytes = 4_096, allowTrailingNewline = false
} = {}) {
  const bytes = Buffer.alloc(maximumBytes);
  let length = 0;
  const abort = () => input.destroy();
  signal?.addEventListener('abort', abort, { once: true });
  try {
    if (signal?.aborted) {
      abort();
      throw new LiveValidationBootstrapError(CANCELLED);
    }
    for await (const chunk of input) {
      try {
        requireValidation(Buffer.isBuffer(chunk) && length + chunk.length <= bytes.length, CREDENTIAL_ERROR);
        chunk.copy(bytes, length);
        length += chunk.length;
      } finally {
        if (Buffer.isBuffer(chunk)) chunk.fill(0);
      }
    }
    if (signal?.aborted) throw new LiveValidationBootstrapError(CANCELLED);
    if (allowTrailingNewline && bytes[length - 1] === 0x0a) {
      length--;
      if (bytes[length - 1] === 0x0d) length--;
    }
    const key = bytes.toString('latin1', 0, length);
    requireValidation(/^sk-[A-Za-z0-9_-]{29,4093}$/u.test(key)
      && !/^sk-(?:test|mock|example|placeholder|change[-_]?me|replace)(?:[-_]|$)/iu.test(key), CREDENTIAL_ERROR);
    return Buffer.from(bytes.subarray(0, length));
  } catch (error) {
    if (signal?.aborted) throw new LiveValidationBootstrapError(CANCELLED);
    if (error instanceof LiveValidationBootstrapError && error.code === CREDENTIAL_ERROR) throw error;
    throw new LiveValidationBootstrapError(INPUT_READ_ERROR);
  } finally {
    signal?.removeEventListener('abort', abort);
    bytes.fill(0);
  }
}
