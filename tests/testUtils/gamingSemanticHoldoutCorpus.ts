import type { SemanticCorpusCase } from './gamingSemanticCorpusTypes.js';
import { baldursGate3Holdout } from './semanticHoldout/baldursGate3.js';
import { cinderquaySalvageHoldout } from './semanticHoldout/cinderquaySalvage.js';
import { civilizationViHoldout } from './semanticHoldout/civilizationVi.js';
import { finalFantasyXivHoldout } from './semanticHoldout/finalFantasyXiv.js';
import { hadesHoldout } from './semanticHoldout/hades.js';
import { monsterHunterWorldHoldout } from './semanticHoldout/monsterHunterWorld.js';
import { quillhavenPostHoldout } from './semanticHoldout/quillhavenPost.js';
import { terrariaHoldout } from './semanticHoldout/terraria.js';

/**
 * Independent holdout for Gaming semantic evidence validation.
 *
 * It was authored without reading the backend, its documentation, the
 * development corpus beyond one format example, or any result. See
 * `semanticHoldout/README.md` for the authoring rules.
 */
export const semanticHoldoutCorpus: SemanticCorpusCase[] = [
  ...finalFantasyXivHoldout,
  ...hadesHoldout,
  ...civilizationViHoldout,
  ...terrariaHoldout,
  ...baldursGate3Holdout,
  ...monsterHunterWorldHoldout,
  ...cinderquaySalvageHoldout,
  ...quillhavenPostHoldout
];
