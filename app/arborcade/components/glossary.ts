// Plain-language explanations of game mechanics, shown in tooltips.
// Keyed by the identifier used in game data (status ids, intent kinds, types)
// plus a few UI-only concepts (energy, piles).

import type { ElementType, IntentKind, IntentTarget, StatusId } from "../game";

export interface Keyword {
  name: string;
  description: string;
}

export const TYPE_INFO: Record<ElementType, Keyword> = {
  fire: { name: "Fire", description: "Fire beats Plant and Ice (2x damage) and is weak to Water and Earth (0.5x damage)." },
  plant: { name: "Plant", description: "Plant beats Water and Earth (2x damage) and is weak to Fire and Ice (0.5x damage)." },
  water: { name: "Water", description: "Water beats Fire and Earth (2x damage) and is weak to Plant, Electric and Ice (0.5x damage)." },
  earth: { name: "Earth", description: "Earth beats Fire and Electric (2x damage) and is weak to Plant and Water (0.5x damage)." },
  electric: { name: "Electric", description: "Electric beats Water (2x damage) and is weak to Earth (0.5x damage). Neutral against everything else." },
  ice: { name: "Ice", description: "Ice beats Plant and Water (2x damage) and is weak to Fire (0.5x damage)." },
};

export const STATUS_INFO: Record<StatusId, Keyword> = {
  strength: { name: "Strength", description: "Increases attack damage by this amount." },
  vulnerable: { name: "Vulnerable", description: "Takes 50% more damage from attacks. Wears off over rounds." },
  weak: { name: "Weak", description: "Deals 25% less damage with attacks. Wears off over rounds." },
  poison: {
    name: "Poison",
    description: "Before it acts each round, loses HP equal to its Poison, then Poison decreases by 1. Ignores Block.",
  },
  burn: {
    name: "Burn",
    description: "At the end of each round, loses HP equal to its Burn, then Burn decreases by 1. Ignores Block.",
  },
  frozen: {
    name: "Frozen",
    description: "Skips its attacks (a pet) or its whole move (a monster) while Frozen. Wears off over rounds.",
  },
};

export const MECHANICS: Record<string, Keyword> = {
  block: { name: "Block", description: "Absorbs damage before HP. Pets lose their Block at the start of your turn." },
  energy: { name: "Energy", description: "Spent to play cards. Refills to maximum at the start of each turn." },
  hp: { name: "HP", description: "Hit points. A pet at 0 HP faints and is out of the fight, and you lose a life." },
  lives: {
    name: "Lives",
    description:
      "You start with 10. You lose one whenever a pet faints, and one whenever the monsters' turn starts with no pet on your field. At 0 the run is over. Rest sites recover 6.",
  },
  attack: { name: "Attack", description: "Damage this pet deals when it strikes the front monster at the end of each round. Raised by Strength, lowered by Weak, and doubled or halved by the type matchup." },
  trainer: {
    name: "Trainer",
    description: "That's you. You have no HP: you lose a life when a pet faints or when the monsters act against an empty field.",
  },
  faint: { name: "Faint", description: "A pet at 0 HP leaves the field and its card goes to the fainted pile. It is out of this fight unless a card brings it back." },
  round: {
    name: "Round",
    description: "After you end your turn: your pets attack front to back, then each monster acts, then a new turn begins.",
  },
  guard: { name: "Guard", description: "Front and back attacks aim at this pet first, wherever it stands in the line. Sweeps still hit everyone." },
  retaliate: { name: "Retaliate", description: "Deals damage back to anything that hits it." },
  superEffective: {
    name: "Type matchup",
    description:
      "Fire beats Plant and Ice; Plant beats Water and Earth; Water beats Fire and Earth; Earth beats Fire and Electric; Electric beats Water; Ice beats Plant. Good matchups deal 2x damage, bad ones 0.5x; everything else is 1x.",
  },
  exhaust: { name: "Exhaust", description: "Removed from play for the rest of this combat after being played." },
  draw: { name: "Draw Pile", description: "Cards you will draw. When empty, the discard pile is shuffled in." },
  discard: { name: "Discard Pile", description: "Played cards and unplayed cards go here. Reshuffled when the draw pile runs out." },
  faintedPile: {
    name: "Fainted",
    description:
      "Pets that fainted this combat. They never shuffle back into your draw pile, so they are gone for the rest of the fight unless a card revives them. Your deck is whole again next encounter.",
  },
  exhaustPile: { name: "Exhaust Pile", description: "Cards removed from this combat. They return to your deck next fight." },
  power: { name: "Power", description: "An ongoing effect for the rest of this fight. The card is consumed when played." },
};

