// Core vocabulary of the game. Everything here is plain JSON so a GameState can
// be cloned, persisted and diffed freely.

// ------------------------------------------------------------------ content

/** The six elements. See `typeMultiplier` in engine.ts for the matchups. */
export type ElementType = "fire" | "plant" | "water" | "earth" | "electric" | "ice";
/** The elemental types a run can be built from: every element. */
export type StarterType = ElementType;
export const STARTER_TYPES: StarterType[] = ["fire", "plant", "water", "earth", "electric", "ice"];
export type CardKind = "pet" | "attack" | "skill" | "power";
export type Rarity = "starter" | "common" | "uncommon" | "rare" | "legendary";
/** Droppable rarities from most to least common; "+1 rarity" means one step along this list. */
export const DROP_RARITIES = ["common", "uncommon", "rare", "legendary"] as const;
export type DropRarity = (typeof DROP_RARITIES)[number];
export type Side = "player" | "monster";

/** What the player must aim a card at when playing it. Pet cards take a slot. */
export type CardTarget = "monster" | "pet" | "slot" | "none";

/**
 * Who an effect applies to, relative to the unit executing it.
 *  - target:    the explicit target (card target / the monster's default victim)
 *  - front/back/all/random: over the opposing line (monsters for the player
 *                side, pets for the monster side)
 *  - self:      the executing pet or monster (nothing, for the trainer)
 *  - allies:    every living unit on the executing side (pets / monsters)
 *  - frontAlly: the front unit on the executing side
 *
 * The trainer is never a target: with no pets on the field, monster attacks
 * find nothing, and you lose a life instead when their turn starts.
 */
export type EffectTarget =
  | "target"
  | "front"
  | "back"
  | "all"
  | "random"
  | "self"
  | "allies"
  | "frontAlly";

/** Frozen: the unit skips its attacks / its move while it lasts; decays like Weak. */
export type StatusId = "strength" | "vulnerable" | "weak" | "poison" | "burn" | "frozen";
export type Statuses = Partial<Record<StatusId, number>>;

export type Condition =
  | { type: "targetHasStatus"; status: StatusId }
  | { type: "selfHasStatus"; status: StatusId }
  | { type: "targetIsType"; element: ElementType };

export type Effect =
  | {
      kind: "damage";
      amount: number;
      times?: number;
      to?: EffectTarget; // default "target"
      strengthMultiplier?: number; // default 1
      /** If set, base damage becomes target's status value × multiplier. */
      perTargetStatus?: { status: StatusId; multiplier: number };
      /** If set, base damage becomes the executing side's front unit's Block × this. Player side only. */
      perFrontAllyBlock?: number;
    }
  | { kind: "block"; amount: number; to?: EffectTarget } // default "self"
  | { kind: "heal"; amount: number; to?: EffectTarget } // default "self"
  | { kind: "maxHp"; amount: number; to?: EffectTarget } // default "self"
  | { kind: "status"; status: StatusId; amount: number; to: EffectTarget }
  | { kind: "draw"; amount: number } // player side only
  | { kind: "energy"; amount: number } // player side only
  | { kind: "loseHp"; amount: number; to?: EffectTarget } // default "self"; ignores block
  | { kind: "petAttack"; to?: EffectTarget } // the targeted pet attacks immediately
  | { kind: "reposition"; to?: EffectTarget; position: "front" | "back" }
  | { kind: "returnToHand"; to?: EffectTarget } // pet goes back to hand
  | { kind: "summon"; monster: string } // monster side only
  /**
   * Bring fainted pet cards back, most recently fainted first. Player side
   * only. "all" empties the fainted pile; `toField` puts the pet straight
   * back in front of the line at full HP instead of into your hand.
   */
  | { kind: "revive"; amount: number | "all"; toField?: boolean }
  | { kind: "conditional"; condition: Condition; then: Effect[]; else?: Effect[] };

export type PetTrigger = "onEnter" | "onAttack" | "onDamaged" | "onFaint" | "endOfRound" | "startOfTurn";

export interface PetPassive {
  /** Who the pet attacks at the end of the round. Default "front". */
  attackPattern?: "front" | "back" | "all";
  attacksTwice?: boolean;
  /** Monsters aim at this pet first, regardless of position. */
  guard?: boolean;
  /** Deal this much damage back to anything that hits it. */
  retaliate?: number;
}

export interface PetAbility {
  name: string;
  description: string;
  triggers?: Partial<Record<PetTrigger, Effect[]>>;
  passive?: PetPassive;
}

