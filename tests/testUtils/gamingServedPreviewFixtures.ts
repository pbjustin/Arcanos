import { jest } from '@jest/globals';

/** The modules whose fixtures a served guide request runs one after the other, with the functions that it calls. */
const SERVED_FIXTURES = {
  gamingArchivePreviewFixture: ['runGamingArchiveGroundingPreview'],
  gamingGuideResponsePreviewFixture: ['runGamingGuideResponsePreview'],
  gamingDocumentIngestionPreviewFixture: ['runGamingDocumentIngestionPreview'],
  gamingDurableRagPreviewFixture: ['runGamingDurableRagPreview', 'runGamingLargeSourcePreview'],
  gamingHybridKnowledgePreviewFixture: ['runGamingHybridKnowledgePreview'],
  gamingLiveSourceValidationPreviewFixture: ['runGamingLiveSourceValidationPreview'],
  gamingClearPreviewFixture: ['runGamingClearPreview', 'runGamingScopedSecurityPreview'],
  gamingSourceAcquisitionPreviewFixture: ['runGamingSourceAcquisitionPreview']
} as const;

/** The report of the first run for every later one. A run that throws leaves none. */
function once(run: () => unknown): () => unknown {
  let report: { value: unknown } | undefined;
  return () => (report ??= { value: run() }).value;
}

/**
 * Run the fixtures that stand before the one under test only once for a suite.
 * A served guide request runs all of them, which takes seconds with coverage, and
 * a suite repeats that request for every way in which its own fixture can fail.
 * The others are fixed and nothing changes them, so the first request of a suite
 * runs them and a later one gets the same reports. Call this after the suite has
 * registered its own mocks and before it imports the application.
 */
export async function runEarlierPreviewFixturesOnce(own: string): Promise<void> {
  for (const [name, functions] of Object.entries(SERVED_FIXTURES)) {
    if (name === own) break;
    const path = `../../src/shared/gaming/${name}.js`;
    const actual = await import(path);
    const remembered = Object.fromEntries(functions.map(key => [key, once(actual[key])]));
    jest.unstable_mockModule(path, () => ({ ...actual, ...remembered }));
  }
}
