/**
 * A public page that names things of an invented game and answers no question about them. ARCANOS searches only for names that the
 * game registry or such a page shows to be public.
 */
export function gamingNameList(game: string, names: readonly string[]) {
  return { title: `List of names - ${game} Wiki`, headings: [...names], text: `It is a list. The ${names.join(' and the ')} belong to ${game}.` };
}

/** The same page as a stored record of the workflow. */
export function gamingNamePage(game: string, names: readonly string[]) {
  const { title, headings, text } = gamingNameList(game, names), fetchedAt = new Date().toISOString(), url = 'https://names.example.org/list', sourceId = 'stored-names';
  return { context: '', sourceKnown: true, sources: [{ sourceId, url, title, sourceType: 'supplied', fetchedAt, snippet: '' }],
    evidence: [{ sourceId, publicUrl: url, revisionId: 'stored-names-revision', recordId: 'stored-names-record', recordType: 'guide' as const, headingPath: headings,
      text, lexicalScore: 1, combinedScore: 1, provenance: { fetchedAt } }] };
}
