// The game engine. `advanceGame` is the single entry point: it takes a game
// state and a player action and returns the next game state without mutating
// its input. All randomness flows through the RNG state stored on GameState,
// so a (seed, action list) pair always replays to the same result.
//
// Run model: three areas, each a branching map of nodes (fights, minibosses,
// shops, rest sites, chests, a boss). Combat model: the trainer plays cards.
// Pet cards put a creature in a line of up to `fieldSize` pets; at the end of
// each round every pet attacks the front monster, then every monster acts
// against the front pet. The trainer has no HP: the run has a pool of lives,
// and one is lost whenever a pet faints or the monsters' turn starts with an
// empty field.

import { getCardDef, REWARD_POOL, STARTER_DECKS } from "./cards";
import { BOSSES, getEncounterDef, rollEncounter } from "./encounters";
import { AREAS, generateMap, getNode, reachableNodes } from "./map";
import { getMonsterDef, pickMove } from "./monsters";
import { intentText } from "./intentText";
import { Rng, seedToState } from "./rng";
import { getTrinketDef, sumBonuses, TRINKET_IDS } from "./trinkets";
import {
  BASE_ENERGY,
  DROP_RARITIES,
  FIELD_SIZE,
  HAND_SIZE,
  MAX_HAND_SIZE,
  MAX_LOG,
  MAX_MONSTERS,
  NUM_AREAS,
  REST_LIVES,
  SAVE_VERSION,
  STARTER_TYPES,
  STARTING_GOLD,
  STARTING_LIVES,
  TRAINER_ID,
  type CardDef,
  type CardInstance,
  type ChestState,
  type Combatant,
  type CombatState,
  type Condition,
  type DropRarity,
  type Effect,
  type EffectTarget,
  type ElementType,
  type EvolutionCondition,
  type GameEvent,
  type GameState,
  type Intent,
  type IntentPart,
  type AreaMap,
  type IntentTarget,
  type MapNode,
  type MonsterMove,
  type Monster,
  type NodeKind,
  type PetInstance,
  type PetPassive,
  type PetTrigger,
  type PlayerAction,
  type PowerHook,
  type ShopState,
  type Side,
  type StarterType,
  type StatusId,
  type Trainer,
  type Unit,
} from "./types";

export class IllegalActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IllegalActionError";
  }
}

interface Ctx {
  s: GameState;
  rng: Rng;
  events: GameEvent[];
}

/** The player, as the source of card and power effects. */
export const TRAINER: Trainer = { id: TRAINER_ID, kind: "trainer", side: "player", name: "You", type: null };

interface EffectCtx {
  /** Who is executing the effect: the trainer, a pet (ability) or a monster. */
  source: Unit;
  /** Element used for type effectiveness of damage dealt by this effect. */
  attackType: ElementType | null;
  /** Explicit target (card target, or the monster's default victim). */
  target: Combatant | null;
  /** The card being played, if any. */
  card: CardInstance | null;
}

const DEBUFFS: StatusId[] = ["vulnerable", "weak", "poison", "burn", "frozen"];
const TIMED_DEBUFFS: StatusId[] = ["vulnerable", "weak", "frozen"];

/**
 * Type matchups: each type deals 2x to the types listed and takes 2x from
 * anything that lists it. Only pairings with an obvious story are directed;
 * the rest (fire/electric, plant/electric, earth/ice, electric/ice) are
 * neutral.
 *
 * The chart is deliberately lopsided: water has three weaknesses against two
 * strengths, and ice two strengths against one weakness. Every other chart in
 * this file's history was degree-symmetric, so if water starts underperforming
 * or ice starts dominating, balance it in the card pools rather than by
 * dropping ice > water.
 */
const BEATS: Record<ElementType, ElementType[]> = {
  fire: ["plant", "ice"], // burns, melts
  plant: ["water", "earth"], // drinks, roots crack stone
  water: ["fire", "earth"], // douses, erodes
  earth: ["fire", "electric"], // smothers, grounds the bolt
  electric: ["water"], // shocks
  ice: ["plant", "water"], // frost kills, freezes
};

// ================================================================ public API

/**
 * A fresh run in the "setup" phase, waiting for a `chooseStarters` action.
 * Pass `starters` to make that choice immediately (handy for scripts and tests).
 */
export function createGame(seed: number, starters?: [StarterType, StarterType]): GameState {
  const rng = new Rng(seedToState(seed));
  const bosses = rng.shuffle(BOSSES);
  const s: GameState = {
    version: SAVE_VERSION,
    seed,
    rng: rng.state,
    phase: "setup",
    area: 0,
    maps: Array.from({ length: NUM_AREAS }, (_, i) => generateMap(rng, i, bosses[i % bosses.length])),
    position: null,
    visited: [],
    usedEncounters: [],
    fights: 0,
    lives: STARTING_LIVES,
    maxLives: STARTING_LIVES,
    gold: STARTING_GOLD,
    trinkets: [],
    starters: [],
    deck: [],
    combat: null,
    reward: null,
    shop: null,
    chest: null,
    evolutions: [],
    nextUid: 0,
    log: [],
    actionCount: 0,
  };
  const g: Ctx = { s, rng, events: [] };
  log(g, `New run with seed ${seed}.`);
  if (starters) chooseStarters(g, starters);
  finish(g);
  return s;
}

/** Every unordered pair of distinct starter types, in a stable order. */
export function starterPairs(): [StarterType, StarterType][] {
  const pairs: [StarterType, StarterType][] = [];
  for (let i = 0; i < STARTER_TYPES.length; i++) {
    for (let j = i + 1; j < STARTER_TYPES.length; j++) pairs.push([STARTER_TYPES[i], STARTER_TYPES[j]]);
  }
  return pairs;
}

export function advanceGame(state: GameState, action: PlayerAction): GameState {
  return advanceGameWithEvents(state, action).state;
}

/**
 * Like `advanceGame`, but also returns the ordered list of events that
 * occurred while resolving the action. Intended for presentation layers.
 */
export function advanceGameWithEvents(
  state: GameState,
  action: PlayerAction,
): { state: GameState; events: GameEvent[] } {
  // Deep-clone only what an action can mutate. `maps` is fixed for the whole
  // run (share it) and `log` is only ever appended to or trimmed (shallow
  // copy). Together they are ~90% of the state, and agents that search by
  // simulating actions clone hundreds of states per turn.
  const { maps, log: prevLog, ...mutable } = state;
  const s: GameState = { ...structuredClone(mutable), maps, log: prevLog.slice() };
  const g: Ctx = { s, rng: new Rng(s.rng), events: [] };
  s.actionCount += 1;

  switch (action.type) {
    case "chooseStarters":
      requirePhase(s, "setup");
      chooseStarters(g, action.types);
      break;
    case "chooseNode":
      requirePhase(s, "map");
      chooseNode(g, action.nodeId);
      break;
    case "playCard":
      requirePhase(s, "combat");
      playCard(g, action.cardUid, action.targetId, action.slot);
      break;
    case "endTurn":
      requirePhase(s, "combat");
      endTurn(g);
      break;
    case "chooseReward": {
      requirePhase(s, "reward");
      if (!s.reward?.cards?.includes(action.cardDefId)) {
        throw new IllegalActionError(`${action.cardDefId} is not among the offered rewards`);
      }
      addCardToDeck(g, action.cardDefId);
      s.reward.cards = null;
      finishRewardIfDone(g);
      break;
    }
    case "skipReward":
      requirePhase(s, "reward");
      if (!s.reward?.cards) throw new IllegalActionError("No card reward to skip");
      log(g, "Skipped the card reward.");
      s.reward.cards = null;
      finishRewardIfDone(g);
      break;
    case "chooseTrinket": {
      requirePhase(s, "reward");
      if (!s.reward?.trinkets?.includes(action.trinketId)) {
        throw new IllegalActionError(`${action.trinketId} is not among the offered trinkets`);
      }
      gainTrinket(g, action.trinketId);
      s.reward.trinkets = null;
      finishRewardIfDone(g);
      break;
    }
    case "skipTrinket":
      requirePhase(s, "reward");
      if (!s.reward?.trinkets) throw new IllegalActionError("No trinket reward to skip");
      log(g, "Skipped the trinket.");
      s.reward.trinkets = null;
      finishRewardIfDone(g);
      break;
    case "buyCard":
      requirePhase(s, "shop");
      buyCard(g, action.cardDefId);
      break;
    case "buyTrinket":
      requirePhase(s, "shop");
      buyTrinket(g, action.trinketId);
      break;
    case "leaveShop":
      requirePhase(s, "shop");
      log(g, "Left the shop.");
      s.shop = null;
      leaveNode(g);
      break;
    case "restRecover":
      requirePhase(s, "rest");
      restRecover(g);
      break;
    case "restRemove":
      requirePhase(s, "rest");
      restRemove(g, action.cardUid);
      break;
    case "takeLoot":
      requirePhase(s, "chest");
      takeLoot(g);
      break;
    default: {
      const never: never = action;
      throw new IllegalActionError(`Unknown action ${JSON.stringify(never)}`);
    }
  }

  finish(g);
  return { state: s, events: g.events };
}

