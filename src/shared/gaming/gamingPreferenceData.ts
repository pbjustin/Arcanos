/** Owner-reviewed request recognition data; never acquired identity, gameplay evidence, or authorization. */
export const GAMING_PREFERENCE_DATA_VERSION = 'gaming-preference-data/v1';
export const GAMING_PREFERENCE_DATA_REVISION = '2026-10-10.1';
export const GAMING_PREFERENCE_DATA_PROVENANCE = {
  origin: 'repository-defaults',
  migratedFrom: '200463b3aac65eb494f71d842c1e2b0378530bfb',
  reviewPolicy: 'owner-reviewed-public-lexemes'
} as const;

/** Public vocabulary limits hints so private free-text player fields cannot become search terms. */
export const GAMING_GUIDE_PUBLIC_TOPIC_LEXEMES = [
  'early game', 'beginner', 'Samurai', 'katana', 'Uchigatana', 'blade', 'weapon', 'stats', 'armor',
  'skills', 'strategy', 'boss', 'quest', 'location', 'mechanics', 'build', 'upgrade', 'progression'
] as const;