export type EvolutionCondition =
  | { kind: "damageDealt"; amount: number }
  | { kind: "roundsSurvived"; amount: number }
  | { kind: "kills"; amount: number }
  | { kind: "typeCardsPlayed"; amount: number };

export interface Evolution {
  condition: EvolutionCondition;
  evolvesTo: string;
}

/** A pet that evolved at the end of the last fight. */
export interface EvolutionRecord {
  cardUid: string;
  fromDefId: string;
  toDefId: string;
}

export interface PetDef {
  hp: number;
  attack: number;
  ability?: PetAbility;
  evolution?: Evolution;
}

export type PowerHook = "turnStart" | "roundEnd" | "petFaint" | "cardPlayed" | "petEnter";

export interface PowerDef {
  /**
   * Effects run (with the trainer as source) when the hook fires. For
   * petEnter the entering pet is the target; otherwise the front monster.
   */
  hooks?: Partial<Record<PowerHook, Effect[]>>;
  /** For the cardPlayed hook: only fire for cards of this type. */
  cardFilter?: ElementType;
  /** Flat attack bonus for pets of a type. */
  attackBonus?: { type: ElementType; amount: number };
}

export interface CardDef {
  id: string;
  name: string;
  kind: CardKind;
  type: ElementType;
  cost: number;
  rarity: Rarity;
  target: CardTarget;
  description: string;
  /** Run when the card is played. For pets, runs after placement with the pet as target. */
  effects: Effect[];
  exhaust?: boolean;
  /** Required for kind "pet". */
  pet?: PetDef;
  /** Required for kind "power". */
  power?: PowerDef;
}

export interface CardInstance {
  uid: string;
  defId: string;
  /** Progress towards this card's evolution, capped at the requirement. The master-deck entry is authoritative. */
  evoProgress?: number;
}

// ------------------------------------------------------------------ run map

/** What happens at a map node. "elite" is a miniboss fight. */
export type NodeKind = "combat" | "elite" | "shop" | "rest" | "chest" | "boss";

export interface MapNode {
  id: string;
  /** 0 is the bottom row where the area starts; the top row holds the boss. */
  row: number;
  col: number;
  kind: NodeKind;
  /** Ids of the nodes in the next row this one leads to. */
  next: string[];
  /**
   * The encounter fought here. Set at generation for the boss; regular fights
   * and minibosses get theirs when the node is entered, so the run can avoid
   * repeats.
   */
  encounterId?: string;
  /** Small visual offset in column / row units so the map looks hand drawn. */
  dx: number;
  dy: number;
}

export interface AreaMap {
  rows: number;
  cols: number;
  nodes: MapNode[];
}

/** Always-on run-wide buffs carried by a trinket. */
export interface TrinketBonuses {
  /** Extra pet slots on the field. */
  fieldSize?: number;
  /** Extra energy every turn. */
  energy?: number;
  /** Extra cards drawn every turn. */
  draw?: number;
  /** Flat attack bonus for every pet. */
  petAttack?: number;
  /** Extra max lives (also gained on pickup). */
  maxLives?: number;
  /** Block a pet gets when it enters the field. */
  petEnterBlock?: number;
  /** Extra max HP for every pet. */
  petHp?: number;
  /** Damage every pet deals back to anything that hits it. */
  petRetaliate?: number;
  /** Extra evolution progress per point earned (1 = twice as fast). */
  evoSpeed?: number;
  /** Extra gold from every won fight. */
  fightGold?: number;
  /** Extra lives a rest site recovers. */
  restLives?: number;
  /** Extra card choices after a won fight. */
  rewardChoices?: number;
}

export interface TrinketDef {
  id: string;
  name: string;
  description: string;
  /** Base shop price. */
  price: number;
  bonuses: TrinketBonuses;
}

export interface ShopState {
  cards: { defId: string; price: number }[];
  trinkets: { id: string; price: number }[];
}

export interface ChestState {
  gold: number;
  trinketId: string | null;
}

/** What a won fight pays out. Choices become null once resolved or skipped. */
export interface RewardState {
  gold: number;
  cards: string[] | null;
  trinkets: string[] | null;
}

// ---------------------------------------------------------------- combat

/** A unit with HP on the field: a pet or a monster. */
export interface Combatant {
  id: string;
  kind: "pet" | "monster";
  side: Side;
  name: string;
  type: ElementType;
  hp: number;
  maxHp: number;
  block: number;
  statuses: Statuses;
}