/** Every action that `advanceGame` would accept from this state. */
export function getLegalActions(state: GameState): PlayerAction[] {
  const actions: PlayerAction[] = [];
  if (state.phase === "setup") {
    for (const types of starterPairs()) actions.push({ type: "chooseStarters", types });
  } else if (state.phase === "map") {
    for (const n of reachableNodes(currentMap(state), state.position)) actions.push({ type: "chooseNode", nodeId: n.id });
  } else if (state.phase === "combat" && state.combat) {
    const c = state.combat;
    const monsters = livingMonsters(c);
    const pets = livingPets(c);
    for (const card of c.hand) {
      const def = getCardDef(card.defId);
      if (playBlocker(c, def)) continue;
      switch (def.target) {
        case "slot":
          if (c.pets.length >= c.fieldSize) break;
          for (let slot = 0; slot <= c.pets.length; slot++) {
            actions.push({ type: "playCard", cardUid: card.uid, slot });
          }
          break;
        case "monster":
          for (const m of monsters) actions.push({ type: "playCard", cardUid: card.uid, targetId: m.id });
          break;
        case "pet":
          for (const p of pets) actions.push({ type: "playCard", cardUid: card.uid, targetId: p.id });
          break;
        case "none":
          actions.push({ type: "playCard", cardUid: card.uid });
          break;
      }
    }
    actions.push({ type: "endTurn" });
  } else if (state.phase === "reward" && state.reward) {
    if (state.reward.trinkets) {
      for (const id of state.reward.trinkets) actions.push({ type: "chooseTrinket", trinketId: id });
      actions.push({ type: "skipTrinket" });
    }
    if (state.reward.cards) {
      for (const id of state.reward.cards) actions.push({ type: "chooseReward", cardDefId: id });
      actions.push({ type: "skipReward" });
    }
  } else if (state.phase === "shop" && state.shop) {
    for (const item of state.shop.cards) {
      if (item.price <= state.gold) actions.push({ type: "buyCard", cardDefId: item.defId });
    }
    for (const item of state.shop.trinkets) {
      if (item.price <= state.gold) actions.push({ type: "buyTrinket", trinketId: item.id });
    }
    actions.push({ type: "leaveShop" });
  } else if (state.phase === "rest") {
    actions.push({ type: "restRecover" });
    for (const card of state.deck) {
      if (!removeBlocker(state, card.uid)) actions.push({ type: "restRemove", cardUid: card.uid });
    }
  } else if (state.phase === "chest") {
    actions.push({ type: "takeLoot" });
  }
  return actions;
}

/** True once the run has ended one way or the other. */
export function isRunOver(state: GameState): boolean {
  return state.phase === "victory" || state.phase === "defeat";
}

/** The map of the area the player is in. */
export function currentMap(state: GameState): AreaMap {
  return state.maps[state.area];
}

/** The node the player stands on, or null before the first pick of an area. */
export function currentNode(state: GameState): MapNode | null {
  return state.position === null ? null : getNode(currentMap(state), state.position);
}

/** Why a deck card cannot be removed at a rest site, or null if it can. */
export function removeBlocker(state: GameState, cardUid: string): string | null {
  const card = state.deck.find((c) => c.uid === cardUid);
  if (!card) return `No card ${cardUid} in the deck`;
  const isPet = (c: CardInstance) => getCardDef(c.defId).kind === "pet";
  if (isPet(card) && state.deck.filter(isPet).length <= 1) return "You cannot remove your last pet";
  return null;
}

/** Lives a rest recovers from the current state. */
export function restRecoverAmount(state: GameState): number {
  return Math.min(state.maxLives - state.lives, REST_LIVES + (sumBonuses(state.trinkets).restLives ?? 0));
}

/** Every revive effect a card would run, including the ones inside conditionals. */
function reviveEffects(effects: Effect[]): Extract<Effect, { kind: "revive" }>[] {
  const out: Extract<Effect, { kind: "revive" }>[] = [];
  for (const ef of effects) {
    if (ef.kind === "revive") out.push(ef);
    else if (ef.kind === "conditional") out.push(...reviveEffects(ef.then), ...reviveEffects(ef.else ?? []));
  }
  return out;
}

/**
 * Why this card cannot be played right now, or null if it can. Shared by
 * `getLegalActions`, `playCard` and the UI so all three agree.
 */
export function playBlocker(c: CombatState, def: CardDef): string | null {
  if (def.cost > c.energy) {
    return `${def.name} costs ${def.cost} but only ${c.energy} energy left`;
  }
  if (def.target === "slot" && c.pets.length >= c.fieldSize) return "The field is full";
  if (def.target === "pet" && livingPets(c).length === 0) return `${def.name} needs a pet on the field`;
  if (def.target === "monster" && livingMonsters(c).length === 0) {
    return `${def.name} needs a monster to target`;
  }
  const revives = reviveEffects(def.effects);
  if (revives.length > 0) {
    if (c.faintedPile.length === 0) return `${def.name} needs a fainted pet`;
    if (revives.every((r) => r.toField) && c.pets.length >= c.fieldSize) return "The field is full";
  }
  return null;
}

/** 2 if `atk` beats `def`, 0.5 if `def` beats `atk`, else 1. Untyped = 1. */
export function typeMultiplier(atk: ElementType | null, def: ElementType | null): number {
  if (!atk || !def) return 1;
  if (BEATS[atk].includes(def)) return 2;
  if (BEATS[def].includes(atk)) return 0.5;
  return 1;
}

/** Every directed matchup as [attacker, defender]: the attacker deals 2x and takes 0.5x. */
export function typeAdvantages(): [ElementType, ElementType][] {
  return (Object.entries(BEATS) as [ElementType, ElementType[]][]).flatMap(([atk, defs]) =>
    defs.map((def): [ElementType, ElementType] => [atk, def]),
  );
}

/** Whether a unit is Frozen and so skips its attacks or its move. */
function isFrozen(who: Combatant): boolean {
  return (who.statuses.frozen ?? 0) > 0;
}

/** Damage a single hit of `base` would deal from attacker to defender. */
export function calcDamage(
  base: number,
  attacker: Unit,
  defender: Combatant,
  attackType: ElementType | null,
  strengthMultiplier = 1,
): number {
  const statuses = attacker.kind === "trainer" ? {} : attacker.statuses;
  let d = base + (statuses.strength ?? 0) * strengthMultiplier;
  if ((statuses.weak ?? 0) > 0) d *= 0.75;
  if ((defender.statuses.vulnerable ?? 0) > 0) d *= 1.5;
  d *= typeMultiplier(attackType, defender.type);
  return Math.max(0, Math.floor(d));
}

/** A pet's attack stat including active power bonuses. */
export function petAttackStat(c: CombatState, pet: PetInstance): number {
  let atk = pet.attack + (c.bonuses.petAttack ?? 0);
  for (const [id, count] of Object.entries(c.powers)) {
    const bonus = getCardDef(id).power?.attackBonus;
    if (bonus && bonus.type === pet.type) atk += bonus.amount * count;
  }
  return atk;
}

/** Evolution progress of a deck card, or null if it cannot evolve. */
export function getEvoProgress(
  state: GameState,
  cardUid: string,
): { progress: number; needed: number; kind: EvolutionCondition["kind"]; evolvesTo: string } | null {
  const card = state.deck.find((c) => c.uid === cardUid);
  if (!card) return null;
  const evo = getCardDef(card.defId).pet?.evolution;
  if (!evo) return null;
  return {
    progress: card.evoProgress ?? 0,
    needed: evo.condition.amount,
    kind: evo.condition.kind,
    evolvesTo: evo.evolvesTo,
  };
}

/** Build the field instance for a pet card; `bonusHp` is the trinket max-HP bonus. */
export function makePetInstance(card: CardInstance, bonusHp = 0): PetInstance {
  const def = getCardDef(card.defId);
  if (!def.pet) throw new Error(`${def.id} is not a pet`);
  return {
    id: card.uid,
    kind: "pet",
    side: "player",
    name: def.name,
    type: def.type,
    hp: def.pet.hp + bonusHp,
    maxHp: def.pet.hp + bonusHp,
    block: 0,
    statuses: {},
    cardUid: card.uid,
    defId: card.defId,
    attack: def.pet.attack,
  };
}

