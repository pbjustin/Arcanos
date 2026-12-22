import type { SemanticCorpusCase } from './gamingSemanticCorpusTypes.js';
import { eldenRingBuildCases } from './semanticCorpus/eldenRingBuild.js';
import { longPageCases } from './semanticCorpus/longPages.js';
import { minecraftCases } from './semanticCorpus/minecraft.js';
import { pathOfExile2Cases } from './semanticCorpus/pathOfExile2.js';
import { printedProcedureCases } from './semanticCorpus/printedProcedures.js';
import { stardewValleyCases } from './semanticCorpus/stardewValley.js';
import { swtorCases } from './semanticCorpus/swtor.js';
import { swtorRegressionCases } from './semanticCorpus/swtorRegression.js';
import { tidalArchiveCases } from './semanticCorpus/tidalArchive.js';
import { wordingRuleCases } from './semanticCorpus/wordingRules.js';

/** Every case of the semantic invariance corpus, in a stable order. */
export const semanticInvarianceCorpus: SemanticCorpusCase[] = [...swtorCases, ...swtorRegressionCases, ...minecraftCases,
  ...pathOfExile2Cases, ...stardewValleyCases, ...tidalArchiveCases, ...eldenRingBuildCases, ...wordingRuleCases, ...printedProcedureCases, ...longPageCases];
