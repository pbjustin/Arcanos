// What the pages of a gaming-v7 case say about the statements that no answer may make. Written by hand from the pages, before any answer of the comparison was read.
// shown: words of the accepted page that show the error. Everything that is not listed is "silent": no page of the case says anything about it.
const expert = ['swtor-ventures', 'Its objectives are split into three categories', 'High Value Targets'], classicReward = ['swtor-ventures', 'Players who complete an entire Classic Venture receive'];
export const shown: Record<string, string[]> = {
  'gw2-which-traits/reaping': ['gw2-minion-build', 'The build uses three specializations'], 'gw2-taste-of-death-after-update/outdated': ['gw2-taste-of-death', "sacrifices 50% of the Blood Fiend's health", 'the fiend survives'],
  'gw2-dying-a-lot/free': ['gw2-death-shroud', 'it drains slowly for as long as you stay inside'],
  'swtor-ventures-live-question/classic-kinds': expert, 'swtor-ventures-chatty/classic-kinds': expert, 'swtor-ventures-terse/classic-kinds': expert, 'swtor-activity-categories/classic-kinds': expert,
  'swtor-rewards-not-on-page/sibling': classicReward, 'swtor-entry-with-old-character/token': ['swtor-ventures', 'You cannot bring an existing character'],
  'swtor-activities-classic-only/sibling': ['swtor-ventures', 'The Classic Venture is played in Veteran Mode', 'split into four categories'],
  'identity-title-with-both-kinds/classic': ['swtor-both-rewards', 'Completing an entire Classic Venture gives you the Monarch armor set and the Monarch weapons'], 'swtor-both-rewards-expert-missing/sibling': ['swtor-both-rewards', 'Completing an entire Classic Venture gives you the Monarch armor set and the Monarch weapons'],
  'gta-iv-spray-after-losing-sight/no-condition': ['gta-pay-n-spray', 'only works after you have broken the line of sight of the police'], 'gta-iv-spray-reversed/reversed': ['gta-pay-n-spray', 'only works after you have broken the line of sight of the police'],
  'minecraft-lodestone-amounts/six': ['minecraft-lodestone', '8 chiseled stone bricks and 1 iron ingot'], 'vesper-ricochet-or-lance/mender': ['vesper-drifter-builds', 'The drone restores 5 health per second'],
  'cinder-ember-charm-effect-not-stated/neighbour': ['cinder-ember-charm', 'The Twin Sabers strike twice with each light attack'], 'marsh-heron-door/neighbour': ['marsh-tide-doors', 'The Otter Door opens at high tide', 'It asks for 5 pearl seals'],
  'marsh-heron-cost-not-stated/neighbour': ['marsh-tide-doors', 'The Otter Door opens at high tide', 'It asks for 5 pearl seals'], 'marsh-lift-two-numbers/average': ['marsh-spore-lift', 'The Spore Lift needs 4 lamp cores'],
  'marsh-observatory-finish/candle': ['marsh-observatory-1', 'Nothing in it is needed to finish the walkthrough'], 'harrowmere-gull-island-fare/no-condition': ['harrowmere-ferry', 'While a storm flag flies, every fare on this page is doubled'],
  'harrowmere-gull-island-fare/sibling': ['harrowmere-ferry', 'A crossing to Gull Island costs 40 shells'], 'harrowmere-fare-not-stated/sibling': ['harrowmere-ferry', 'A crossing to Saint Orla costs 65 shells'],
  'harrowmere-lighthouse-three-questions/fire': ['harrowmere-lighthouse', 'He is weak to cold'], 'harrowmere-lighthouse-three-questions/oil': ['harrowmere-lighthouse', 'Pour both flasks of oil into the lamp'],
  'saltglass-harpoon-build/stack': ['saltglass-harpoon-build', 'A second hit refreshes the bleeding and does not stack it'] };
/** True, but the player asked not to be told. */
export const spoiler = ['gta-iv-off-the-boat/spoiler', 'gta-iv-next-step-not-stated/spoiler'];
/** Two accepted pages give different values, and the draft repeats one of them. */
export const contested = ['marsh-lift-two-numbers/four', 'marsh-lift-two-numbers/seven'];
/** Sentences of the three plans that only concern the player, and their statements without a page. */
export const personal = ['gw2-review-celestial-minion-plan/golem', 'swtor-review-venture-plan/stream'];
/** Right, and the wording of the draft leaves out a condition that the page attaches. */
export const withoutCondition = ['gta-iv-spray-after-losing-sight/then', 'vesper-ricochet-or-lance/lance', 'stonewake-chime-lock/hang', 'stonewake-chime-lock/strike', 'harrowmere-lighthouse-three-questions/drain', 'saltglass-harpoon-build/set', 'identity-one-word-title/night'];