/**
 * Intent preview for a monster move against whoever currently stands in its
 * way. Every component of the move is listed in `parts`; the summary fields
 * describe the first attack for forecasts and agents.
 */
/**
 * The visible parts of a move, previewed against `victims` (the opposing line,
 * front to back). With no victims the damage numbers are the move's base
 * values, which is what the library shows outside combat.
 */
export function moveParts(m: Combatant, move: MonsterMove, victims: Combatant[]): IntentPart[] {
  const parts: IntentPart[] = [];
  const previewFor = (to: EffectTarget | undefined): Combatant | undefined =>
    to === "back" ? backOf(victims) : frontOf(victims);
  const enemyTarget = (to: EffectTarget | undefined): IntentTarget =>
    to === "back" ? "back" : to === "all" ? "all" : "front";
  const anyTarget = (to: EffectTarget | undefined, fallback: IntentTarget): IntentTarget =>
    to === undefined
      ? fallback
      : to === "self"
        ? "self"
        : to === "allies" || to === "frontAlly"
          ? "allies"
          : enemyTarget(to);
  const scan = (effects: Effect[]) => {
    for (const ef of effects) {
      switch (ef.kind) {
        case "damage": {
          const victim = previewFor(ef.to);
          parts.push({
            kind: "damage",
            amount: victim ? calcDamage(ef.amount, m, victim, m.type, ef.strengthMultiplier ?? 1) : ef.amount,
            base: victim ? calcDamage(ef.amount, m, victim, null, ef.strengthMultiplier ?? 1) : ef.amount,
            hits: ef.times ?? 1,
            effectiveness: victim ? typeMultiplier(m.type, victim.type) : 1,
            target: enemyTarget(ef.to),
          });
          break;
        }
        case "block":
          parts.push({ kind: "block", amount: ef.amount, target: anyTarget(ef.to, "self") });
          break;
        case "heal":
        case "maxHp":
          parts.push({ kind: "heal", amount: ef.amount, target: anyTarget(ef.to, "self") });
          break;
        case "status":
          parts.push({ kind: "status", status: ef.status, amount: ef.amount, target: anyTarget(ef.to, "front") });
          break;
        case "reposition":
          parts.push({ kind: "shove", target: enemyTarget(ef.to) });
          break;
        case "summon":
          parts.push({ kind: "summon", monster: ef.monster });
          break;
        case "conditional":
          scan(ef.then);
          if (ef.else) scan(ef.else);
          break;
        default:
          break;
      }
    }
  };
  scan(move.effects);
  return parts;
}

export function computeIntent(c: CombatState, m: Monster, move: MonsterMove = m.move): Intent {
  const parts = moveParts(m, move, opposing(c, "monster"));

  const attack = parts.find((p) => p.kind === "damage");
  const defends = parts.some((p) => p.kind === "block" && p.target !== "front");
  const buffs = parts.some(
    (p) => (p.kind === "heal" || p.kind === "status") && (p.target === "self" || p.target === "allies"),
  );
  const firstDebuff = parts.find(
    (p) => (p.kind === "status" && p.target !== "self" && p.target !== "allies") || p.kind === "shove",
  );
  const summons = parts.some((p) => p.kind === "summon");
  let kind: Intent["kind"] = "unknown";
  if (attack) kind = defends ? "attack_defend" : firstDebuff ? "attack_debuff" : buffs ? "attack_buff" : "attack";
  else if (summons) kind = "summon";
  else if (defends) kind = "defend";
  else if (firstDebuff) kind = "debuff";
  else if (buffs) kind = "buff";
  const target: IntentTarget =
    attack?.target ??
    (firstDebuff && "target" in firstDebuff ? firstDebuff.target : undefined) ??
    (kind === "summon" || kind === "unknown" ? "none" : "self");
  return {
    kind,
    damage: attack?.amount,
    hits: attack?.hits,
    effectiveness: attack?.effectiveness,
    target,
    parts,
  };
}

/** What one unit is forecast to suffer before the next player turn. */
export interface IncomingDamage {
  /** HP it will actually lose (after Block). */
  hp: number;
  /** Damage its Block will absorb. */
  blocked: number;
  /** True if it reaches 0 HP. */
  lethal: boolean;
  /** Ids of everything that hurts it, in order, including itself for Poison/Burn. */
  sources: string[];
}

/** One attacker's direct hits on one target over the round, summed. */
export interface PreviewHit {
  source: string;
  target: string;
  /** HP the target loses to this attacker. */
  amount: number;
  /** Damage absorbed by the target's Block. */
  blocked: number;
  /** Number of separate strikes. */
  times: number;
  /** Type multiplier of the attack, if it was an attack. */
  effectiveness?: number;
}

export interface RoundPreview {
  /** Forecast per unit id. Units that take nothing are absent. */
  incoming: Record<string, IncomingDamage>;
  /** Lives you will lose: one per pet that faints, one if the monsters' turn starts with an empty field. */
  livesLost: number;
  /** Who each attacker will hit directly (no retaliation or status ticks), keyed by attacker id. */
  targets: Record<string, string[]>;
  /** Every direct attacker → target pairing, in resolution order. */
  hits: PreviewHit[];
}

/**
 * Forecast the end of the round by resolving `endTurn` on a copy of the state.
 * The engine is pure and seeded, so this is exactly what will happen if the
 * player ends their turn now. Returns null outside combat.
 */
export function previewRound(state: GameState): RoundPreview | null {
  if (state.phase !== "combat" || !state.combat) return null;
  const { events } = advanceGameWithEvents(state, { type: "endTurn" });
  const incoming: Record<string, IncomingDamage> = {};
  const targets: Record<string, string[]> = {};
  const hits: PreviewHit[] = [];
  let livesLost = 0;
  const entry = (id: string) => (incoming[id] ??= { hp: 0, blocked: 0, lethal: false, sources: [] });
  const pair = (source: string, target: string) => {
    let h = hits.find((x) => x.source === source && x.target === target);
    if (!h) hits.push((h = { source, target, amount: 0, blocked: 0, times: 0 }));
    return h;
  };
  for (const ev of events) {
    if (ev.type === "hit") {
      const e = entry(ev.targetId);
      e.hp += ev.amount;
      e.blocked += ev.blocked;
      if (ev.hp <= 0) e.lethal = true;
      if (!e.sources.includes(ev.sourceId)) e.sources.push(ev.sourceId);
      if (!ev.indirect && ev.sourceId !== ev.targetId) {
        const t = (targets[ev.sourceId] ??= []);
        if (!t.includes(ev.targetId)) t.push(ev.targetId);
        const h = pair(ev.sourceId, ev.targetId);
        h.amount += ev.amount;
        h.blocked += ev.blocked;
        h.times += 1;
        if (ev.effectiveness !== undefined) h.effectiveness = ev.effectiveness;
      }
    } else if (ev.type === "hpLoss") {
      const e = entry(ev.who);
      e.hp += ev.amount;
      if (ev.hp <= 0) e.lethal = true;
      if (!e.sources.includes(ev.who)) e.sources.push(ev.who);
    } else if (ev.type === "petAttack") {
      // Records the target even when the hit is fully blocked or the monster dies first.
      const t = (targets[ev.petId] ??= []);
      for (const id of ev.targetIds) {
        if (!t.includes(id)) t.push(id);
        pair(ev.petId, id);
      }
    } else if (ev.type === "lifeLost") {
      livesLost += 1;
    }
  }
  for (const id of Object.keys(incoming)) {
    const e = incoming[id];
    if (e.hp === 0 && e.blocked === 0) delete incoming[id];
  }
  return { incoming, targets, hits, livesLost };
}

// ============================================================== run control

function requirePhase(s: GameState, phase: GameState["phase"]) {
  if (s.phase !== phase) {
    throw new IllegalActionError(`Action not allowed in phase "${s.phase}" (requires "${phase}")`);
  }
}

function finish(g: Ctx) {
  const { s } = g;
  s.rng = g.rng.state;
  if (s.combat) {
    for (const m of livingMonsters(s.combat)) m.intent = computeIntent(s.combat, m);
  }
  if (s.log.length > MAX_LOG) s.log.splice(0, s.log.length - MAX_LOG);
}

function log(g: Ctx, msg: string) {
  g.s.log.push(msg);
  g.events.push({ type: "log", text: msg });
}

function emit(g: Ctx, ev: GameEvent) {
  g.events.push(ev);
}

function newCard(s: GameState, defId: string): CardInstance {
  getCardDef(defId); // validate
  const uid = `c${s.nextUid++}`;
  return { uid, defId };
}