/**
 * You. The trainer plays cards (and is the source of their effects) but has no
 * HP, Block or statuses and never stands on the field: the run's `lives` are
 * what you lose instead.
 */
export interface Trainer {
  id: string;
  kind: "trainer";
  side: "player";
  name: string;
  type: null;
}

/** Anything that can execute an effect. */
export type Unit = Combatant | Trainer;

export interface PetInstance extends Combatant {
  kind: "pet";
  side: "player";
  type: ElementType;
  /** Same as `id`; links the field instance to its deck card. */
  cardUid: string;
  defId: string;
  attack: number;
}

export type IntentKind =
  | "attack"
  | "defend"
  | "buff"
  | "debuff"
  | "attack_defend"
  | "attack_debuff"
  | "attack_buff"
  | "summon"
  | "unknown";

/**
 * Who a move component lands on, from the player's point of view.
 *  - front/back/all: over the player's line (nothing, if the line is empty)
 *  - self: the monster itself; allies: the monster line
 */
export type IntentTarget = "front" | "back" | "all" | "self" | "allies" | "none";

/** Monster moves have no names: they are identified by id and shown as symbols. */
export interface MonsterMove {
  id: string;
  effects: Effect[];
  /** Relative chance of being picked. Default 1. */
  weight?: number;
}

/** One visible component of a monster move, in execution order. */
export type IntentPart =
  | {
      kind: "damage";
      /** Per hit, against the previewed victim. */
      amount: number;
      /** Per hit without the type multiplier: what the move itself hits for. */
      base: number;
      hits: number;
      /** Type multiplier against the previewed victim (2, 1 or 0.5). */
      effectiveness: number;
      target: IntentTarget;
    }
  | { kind: "block"; amount: number; target: IntentTarget }
  | { kind: "heal"; amount: number; target: IntentTarget }
  | { kind: "status"; status: StatusId; amount: number; target: IntentTarget }
  | { kind: "shove"; target: IntentTarget }
  | { kind: "summon"; monster: string };

export interface Intent {
  kind: IntentKind;
  /** Damage per hit of the first attack component, against whoever stands in its way. */
  damage?: number;
  hits?: number;
  /** Type multiplier of that attack against the previewed target (2, 1 or 0.5). */
  effectiveness?: number;
  /** Where the first attack (or, failing that, the first debuff) lands. */
  target: IntentTarget;
  /** Everything the move does, for display. Nothing is hidden. */
  parts: IntentPart[];
}

export interface Monster extends Combatant {
  kind: "monster";
  side: "monster";
  type: ElementType;
  defId: string;
  move: MonsterMove;
  intent: Intent;
  /** Ids of moves used so far, oldest first. */
  moveHistory: string[];
}

export interface CombatState {
  /** 1-based round number. */
  turn: number;
  energy: number;
  maxEnergy: number;
  /** Pet slots this fight (FIELD_SIZE plus trinkets). */
  fieldSize: number;
  /** Trinket bonuses in force this fight, summed. */
  bonuses: TrinketBonuses;
  hand: CardInstance[];
  drawPile: CardInstance[];
  discardPile: CardInstance[];
  exhaustPile: CardInstance[];
  /**
   * Pets that fainted this combat, oldest first. These cards are out of the
   * fight: they never shuffle back into the draw pile. Only a revive effect
   * gets them back.
   */
  faintedPile: CardInstance[];
  /** Front to back. At most `fieldSize`. */
  pets: PetInstance[];
  /** Front to back. Dead monsters stay at hp 0 so ids remain stable. */
  monsters: Monster[];
  nextMonsterIndex: number;
  /** Active power cards by def id → count. */
  powers: Record<string, number>;
  cardsPlayedThisTurn: number;
  encounterName: string;
}

/**
 * "setup" is the pre-run screen where the player picks two starter types.
 * "map" is the area map between nodes; the rest follow the node kinds.
 */
export type Phase = "setup" | "map" | "combat" | "reward" | "shop" | "rest" | "chest" | "victory" | "defeat";

