import { transaction } from '@core/db/query.js';

interface LearningStorageCounts {
  persistedJudgments: number | null;
  trainingCandidates: number | null;
  approvedTrainingExamples: number | null;
}

function readSafeCount(value: string | null | undefined): number | null {
  if (typeof value !== 'string' || !/^\d+$/u.test(value)) return null;
  const count = Number(value);
  return Number.isSafeInteger(count) ? count : null;
}

/** Read retained aggregate rows from existing stores, without repository bootstrap or raw payload reads. */
export async function readLearningStorageCounts(signal?: AbortSignal): Promise<LearningStorageCounts> {
  signal?.throwIfAborted();
  return transaction(async (client) => {
    signal?.throwIfAborted();
    await client.query(`SET TRANSACTION READ ONLY;
      SET LOCAL statement_timeout = '1500ms';
      SET LOCAL lock_timeout = '500ms'`);
    signal?.throwIfAborted();
    const { rows: [readable] } = await client.query<{
      judged: boolean | null;
      candidates: boolean | null;
      approved: boolean | null;
    }>(`SELECT
      has_table_privilege(to_regclass('self_reflections'), 'SELECT') AS judged,
      has_table_privilege(to_regclass('gptoss_training_candidates'), 'SELECT') AS candidates,
      has_table_privilege(to_regclass('gptoss_approved_training_examples'), 'SELECT') AS approved`);

    signal?.throwIfAborted();
    // The optional governance schema may be absent. Only these server-owned SQL fragments reach the database.
    const { rows: [counts] } = await client.query<{
      judged: string | null;
      candidates: string | null;
      approved: string | null;
    }>(`SELECT
      ${readable?.judged ? "(SELECT count(*) FROM self_reflections WHERE category = 'judged-response')" : 'NULL'} AS judged,
      ${readable?.candidates ? '(SELECT count(*) FROM gptoss_training_candidates)' : 'NULL'} AS candidates,
      ${readable?.approved ? '(SELECT count(*) FROM gptoss_approved_training_examples)' : 'NULL'} AS approved`);

    signal?.throwIfAborted();
    return {
      persistedJudgments: readSafeCount(counts?.judged),
      trainingCandidates: readSafeCount(counts?.candidates),
      approvedTrainingExamples: readSafeCount(counts?.approved),
    };
  });
}