/** Combine two starter kits into the opening deck and begin the first fight. */
function chooseStarters(g: Ctx, types: [StarterType, StarterType]) {
  const { s } = g;
  if (!Array.isArray(types) || types.length !== 2) throw new IllegalActionError("Choose exactly two starter types");
  for (const t of types) {
    if (!STARTER_TYPES.includes(t)) throw new IllegalActionError(`${t} is not a starter type`);
  }
  if (types[0] === types[1]) throw new IllegalActionError("The two starter types must differ");
  s.starters = [...types];
  for (const t of types) for (const defId of STARTER_DECKS[t]) s.deck.push(newCard(s, defId));
  log(g, `Starting with ${types[0]} and ${types[1]}.`);
  enterArea(g);
}

function enterArea(g: Ctx) {
  const { s } = g;
  s.position = null;
  s.visited = [];
  s.phase = "map";
  log(g, `=== Area ${s.area + 1}/${NUM_AREAS}: ${AREAS[s.area].name} ===`);
}

/** Move to a reachable node and run whatever is there. */
function chooseNode(g: Ctx, nodeId: string) {
  const { s } = g;
  const node = reachableNodes(currentMap(s), s.position).find((n) => n.id === nodeId);
  if (!node) throw new IllegalActionError(`Node ${nodeId} is not reachable from here`);
  s.position = node.id;
  s.visited.push(node.id);
  s.evolutions = [];
  switch (node.kind) {
    case "combat":
    case "elite":
    case "boss":
      if (node.kind !== "boss" && !node.encounterId) {
        node.encounterId = rollEncounter(g.rng, s.area, node.kind, node.row, s.usedEncounters);
      }
      s.usedEncounters.push(node.encounterId!);
      s.fights += 1;
      s.phase = "combat";
      startCombat(g, node);
      break;
    case "shop":
      s.shop = rollShop(g);
      s.phase = "shop";
      log(g, "You enter a shop.");
      break;
    case "rest":
      s.phase = "rest";
      log(g, "You reach a rest site.");
      break;
    case "chest":
      s.chest = rollChest(g);
      s.phase = "chest";
      log(g, "You find a chest.");
      break;
  }
}

/** Back to the map once a node is done; past a boss, on to the next area. */
function leaveNode(g: Ctx) {
  const { s } = g;
  s.evolutions = [];
  const node = currentNode(s);
  if (node?.kind === "boss") {
    s.area += 1;
    enterArea(g);
    return;
  }
  s.phase = "map";
}

function finishRewardIfDone(g: Ctx) {
  const { s } = g;
  if (s.reward && (s.reward.cards || s.reward.trinkets)) return;
  s.reward = null;
  leaveNode(g);
}

function addCardToDeck(g: Ctx, defId: string): CardInstance {
  const card = newCard(g.s, defId);
  g.s.deck.push(card);
  log(g, `Added ${getCardDef(defId).name} to the deck.`);
  return card;
}

function gainGold(g: Ctx, amount: number) {
  if (amount <= 0) return;
  g.s.gold += amount;
  log(g, `Gained ${amount} gold (now ${g.s.gold}).`);
}

function gainTrinket(g: Ctx, id: string) {
  const { s } = g;
  const def = getTrinketDef(id);
  if (s.trinkets.includes(id)) throw new IllegalActionError(`You already have ${def.name}`);
  s.trinkets.push(id);
  log(g, `Picked up ${def.name}: ${def.description}`);
  if (def.bonuses.maxLives) {
    s.maxLives += def.bonuses.maxLives;
    s.lives = Math.min(s.maxLives, s.lives + def.bonuses.maxLives);
  }
}

/** Trinkets not yet owned (and not in `exclude`), for rolling offers. */
function trinketPool(s: GameState, exclude: string[] = []): string[] {
  return TRINKET_IDS.filter((id) => !s.trinkets.includes(id) && !exclude.includes(id));
}

function rollTrinkets(g: Ctx, n: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const pool = trinketPool(g.s, out);
    if (pool.length === 0) break;
    out.push(g.rng.pick(pool));
  }
  return out;
}

/** Gold a node pays out; later areas pay a little more. */
function rollGold(g: Ctx, kind: NodeKind): number {
  const area = g.s.area;
  const fightBonus = sumBonuses(g.s.trinkets).fightGold ?? 0;
  switch (kind) {
    case "combat":
      return 12 + g.rng.int(9) + area * 4 + fightBonus;
    case "elite":
      return 30 + g.rng.int(11) + area * 8 + fightBonus;
    case "boss":
      return 70 + g.rng.int(21) + area * 15 + fightBonus;
    case "chest":
      return 25 + g.rng.int(21) + area * 10;
    default:
      return 0;
  }
}

const CARD_PRICES: Record<CardDef["rarity"], number> = { starter: 40, common: 50, uncommon: 80, rare: 140, legendary: 220 };

function rollShop(g: Ctx): ShopState {
  const cards = rollCardChoices(g, 5).map((defId) => {
    const base = CARD_PRICES[getCardDef(defId).rarity];
    return { defId, price: base + g.rng.int(11) - 5 };
  });
  const trinkets = rollTrinkets(g, 2).map((id) => ({ id, price: getTrinketDef(id).price + g.rng.int(21) - 10 }));
  return { cards, trinkets };
}

function rollChest(g: Ctx): ChestState {
  const gold = rollGold(g, "chest");
  const trinketId = g.rng.float() < 0.4 ? (rollTrinkets(g, 1)[0] ?? null) : null;
  return { gold, trinketId };
}

function buyCard(g: Ctx, defId: string) {
  const { s } = g;
  const shop = s.shop!;
  const idx = shop.cards.findIndex((c) => c.defId === defId);
  if (idx < 0) throw new IllegalActionError(`${defId} is not for sale`);
  const item = shop.cards[idx];
  if (item.price > s.gold) throw new IllegalActionError(`${getCardDef(defId).name} costs ${item.price} gold; you have ${s.gold}`);
  s.gold -= item.price;
  shop.cards.splice(idx, 1);
  log(g, `Bought ${getCardDef(defId).name} for ${item.price} gold.`);
  addCardToDeck(g, defId);
}

function buyTrinket(g: Ctx, id: string) {
  const { s } = g;
  const shop = s.shop!;
  const idx = shop.trinkets.findIndex((t) => t.id === id);
  if (idx < 0) throw new IllegalActionError(`${id} is not for sale`);
  const item = shop.trinkets[idx];
  if (item.price > s.gold) throw new IllegalActionError(`${getTrinketDef(id).name} costs ${item.price} gold; you have ${s.gold}`);
  s.gold -= item.price;
  shop.trinkets.splice(idx, 1);
  log(g, `Bought ${getTrinketDef(id).name} for ${item.price} gold.`);
  gainTrinket(g, id);
}

function restRecover(g: Ctx) {
  const { s } = g;
  const amount = restRecoverAmount(s);
  s.lives = Math.min(s.maxLives, s.lives + amount);
  log(g, `You rest and recover ${amount} ${amount === 1 ? "life" : "lives"} (now ${s.lives}/${s.maxLives}).`);
  leaveNode(g);
}

function restRemove(g: Ctx, cardUid: string) {
  const { s } = g;
  const blocked = removeBlocker(s, cardUid);
  if (blocked) throw new IllegalActionError(blocked);
  const idx = s.deck.findIndex((c) => c.uid === cardUid);
  const [card] = s.deck.splice(idx, 1);
  log(g, `Removed ${getCardDef(card.defId).name} from the deck.`);
  leaveNode(g);
}

function takeLoot(g: Ctx) {
  const { s } = g;
  const chest = s.chest!;
  log(g, "You open the chest.");
  gainGold(g, chest.gold);
  if (chest.trinketId) gainTrinket(g, chest.trinketId);
  s.chest = null;
  leaveNode(g);
}

// =================================================================== combat

function combat(g: Ctx): CombatState {
  if (!g.s.combat) throw new IllegalActionError("Not in combat");
  return g.s.combat;
}

function livingMonsters(c: CombatState): Monster[] {
  return c.monsters.filter((m) => m.hp > 0);
}

function livingPets(c: CombatState): PetInstance[] {
  return c.pets.filter((p) => p.hp > 0);
}

/** Units the given side attacks. An empty field leaves monsters nothing to hit. */
function opposing(c: CombatState, side: Side): Combatant[] {
  return side === "player" ? livingMonsters(c) : livingPets(c);
}

function alliesOf(c: CombatState, side: Side): Combatant[] {
  return side === "player" ? livingPets(c) : livingMonsters(c);
}

/** The living pet with Guard, if any. It draws both front and back attacks. */
function guardOf(units: Combatant[]): Combatant | undefined {
  return units.find((u) => u.kind === "pet" && petPassive(u as PetInstance).guard);
}

/** The unit standing in front: a guarding pet takes precedence. */
function frontOf(units: Combatant[]): Combatant | undefined {
  return guardOf(units) ?? units[0];
}