export interface GameState {
  version: number;
  seed: number;
  /** Current RNG state; advances as random numbers are drawn. */
  rng: number;
  phase: Phase;
  /** 0-based index of the current area. */
  area: number;
  /** One map per area, all rolled at the start of the run. */
  maps: AreaMap[];
  /** Node the player stands on in the current area; null before the first pick. */
  position: string | null;
  /** Node ids visited in the current area, in order. */
  visited: string[];
  /** Encounter ids fought so far this run; new fights avoid these. */
  usedEncounters: string[];
  /** Number of fights started so far this run. */
  fights: number;
  /**
   * Lives left. One is lost whenever a pet faints and whenever the monsters'
   * turn starts with no pet on the field; at 0 the run is over. Rest sites
   * recover some.
   */
  lives: number;
  maxLives: number;
  gold: number;
  /** Trinket ids owned, in pickup order. Each trinket can be held once. */
  trinkets: string[];
  /** The two starter types chosen in setup; empty until then. */
  starters: StarterType[];
  /** The master deck. Cards in combat are copies referencing these uids. */
  deck: CardInstance[];
  combat: CombatState | null;
  reward: RewardState | null;
  shop: ShopState | null;
  chest: ChestState | null;
  /** Evolutions resolved when the last fight was won; cleared when the next node is entered. */
  evolutions: EvolutionRecord[];
  nextUid: number;
  log: string[];
  actionCount: number;
}

export type PlayerAction =
  | { type: "chooseStarters"; types: [StarterType, StarterType] }
  | { type: "chooseNode"; nodeId: string }
  | { type: "playCard"; cardUid: string; targetId?: string; slot?: number }
  | { type: "endTurn" }
  | { type: "chooseReward"; cardDefId: string }
  | { type: "skipReward" }
  | { type: "chooseTrinket"; trinketId: string }
  | { type: "skipTrinket" }
  | { type: "buyCard"; cardDefId: string }
  | { type: "buyTrinket"; trinketId: string }
  | { type: "leaveShop" }
  | { type: "restRecover" }
  | { type: "restRemove"; cardUid: string }
  | { type: "takeLoot" };

export const SAVE_VERSION = 11;
export const NUM_AREAS = 3;
/** Rows per area map, boss row included: a path is ten nodes from bottom to top. */
export const MAP_ROWS = 10;
export const MAP_COLS = 7;
export const STARTING_LIVES = 10;
export const STARTING_GOLD = 50;
/** Lives a rest site recovers. */
export const REST_LIVES = 6;
export const BASE_ENERGY = 3;
export const HAND_SIZE = 5;
export const MAX_HAND_SIZE = 10;
export const FIELD_SIZE = 3;
export const MAX_MONSTERS = 5;
export const MAX_LOG = 300;
export const TRAINER_ID = "trainer";

// ---------------------------------------------------------------- events

/** Ordered events produced while resolving an action, for presentation. */
export type GameEvent =
  | { type: "log"; text: string }
  | {
      type: "cardPlayed";
      cardUid: string;
      defId: string;
      kind: CardKind;
      targetId?: string;
      slot?: number;
      energy: number;
    }
  | { type: "petEnter"; pet: PetInstance; slot: number; order: string[] }
  | { type: "petFaint"; petId: string; order: string[] }
  | { type: "revive"; cardUid: string; defId: string; toHand: boolean }
  | { type: "petAttack"; petId: string; targetIds: string[] }
  | {
      type: "hit";
      sourceId: string;
      targetId: string;
      amount: number;
      blocked: number;
      hp: number;
      block: number;
      effectiveness?: number;
      indirect?: boolean;
    }
  | { type: "hpLoss"; who: string; amount: number; hp: number }
  | { type: "lifeLost"; lives: number; reason: "faint" | "emptyField" }
  | { type: "heal"; who: string; amount: number; hp: number; maxHp: number }
  | { type: "block"; who: string; amount: number; block: number }
  | { type: "status"; who: string; status: StatusId; amount: number; value: number }
  | { type: "death"; who: string }
  | { type: "reposition"; side: Side; order: string[] }
  | { type: "returnToHand"; petId: string; order: string[] }
  | { type: "summon"; monster: Monster; order: string[] }
  | { type: "evolve"; cardUid: string; fromDefId: string; toDefId: string }
  | { type: "evoProgress"; cardUid: string; progress: number; needed: number }
  | { type: "monsterMove"; monsterId: string; kind: IntentKind; target: IntentTarget }
  | { type: "phase"; phase: "pets" | "monsters" }
  | { type: "turnEnd" }
  | { type: "turnStart"; turn: number; energy: number }
  | { type: "draw"; cardUids: string[] }
  | { type: "energy"; amount: number; energy: number }
  | { type: "exhaust"; cardUid: string }
  | { type: "shuffle" };
