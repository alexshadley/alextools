export * from "./types";
export {
  advanceGame,
  advanceGameWithEvents,
  createGame,
  getLegalActions,
  playBlocker,
  calcDamage,
  typeMultiplier,
  typeAdvantages,
  petAttackStat,
  computeIntent,
  moveParts,
  previewRound,
  type RoundPreview,
  type PreviewHit,
  type IncomingDamage,
  getEvoProgress,
  makePetInstance,
  isDebuff,
  starterPairs,
  isRunOver,
  currentMap,
  currentNode,
  removeBlocker,
  restRecoverAmount,
  TRAINER,
  rarityWeights,
  bumpRarity,
  RARITY_WEIGHTS,
  RARITY_BUMP,
  IllegalActionError,
} from "./engine";
export { AREAS, generateMap, getNode, reachableNodes, NODE_INFO, type AreaDef } from "./map";
export { TRINKETS, TRINKET_IDS, getTrinketDef, sumBonuses } from "./trinkets";
export { CARDS, getCardDef, REWARD_POOL, STARTER_DECKS, EVOLVED_IDS } from "./cards";
export { MONSTERS, getMonsterDef, pickMove, type MonsterDef } from "./monsters";
export { intentText } from "./intentText";
export { ENCOUNTERS, getEncounterDef, BOSSES, AREA_POOLS } from "./encounters";
export { describeState, describeAction, describeCard } from "./describe";