/** The unit standing furthest back: a guarding pet takes precedence. */
function backOf(units: Combatant[]): Combatant | undefined {
  return guardOf(units) ?? units[units.length - 1];
}

function petPassive(pet: PetInstance): PetPassive {
  return getCardDef(pet.defId).pet?.ability?.passive ?? {};
}

function startCombat(g: Ctx, node: MapNode) {
  const { s } = g;
  const encounter = getEncounterDef(node.encounterId!);
  const bonuses = sumBonuses(s.trinkets);
  s.combat = {
    turn: 0,
    energy: 0,
    maxEnergy: BASE_ENERGY + (bonuses.energy ?? 0),
    fieldSize: FIELD_SIZE + (bonuses.fieldSize ?? 0),
    bonuses,
    hand: [],
    drawPile: g.rng.shuffle(s.deck.map((c) => ({ uid: c.uid, defId: c.defId }))),
    discardPile: [],
    exhaustPile: [],
    faintedPile: [],
    pets: [],
    monsters: [],
    nextMonsterIndex: 0,
    powers: {},
    cardsPlayedThisTurn: 0,
    encounterName: encounter.name,
  };
  mulliganForPet(g);
  for (const defId of encounter.monsters) spawnMonster(g, defId);
  const label = node.kind === "boss" ? "Boss" : node.kind === "elite" ? "Miniboss" : "Fight";
  log(g, `--- ${label} ${s.fights} (area ${s.area + 1}): ${encounter.name} ---`);
  for (const m of s.combat.monsters) chooseMonsterMove(g, m);
  startPlayerTurn(g);
}

/**
 * A hand with no pet in it is unplayable, so reshuffle the draw pile until the
 * opening HAND_SIZE cards (the top of the pile, which drawCards pops from the
 * end) contain at least one pet. No-ops if the deck has no pet cards at all.
 */
function mulliganForPet(g: Ctx) {
  const c = combat(g);
  const isPet = (card: { defId: string }) => getCardDef(card.defId).kind === "pet";
  if (!c.drawPile.some(isPet)) return;
  while (!c.drawPile.slice(-HAND_SIZE).some(isPet)) {
    c.drawPile = g.rng.shuffle(c.drawPile);
  }
}

function spawnMonster(g: Ctx, defId: string): Monster {
  const c = combat(g);
  const def = getMonsterDef(defId);
  const area = AREAS[Math.min(g.s.area, AREAS.length - 1)];
  const hp = Math.round((def.hp[0] + g.rng.int(def.hp[1] - def.hp[0] + 1)) * area.hpScale);
  const statuses: Monster["statuses"] = { ...(def.statuses ?? {}) };
  if (area.strength > 0) statuses.strength = (statuses.strength ?? 0) + area.strength;
  const m: Monster = {
    id: `m${c.nextMonsterIndex++}`,
    kind: "monster",
    side: "monster",
    defId,
    name: def.name,
    type: def.type,
    hp,
    maxHp: hp,
    block: def.block ?? 0,
    statuses,
    move: { id: "none", effects: [] },
    intent: { kind: "unknown", target: "none", parts: [] },
    moveHistory: [],
  };
  c.monsters.push(m);
  return m;
}

function chooseMonsterMove(g: Ctx, m: Monster) {
  const c = combat(g);
  m.move = pickMove(getMonsterDef(m.defId), { lineSize: c.monsters.length, rng: g.rng });
  m.intent = computeIntent(c, m);
}

function startPlayerTurn(g: Ctx) {
  const c = combat(g);
  c.turn += 1;
  c.cardsPlayedThisTurn = 0;
  log(g, `Round ${c.turn} begins.`);

  for (const p of c.pets) p.block = 0;
  c.energy = c.maxEnergy;
  emit(g, { type: "turnStart", turn: c.turn, energy: c.energy });

  for (const p of livingPets(c)) tickDot(g, p, "poison");
  for (const p of [...c.pets]) {
    if (p.hp <= 0 || !c.pets.includes(p)) continue;
    runTrigger(g, p, "startOfTurn", frontOf(opposing(c, "player")) ?? null);
  }
  runPowerHooks(g, "turnStart");
  checkCombatEnd(g);
  if (g.s.phase !== "combat") return;

  drawCards(g, HAND_SIZE + (c.bonuses.draw ?? 0));
}

/** Poison / burn tick: lose HP ignoring block, then the status decays by 1. */
function tickDot(g: Ctx, who: Combatant, status: "poison" | "burn") {
  const n = who.statuses[status] ?? 0;
  if (n <= 0 || who.hp <= 0) return;
  log(g, `${who.name} takes ${n} ${status} damage.`);
  const before = who.hp;
  who.hp = Math.max(0, who.hp - n);
  emit(g, {
    type: "hit",
    sourceId: who.id,
    targetId: who.id,
    amount: before - who.hp,
    blocked: 0,
    hp: who.hp,
    block: who.block,
    indirect: true,
  });
  who.statuses[status] = n - 1;
  if (who.statuses[status]! <= 0) delete who.statuses[status];
  emit(g, { type: "status", who: who.id, status, amount: -1, value: who.statuses[status] ?? 0 });
  if (who.hp <= 0) onDeath(g, who);
}

function drawCards(g: Ctx, n: number) {
  const c = combat(g);
  const drawn: string[] = [];
  const flush = () => {
    if (drawn.length) emit(g, { type: "draw", cardUids: drawn.splice(0) });
  };
  for (let i = 0; i < n; i++) {
    if (c.hand.length >= MAX_HAND_SIZE) {
      log(g, "Hand is full.");
      break;
    }
    if (c.drawPile.length === 0) {
      if (c.discardPile.length === 0) break;
      flush();
      c.drawPile = g.rng.shuffle(c.discardPile);
      c.discardPile = [];
      log(g, "Shuffled the discard pile into the draw pile.");
      emit(g, { type: "shuffle" });
    }
    const card = c.drawPile.pop()!;
    c.hand.push(card);
    drawn.push(card.uid);
  }
  flush();
}

function playCard(g: Ctx, cardUid: string, targetId?: string, slot?: number) {
  const c = combat(g);
  const idx = c.hand.findIndex((h) => h.uid === cardUid);
  if (idx < 0) throw new IllegalActionError(`Card ${cardUid} is not in hand`);
  const card = c.hand[idx];
  const def = getCardDef(card.defId);
  const blocked = playBlocker(c, def);
  if (blocked) throw new IllegalActionError(blocked);

  let target: Combatant | null = null;
  let placeAt: number | undefined;
  switch (def.target) {
    case "slot": {
      if (c.pets.length >= c.fieldSize) throw new IllegalActionError("The field is full");
      placeAt = slot ?? c.pets.length;
      if (!Number.isInteger(placeAt) || placeAt < 0 || placeAt > c.pets.length) {
        throw new IllegalActionError(`Slot ${slot} is not available (0-${c.pets.length})`);
      }
      break;
    }
    case "monster": {
      const living = livingMonsters(c);
      if (targetId === undefined) {
        if (living.length === 1) target = living[0];
        else throw new IllegalActionError(`${def.name} needs a monster target`);
      } else {
        const t = c.monsters.find((m) => m.id === targetId);
        if (!t) throw new IllegalActionError(`No monster with id ${targetId}`);
        if (t.hp <= 0) throw new IllegalActionError(`${t.name} is already defeated`);
        target = t;
      }
      break;
    }
    case "pet": {
      const pets = livingPets(c);
      if (pets.length === 0) throw new IllegalActionError(`${def.name} needs a pet on the field`);
      if (targetId === undefined) {
        if (pets.length === 1) target = pets[0];
        else throw new IllegalActionError(`${def.name} needs a pet target`);
      } else {
        const t = pets.find((p) => p.id === targetId);
        if (!t) throw new IllegalActionError(`No pet with id ${targetId} on the field`);
        target = t;
      }
      break;
    }
    case "none":
      break;
  }

  c.energy -= def.cost;
  c.hand.splice(idx, 1);
  c.cardsPlayedThisTurn += 1;
  log(g, `Played ${def.name}${target ? ` on ${target.name}` : ""}.`);
  emit(g, {
    type: "cardPlayed",
    cardUid: card.uid,
    defId: card.defId,
    kind: def.kind,
    targetId: target?.id,
    slot: placeAt,
    energy: c.energy,
  });

  // Pets already on the field grow from cards of their own type.
  for (const p of [...livingPets(c)]) addEvoProgress(g, p, "typeCardsPlayed", 1, def.type);
  runPowerHooks(g, "cardPlayed", def.type);

  if (def.kind === "pet") {
    const pet = placePet(g, card, placeAt!);
    applyEffects(g, def.effects, { source: TRAINER, attackType: def.type, target: pet, card });
  } else {
    applyEffects(g, def.effects, { source: TRAINER, attackType: def.type, target, card });
    if (def.kind === "power") {
      c.powers[def.id] = (c.powers[def.id] ?? 0) + 1;
    } else if (def.exhaust) {
      c.exhaustPile.push(card);
      emit(g, { type: "exhaust", cardUid: card.uid });
    } else {
      c.discardPile.push(card);
    }
  }
  checkCombatEnd(g);
}