export const INTENT_INFO: Record<IntentKind, Keyword> = {
  attack: { name: "Attack", description: "This monster intends to attack for the shown damage." },
  defend: { name: "Defend", description: "This monster intends to gain Block." },
  buff: { name: "Buff", description: "This monster intends to strengthen or heal itself." },
  debuff: { name: "Debuff", description: "This monster intends to weaken your pets or shove your line around." },
  attack_defend: { name: "Attack & Defend", description: "This monster intends to attack and gain Block." },
  attack_debuff: { name: "Attack & Debuff", description: "This monster intends to attack and apply a debuff." },
  attack_buff: { name: "Attack & Buff", description: "This monster intends to attack and strengthen itself." },
  summon: { name: "Summon", description: "This monster intends to call another monster into the fight." },
  unknown: { name: "Unknown", description: "This monster's intent is hidden." },
};

export const TARGET_LABEL: Record<IntentTarget, string> = {
  front: "your front pet",
  back: "your back pet",
  all: "all your pets",
  self: "itself",
  allies: "every monster",
  none: "",
};

/** Tooltip text for the markers that say where a move component lands. */
export const TARGET_INFO: Record<Exclude<IntentTarget, "front" | "none">, Keyword> = {
  self: { name: "On itself", description: "This part of the move applies to the monster using it." },
  allies: { name: "On its allies", description: "This part of the move applies to every monster in the line." },
  back: { name: "On your back pet", description: "This part of the move lands on the pet furthest back in your line." },
  all: { name: "On all your pets", description: "This part of the move lands on every pet in your line." },
};

export const MOVE_INFO: Record<"summon" | "shove", Keyword> = {
  summon: { name: "Summon", description: "Calls another monster into the line, if there is room." },
  shove: { name: "Shove", description: "Pushes your front pet to the back of your line." },
};

/** Keywords that may appear in card text, mapped to their definitions. */
const TEXT_KEYWORDS: [RegExp, Keyword][] = [
  [/\bBlock\b/, MECHANICS.block],
  [/\bStrength\b/, STATUS_INFO.strength],
  [/\bVulnerable\b/, STATUS_INFO.vulnerable],
  [/\bWeak\b/, STATUS_INFO.weak],
  [/\bPoison(ed)?\b/, STATUS_INFO.poison],
  [/\bBurn(ed)?\b/, STATUS_INFO.burn],
  [/\bFrozen\b/, STATUS_INFO.frozen],
  [/\bEnergy\b/, MECHANICS.energy],
  [/\bExhaust\b/, MECHANICS.exhaust],
  [/\bGuard\b/, MECHANICS.guard],
  [/\bfaints?\b/i, MECHANICS.faint],
  [/\bfire damage\b/, TYPE_INFO.fire],
  [/\bplant damage\b/, TYPE_INFO.plant],
  [/\bwater damage\b/, TYPE_INFO.water],
  [/\bearth damage\b/, TYPE_INFO.earth],
  [/\belectric damage\b/, TYPE_INFO.electric],
  [/\bice damage\b/, TYPE_INFO.ice],
];

/** Regex that matches any keyword occurrence, for highlighting in text. */
export const KEYWORD_RE =
  /\b(Block|Strength|Vulnerable|Weak|Poisoned|Poison|Burned|Burn|Frozen|Energy|Exhaust|Guard|Faints?|faints?|fire damage|plant damage|water damage|earth damage|electric damage|ice damage)\b/g;

/** All keywords referenced by a card, in order of first appearance. */
export function keywordsIn(text: string, extra: Keyword[] = []): Keyword[] {
  const found: Keyword[] = [];
  for (const [re, kw] of TEXT_KEYWORDS) {
    if (re.test(text) && !found.includes(kw)) found.push(kw);
  }
  for (const kw of extra) if (!found.includes(kw)) found.push(kw);
  return found;
}