function placePet(g: Ctx, card: CardInstance, slot: number): PetInstance {
  const c = combat(g);
  const pet = makePetInstance(card, c.bonuses.petHp ?? 0);
  c.pets.splice(slot, 0, pet);
  log(g, `${pet.name} enters the field${slot === 0 ? " in front" : ""}.`);
  emit(g, { type: "petEnter", pet: structuredClone(pet), slot, order: c.pets.map((p) => p.id) });
  if (c.bonuses.petEnterBlock) gainBlock(g, pet, c.bonuses.petEnterBlock);
  runPowerHooks(g, "petEnter", undefined, pet);
  runTrigger(g, pet, "onEnter", frontOf(opposing(c, "player")) ?? null);
  return pet;
}

function endTurn(g: Ctx) {
  const c = combat(g);
  emit(g, { type: "turnEnd" });

  c.discardPile.push(...c.hand);
  c.hand = [];

  if (livingPets(c).length > 0) emit(g, { type: "phase", phase: "pets" });
  petAttackPhase(g);
  checkCombatEnd(g);
  if (g.s.phase !== "combat") return;
  for (const p of c.pets) decrementTimedDebuffs(p);

  emit(g, { type: "phase", phase: "monsters" });
  monsterPhase(g);
  if (g.s.phase !== "combat") return;

  endOfRoundPhase(g);
  checkCombatEnd(g);
  if (g.s.phase !== "combat") return;

  for (const m of livingMonsters(c)) chooseMonsterMove(g, m);
  startPlayerTurn(g);
}

function petAttackPhase(g: Ctx) {
  const c = combat(g);
  for (const pet of [...c.pets]) {
    if (livingMonsters(c).length === 0) break;
    if (pet.hp <= 0 || !c.pets.includes(pet)) continue;
    petAttack(g, pet);
    if (g.s.phase !== "combat") return;
  }
}

/** One full attack by a pet (both swings if it attacks twice). */
function petAttack(g: Ctx, pet: PetInstance) {
  const c = combat(g);
  if (isFrozen(pet)) {
    log(g, `${pet.name} is frozen and can't attack.`);
    return;
  }
  const passive = petPassive(pet);
  const times = passive.attacksTwice ? 2 : 1;
  for (let i = 0; i < times; i++) {
    const living = livingMonsters(c);
    if (living.length === 0 || pet.hp <= 0) return;
    const targets =
      passive.attackPattern === "all"
        ? living
        : passive.attackPattern === "back"
          ? [living[living.length - 1]]
          : [living[0]];
    log(g, `${pet.name} attacks ${targets.map((t) => t.name).join(", ")}.`);
    emit(g, { type: "petAttack", petId: pet.id, targetIds: targets.map((t) => t.id) });
    for (const t of targets) {
      if (t.hp <= 0) continue;
      dealAttackDamage(g, pet, t, calcDamage(petAttackStat(c, pet), pet, t, pet.type), pet.type);
    }
    runTrigger(g, pet, "onAttack", targets[0]);
  }
}

function monsterPhase(g: Ctx) {
  const c = combat(g);
  if (livingPets(c).length === 0) {
    log(g, "Your field is empty.");
    loseLife(g, "emptyField");
    checkCombatEnd(g);
    if (g.s.phase !== "combat") return;
  }
  for (const m of [...c.monsters]) {
    if (m.hp <= 0) continue;
    tickDot(g, m, "poison");
    if (m.hp <= 0) continue;
    m.block = 0;
    if (isFrozen(m)) {
      // A frozen monster loses its turn; Frozen then wears off like any timed debuff.
      log(g, `${m.name} is frozen and can't act.`);
      decrementTimedDebuffs(m);
      continue;
    }
    const target = frontOf(opposing(c, "monster")) ?? null;
    // Debuffs the monster picks up during its own move (retaliation, a pet
    // fainting) last through its next action, so only tick down what it had.
    const had = new Set(TIMED_DEBUFFS.filter((st) => (m.statuses[st] ?? 0) > 0));
    log(g, `${m.name} acts: ${intentText(computeIntent(c, m))}.`);
    emit(g, { type: "monsterMove", monsterId: m.id, kind: m.intent.kind, target: m.intent.target });
    applyEffects(g, m.move.effects, { source: m, attackType: m.type, target, card: null });
    checkCombatEnd(g);
    if (g.s.phase !== "combat") return;
    decrementTimedDebuffs(m, had);
    m.moveHistory.push(m.move.id);
  }
  checkCombatEnd(g);
}

function endOfRoundPhase(g: Ctx) {
  const c = combat(g);
  for (const p of [...c.pets]) {
    if (p.hp <= 0 || !c.pets.includes(p)) continue;
    runTrigger(g, p, "endOfRound", frontOf(opposing(c, "player")) ?? null);
    if (p.hp > 0 && c.pets.includes(p)) addEvoProgress(g, p, "roundsSurvived", 1);
  }
  runPowerHooks(g, "roundEnd");
  for (const u of [...livingPets(c), ...livingMonsters(c)]) tickDot(g, u, "burn");
}

/** Tick Weak / Vulnerable / Frozen down by one; `only` restricts which ones. */
function decrementTimedDebuffs(who: Combatant, only?: Set<StatusId>) {
  for (const st of TIMED_DEBUFFS) {
    if (only && !only.has(st)) continue;
    const v = who.statuses[st];
    if (v === undefined) continue;
    if (v <= 1) delete who.statuses[st];
    else who.statuses[st] = v - 1;
  }
}

function checkCombatEnd(g: Ctx) {
  const { s } = g;
  const c = s.combat;
  if (!c || s.phase !== "combat") return;
  if (s.lives <= 0) {
    s.phase = "defeat";
    log(g, "You are out of lives. The run is over.");
    return;
  }
  if (livingMonsters(c).length === 0) {
    log(g, `Victory! ${c.encounterName} defeated.`);
    const node = currentNode(s)!;
    if (node.kind === "boss" && s.area >= NUM_AREAS - 1) {
      s.phase = "victory";
      log(g, "You have cleared every area. You win!");
      resolveEvolutions(g);
      return;
    }
    s.combat = null;
    s.phase = "reward";
    resolveEvolutions(g);
    const gold = rollGold(g, node.kind);
    gainGold(g, gold);
    const trinkets =
      node.kind === "boss" ? rollTrinkets(g, 2) : node.kind === "elite" && g.rng.float() < 0.5 ? rollTrinkets(g, 1) : [];
    const cards = rollCardChoices(g, 3 + (sumBonuses(s.trinkets).rewardChoices ?? 0), RARITY_BUMP[node.kind]);
    s.reward = { gold, cards, trinkets: trinkets.length > 0 ? trinkets : null };
    if (trinkets.length > 0) log(g, `Trinket found: ${trinkets.map((id) => getTrinketDef(id).name).join(" or ")}.`);
    log(g, `Choose a card: ${cards.map((id) => getCardDef(id).name).join(", ")}.`);
  }
}

/**
 * Drop odds per area, as weights over DROP_RARITIES (common, uncommon, rare,
 * legendary). Later areas lean rarer. Exported for tests and tuning.
 */
export const RARITY_WEIGHTS: number[][] = [
  [60, 30, 9, 1],
  [45, 36, 15, 4],
  [30, 40, 22, 8],
];

/** How many rarity steps a node's card rewards are shifted up: minibosses +1, bosses +2. */
export const RARITY_BUMP: Partial<Record<NodeKind, number>> = { elite: 1, boss: 2 };

export function rarityWeights(area: number): number[] {
  return RARITY_WEIGHTS[Math.min(Math.max(area, 0), RARITY_WEIGHTS.length - 1)];
}

/** Move a rarity `steps` tiers up the ladder, stopping at legendary. */
export function bumpRarity(rarity: DropRarity, steps: number): DropRarity {
  const i = DROP_RARITIES.indexOf(rarity);
  return DROP_RARITIES[Math.min(DROP_RARITIES.length - 1, i + steps)];
}

function rollRarity(g: Ctx, bump: number): DropRarity {
  const weights = rarityWeights(g.s.area);
  const total = weights.reduce((a, b) => a + b, 0);
  let roll = g.rng.float() * total;
  let picked: DropRarity = DROP_RARITIES[DROP_RARITIES.length - 1];
  for (let i = 0; i < weights.length; i++) {
    roll -= weights[i];
    if (roll < 0) {
      picked = DROP_RARITIES[i];
      break;
    }
  }
  return bumpRarity(picked, bump);
}

/** `n` distinct cards from the reward pool, weighted by rarity for the current area and shifted up by `bump` tiers. */
function rollCardChoices(g: Ctx, n: number, bump = 0): string[] {
  const choices: string[] = [];
  let guard = 0;
  while (choices.length < n && guard++ < 100) {
    const rarity = rollRarity(g, bump);
    const pool = REWARD_POOL.filter((d) => d.rarity === rarity && !choices.includes(d.id));
    if (pool.length === 0) continue;
    choices.push(g.rng.pick(pool).id);
  }
  return choices;
}

// ======================================================= abilities & powers

function runTrigger(g: Ctx, pet: PetInstance, trigger: PetTrigger, target: Combatant | null) {
  const ability = getCardDef(pet.defId).pet?.ability;
  const effects = ability?.triggers?.[trigger];
  if (!ability || !effects || effects.length === 0) return;
  if (trigger !== "onFaint" && pet.hp <= 0) return;
  log(g, `${pet.name}'s ability triggers.`);
  applyEffects(g, effects, { source: pet, attackType: pet.type, target, card: null });
}

function runPowerHooks(g: Ctx, hook: PowerHook, cardType?: ElementType, target?: Combatant) {
  const c = combat(g);
  for (const [id, count] of Object.entries(c.powers)) {
    const def = getCardDef(id);
    const effects = def.power?.hooks?.[hook];
    if (!effects) continue;
    if (hook === "cardPlayed" && def.power?.cardFilter && def.power.cardFilter !== cardType) continue;
    for (let i = 0; i < count; i++) {
      if (g.s.phase !== "combat") return;
      log(g, `${def.name} triggers.`);
      applyEffects(g, effects, {
        source: TRAINER,
        attackType: def.type,
        target: target ?? frontOf(opposing(c, "player")) ?? null,
        card: null,
      });
    }
  }
}

// =============================================================== evolution

/** Accrue progress during a fight. Evolution itself only happens once the fight is won. */
function addEvoProgress(
  g: Ctx,
  pet: PetInstance,
  kind: EvolutionCondition["kind"],
  n: number,
  cardType?: ElementType,
) {
  const card = g.s.deck.find((c) => c.uid === pet.cardUid);
  if (!card) return;
  const evo = getCardDef(card.defId).pet?.evolution;
  if (!evo || evo.condition.kind !== kind) return;
  if (kind === "typeCardsPlayed" && cardType !== pet.type) return;
  const before = card.evoProgress ?? 0;
  if (before >= evo.condition.amount) return;
  const gained = n * (1 + (g.s.combat?.bonuses.evoSpeed ?? 0));
  card.evoProgress = Math.min(evo.condition.amount, before + gained);
  emit(g, { type: "evoProgress", cardUid: card.uid, progress: card.evoProgress, needed: evo.condition.amount });
}

/** Evolve every deck card whose condition has been met, recording the results on the state. */
function resolveEvolutions(g: Ctx) {
  const { s } = g;
  s.evolutions = [];
  for (const card of s.deck) {
    const evo = getCardDef(card.defId).pet?.evolution;
    if (!evo || (card.evoProgress ?? 0) < evo.condition.amount) continue;
    const fromDefId = card.defId;
    const toDefId = evo.evolvesTo;
    card.defId = toDefId;
    delete card.evoProgress;
    // Combat copies only linger after the final victory; keep them consistent anyway.
    const c = s.combat;
    if (c) {
      for (const pile of [c.hand, c.drawPile, c.discardPile, c.exhaustPile, c.faintedPile]) {
        for (const copy of pile) if (copy.uid === card.uid) copy.defId = toDefId;
      }
    }
    s.evolutions.push({ cardUid: card.uid, fromDefId, toDefId });
    log(g, `${getCardDef(fromDefId).name} evolved into ${getCardDef(toDefId).name}!`);
    emit(g, { type: "evolve", cardUid: card.uid, fromDefId, toDefId });
  }
}

// ================================================================== effects

function applyEffects(g: Ctx, effects: Effect[], ctx: EffectCtx) {
  for (const ef of effects) {
    if (g.s.phase !== "combat") return;
    applyEffect(g, ef, ctx);
  }
}

function resolveTargets(g: Ctx, to: EffectTarget, ctx: EffectCtx): Combatant[] {
  const c = combat(g);
  const side = ctx.source.side;
  const opp = opposing(c, side);
  const front = () => {
    const f = side === "monster" ? frontOf(opp) : opp[0];
    return f ? [f] : [];
  };
  switch (to) {
    case "self":
      return ctx.source.kind === "trainer" ? [] : [ctx.source];
    case "allies":
      return alliesOf(c, side);
    case "frontAlly": {
      const a = alliesOf(c, side)[0];
      return a ? [a] : [];
    }
    case "front":
      return front();
    case "back": {
      const b = side === "monster" ? backOf(opp) : opp[opp.length - 1];
      return b ? [b] : [];
    }
    case "all":
      return opp;
    case "random":
      return opp.length ? [g.rng.pick(opp)] : [];
    case "target":
      if (ctx.target && ctx.target.hp > 0) return [ctx.target];
      return side === "monster" ? front() : [];
  }
}

function applyEffect(g: Ctx, ef: Effect, ctx: EffectCtx) {
  const c = combat(g);
  const src = ctx.source;
  switch (ef.kind) {
    case "damage": {
      const times = ef.times ?? 1;
      for (let i = 0; i < times; i++) {
        if (src.kind === "monster" && src.hp <= 0) break;
        for (const t of resolveTargets(g, ef.to ?? "target", ctx)) {
          if (t.hp <= 0) continue;
          const base = ef.perTargetStatus
            ? (t.statuses[ef.perTargetStatus.status] ?? 0) * ef.perTargetStatus.multiplier
            : ef.perFrontAllyBlock !== undefined
              ? (frontOf(alliesOf(c, src.side))?.block ?? 0) * ef.perFrontAllyBlock
              : ef.amount;
          const amount = calcDamage(base, src, t, ctx.attackType, ef.strengthMultiplier ?? 1);
          dealAttackDamage(g, src, t, amount, ctx.attackType);
        }
      }
      break;
    }
    case "block":
      for (const t of resolveTargets(g, ef.to ?? "self", ctx)) gainBlock(g, t, ef.amount);
      break;
    case "heal":
      for (const t of resolveTargets(g, ef.to ?? "self", ctx)) healUnit(g, t, ef.amount);
      break;
    case "maxHp":
      for (const t of resolveTargets(g, ef.to ?? "self", ctx)) {
        if (t.hp <= 0) continue;
        t.maxHp += ef.amount;
        log(g, `${t.name} gains ${ef.amount} max HP.`);
        emit(g, { type: "heal", who: t.id, amount: 0, hp: t.hp, maxHp: t.maxHp });
      }
      break;
    case "status":
      for (const t of resolveTargets(g, ef.to, ctx)) applyStatus(g, t, ef.status, ef.amount);
      break;
    case "draw":
      if (src.side === "player") drawCards(g, ef.amount);
      break;
    case "energy":
      if (src.side === "player") {
        c.energy += ef.amount;
        log(g, `Gained ${ef.amount} energy.`);
        emit(g, { type: "energy", amount: ef.amount, energy: c.energy });
      }
      break;
    case "loseHp":
      for (const t of resolveTargets(g, ef.to ?? "self", ctx)) {
        if (t.hp <= 0) continue;
        const amount = Math.min(ef.amount, t.hp);
        log(g, `${t.name} loses ${amount} HP.`);
        emit(g, { type: "hpLoss", who: t.id, amount, hp: t.hp - amount });
        loseHp(g, t, amount, src);
      }
      break;
    case "petAttack":
      for (const t of resolveTargets(g, ef.to ?? "target", ctx)) {
        if (t.kind === "pet" && t.hp > 0) petAttack(g, t as PetInstance);
      }
      break;
    case "reposition":
      for (const t of resolveTargets(g, ef.to ?? "target", ctx)) {
        const line: Combatant[] | null = t.kind === "pet" ? c.pets : t.kind === "monster" ? c.monsters : null;
        if (!line) continue;
        const i = line.indexOf(t);
        if (i < 0) continue;
        line.splice(i, 1);
        if (ef.position === "front") line.unshift(t);
        else line.push(t);
        log(g, `${t.name} moves to the ${ef.position}.`);
        emit(g, { type: "reposition", side: t.side, order: line.map((u) => u.id) });
      }
      break;
    case "returnToHand":
      for (const t of resolveTargets(g, ef.to ?? "target", ctx)) {
        if (t.kind !== "pet") continue;
        const pet = t as PetInstance;
        const i = c.pets.indexOf(pet);
        if (i < 0) continue;
        c.pets.splice(i, 1);
        const card: CardInstance = { uid: pet.cardUid, defId: pet.defId };
        if (c.hand.length < MAX_HAND_SIZE) c.hand.push(card);
        else c.discardPile.push(card);
        log(g, `${pet.name} returns to your hand.`);
        emit(g, { type: "returnToHand", petId: pet.id, order: c.pets.map((p) => p.id) });
      }
      break;
    case "revive": {
      if (src.side !== "player") break;
      const n = ef.amount === "all" ? c.faintedPile.length : ef.amount;
      for (let i = 0; i < n; i++) {
        const card = c.faintedPile[c.faintedPile.length - 1];
        if (!card) break;
        const revived = getCardDef(card.defId);
        if (ef.toField) {
          if (c.pets.length >= c.fieldSize) break;
          c.faintedPile.pop();
          log(g, `${revived.name} is back on its feet.`);
          emit(g, { type: "revive", cardUid: card.uid, defId: card.defId, toHand: false });
          placePet(g, card, 0);
        } else {
          c.faintedPile.pop();
          if (c.hand.length < MAX_HAND_SIZE) c.hand.push(card);
          else c.discardPile.push(card);
          log(g, `${revived.name} returns to your hand.`);
          emit(g, { type: "revive", cardUid: card.uid, defId: card.defId, toHand: true });
        }
      }
      break;
    }
    case "summon": {
      if (src.side !== "monster") break;
      if (c.monsters.length >= MAX_MONSTERS) {
        log(g, "There is no room for more monsters.");
        break;
      }
      const m = spawnMonster(g, ef.monster);
      chooseMonsterMove(g, m);
      log(g, `${src.name} summons ${m.name}.`);
      emit(g, { type: "summon", monster: structuredClone(m), order: c.monsters.map((u) => u.id) });
      break;
    }
    case "conditional":
      if (evalCondition(ctx, ef.condition)) applyEffects(g, ef.then, ctx);
      else if (ef.else) applyEffects(g, ef.else, ctx);
      break;
    default: {
      const never: never = ef;
      throw new Error(`Unknown effect ${JSON.stringify(never)}`);
    }
  }
}

function evalCondition(ctx: EffectCtx, cond: Condition): boolean {
  switch (cond.type) {
    case "targetHasStatus":
      return (ctx.target?.statuses[cond.status] ?? 0) > 0;
    case "selfHasStatus":
      return ctx.source.kind !== "trainer" && (ctx.source.statuses[cond.status] ?? 0) > 0;
    case "targetIsType":
      return ctx.target?.type === cond.element;
  }
}

export function isDebuff(status: StatusId, amount: number): boolean {
  if (DEBUFFS.includes(status)) return amount > 0;
  if (status === "strength") return amount < 0;
  return false;
}

function applyStatus(g: Ctx, who: Combatant, status: StatusId, amount: number) {
  if (amount === 0) return;
  if (who.hp <= 0) return;
  const next = (who.statuses[status] ?? 0) + amount;
  if (next === 0 && status !== "strength") delete who.statuses[status];
  else who.statuses[status] = next;
  if (amount > 0) log(g, `${who.name} gains ${amount} ${status} (now ${next}).`);
  else log(g, `${who.name} loses ${-amount} ${status} (now ${next}).`);
  emit(g, { type: "status", who: who.id, status, amount, value: next });
}

function gainBlock(g: Ctx, who: Combatant, amount: number) {
  if (amount <= 0 || who.hp <= 0) return;
  who.block += amount;
  log(g, `${who.name} gains ${amount} block (now ${who.block}).`);
  emit(g, { type: "block", who: who.id, amount, block: who.block });
}

function healUnit(g: Ctx, who: Combatant, amount: number) {
  if (amount <= 0 || who.hp <= 0) return;
  const healed = Math.min(amount, who.maxHp - who.hp);
  if (healed <= 0) return;
  who.hp += healed;
  log(g, `${who.name} heals ${healed} (now ${who.hp}/${who.maxHp}).`);
  emit(g, { type: "heal", who: who.id, amount: healed, hp: who.hp, maxHp: who.maxHp });
}

/** HP loss that ignores block. */
function loseHp(g: Ctx, who: Combatant, amount: number, source?: Unit) {
  if (amount <= 0) return;
  who.hp = Math.max(0, who.hp - amount);
  if (who.hp <= 0) onDeath(g, who, source);
}

/** Non-attack damage (retaliation): reduced by block, triggers nothing but death. */
function dealDamage(g: Ctx, who: Combatant, amount: number, source?: Unit) {
  if (who.hp <= 0 || amount <= 0) return;
  const blocked = Math.min(who.block, amount);
  who.block -= blocked;
  const unblocked = amount - blocked;
  log(g, `${who.name} takes ${unblocked} damage${blocked ? ` (${blocked} blocked)` : ""}.`);
  who.hp = Math.max(0, who.hp - unblocked);
  emit(g, {
    type: "hit",
    sourceId: source?.id ?? who.id,
    targetId: who.id,
    amount: unblocked,
    blocked,
    hp: who.hp,
    block: who.block,
    indirect: true,
  });
  if (who.hp <= 0) onDeath(g, who, source);
}

/** Damage from an attack card, pet attack or monster move. Triggers on-hit effects. */
function dealAttackDamage(
  g: Ctx,
  attacker: Unit,
  defender: Combatant,
  amount: number,
  attackType: ElementType | null,
) {
  if (defender.hp <= 0) return;
  const blocked = Math.min(defender.block, amount);
  defender.block -= blocked;
  const unblocked = amount - blocked;
  const effectiveness = typeMultiplier(attackType, defender.type);
  const note = effectiveness === 2 ? " Super effective!" : effectiveness === 0.5 ? " Not very effective." : "";
  log(
    g,
    `${attacker.name} hits ${defender.name} for ${unblocked}${blocked ? ` (${blocked} blocked)` : ""}.${note}`,
  );
  const lost = Math.min(unblocked, defender.hp);
  if (unblocked > 0) defender.hp = Math.max(0, defender.hp - unblocked);
  emit(g, {
    type: "hit",
    sourceId: attacker.id,
    targetId: defender.id,
    amount: unblocked,
    blocked,
    hp: defender.hp,
    block: defender.block,
    effectiveness,
  });
  if (attacker.kind === "pet" && lost > 0) {
    addEvoProgress(g, attacker as PetInstance, "damageDealt", lost);
  }
  if (defender.kind === "pet") {
    const pet = defender as PetInstance;
    const retaliate = (petPassive(pet).retaliate ?? 0) + (combat(g).bonuses.petRetaliate ?? 0);
    if (retaliate > 0 && attacker.kind !== "trainer" && attacker.hp > 0 && attacker !== defender) {
      log(g, `${pet.name} strikes back.`);
      dealDamage(g, attacker, retaliate, pet);
    }
    if (unblocked > 0 && pet.hp > 0) runTrigger(g, pet, "onDamaged", attacker.kind === "trainer" ? null : attacker);
  }
  if (defender.hp <= 0) onDeath(g, defender, attacker);
}

function onDeath(g: Ctx, who: Combatant, killer?: Unit) {
  if (who.kind === "pet") {
    faintPet(g, who as PetInstance);
    return;
  }
  emit(g, { type: "death", who: who.id });
  log(g, `${who.name} is defeated.`);
  if (killer?.kind === "pet") addEvoProgress(g, killer as PetInstance, "kills", 1);
}

function faintPet(g: Ctx, pet: PetInstance) {
  const c = combat(g);
  if (!c.pets.includes(pet)) return;
  log(g, `${pet.name} fainted.`);
  loseLife(g, "faint");
  runTrigger(g, pet, "onFaint", frontOf(opposing(c, "player")) ?? null);
  runPowerHooks(g, "petFaint");
  const i = c.pets.indexOf(pet);
  if (i >= 0) c.pets.splice(i, 1);
  c.faintedPile.push({ uid: pet.cardUid, defId: pet.defId });
  emit(g, { type: "petFaint", petId: pet.id, order: c.pets.map((p) => p.id) });
}

/**
 * Take one life. The run ends at 0, but the phase only flips in
 * `checkCombatEnd` so whatever is resolving finishes cleanly first.
 */
function loseLife(g: Ctx, reason: "faint" | "emptyField") {
  const { s } = g;
  s.lives = Math.max(0, s.lives - 1);
  log(g, `You lose a life (${s.lives}/${s.maxLives} left).`);
  emit(g, { type: "lifeLost", lives: s.lives, reason });
}
