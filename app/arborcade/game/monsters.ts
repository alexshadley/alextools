import { MAX_MONSTERS, type Effect, type ElementType, type MonsterMove, type Statuses, type StatusId } from "./types";
import type { Rng } from "./rng";

export interface MonsterDef {
  id: string;
  name: string;
  type: ElementType;
  /** Inclusive HP range; rolled when the encounter starts. */
  hp: [number, number];
  statuses?: Statuses;
  block?: number;
  /**
   * Every move this monster can make. Each round one is drawn at random by
   * weight (repeats allowed; a single move is fine); a summon is skipped while
   * the monster line is full. The whole list is shown to the player.
   */
  moves: MonsterMove[];
}

export interface PickContext {
  /** Number of monsters currently in the line, dead or alive. */
  lineSize: number;
  rng: Rng;
}

/** Draw the next move from a moveset. Deterministic given the rng state. */
export function pickMove(def: MonsterDef, ctx: PickContext): MonsterMove {
  const room = ctx.lineSize < MAX_MONSTERS;
  let pool = def.moves.filter((m) => room || !m.effects.some((e) => e.kind === "summon"));
  if (pool.length === 0) pool = def.moves;
  const total = pool.reduce((s, m) => s + (m.weight ?? 1), 0);
  let r = ctx.rng.float() * total;
  for (const m of pool) {
    r -= m.weight ?? 1;
    if (r < 0) return m;
  }
  return pool[pool.length - 1];
}

// --------------------------------------------------------------- helpers

const move = (id: string, weight: number, effects: Effect[]): MonsterMove => ({ id, weight, effects });
const hit = (amount: number, times = 1): Effect => ({ kind: "damage", amount, times, to: "target" });
const hitAll = (amount: number): Effect => ({ kind: "damage", amount, to: "all" });
const hitBack = (amount: number): Effect => ({ kind: "damage", amount, to: "back" });
const block = (amount: number): Effect => ({ kind: "block", amount, to: "self" });
const heal = (amount: number): Effect => ({ kind: "heal", amount, to: "self" });
const buff = (status: StatusId, amount: number): Effect => ({ kind: "status", status, amount, to: "self" });
const debuff = (status: StatusId, amount: number): Effect => ({ kind: "status", status, amount, to: "target" });
const debuffAll = (status: StatusId, amount: number): Effect => ({ kind: "status", status, amount, to: "all" });
const summon = (monster: string): Effect => ({ kind: "summon", monster });
const shove = (): Effect => ({ kind: "reposition", to: "front", position: "back" });

// --------------------------------------------------------------- monsters

const defs: MonsterDef[] = [
  // ====================================================================== fire
  {
    id: "flame_imp",
    name: "Flame Imp",
    type: "fire",
    hp: [30, 36],
    moves: [move("scratch", 55, [hit(9)]), move("fire_spit", 45, [hit(5), debuff("burn", 2)])],
  },
  {
    id: "magma_slug",
    name: "Magma Slug",
    type: "fire",
    hp: [55, 66],
    moves: [
      move("ooze", 50, [hit(10)]),
      move("harden", 25, [block(5), buff("strength", 1)]),
      move("eruption", 25, [hitAll(8)]),
    ],
  },
  {
    id: "ash_hound",
    name: "Ash Hound",
    type: "fire",
    hp: [76, 86],
    moves: [
      move("bite", 40, [hit(14)]),
      move("howl", 25, [buff("strength", 2)]),
      move("pounce", 35, [hitBack(18)]),
    ],
  },
  {
    id: "cinder_golem",
    name: "Cinder Golem",
    type: "fire",
    hp: [139, 152],
    moves: [
      move("slam", 40, [hit(21)]),
      move("molten_armor", 35, [block(8), buff("strength", 1)]),
      move("meltdown", 25, [hit(26), debuff("burn", 3)]),
    ],
  },
  {
    id: "volcanic_titan",
    name: "Volcanic Titan",
    type: "fire",
    hp: [330, 330],
    moves: [
      move("stomp", 30, [hit(25)]),
      move("lava_rain", 25, [hitAll(10), debuffAll("burn", 2)]),
      move("quake", 20, [hitBack(24)]),
      move("smolder", 25, [buff("strength", 3), block(10)]),
    ],
  },
  // --- second wave, weak to brutal
  {
    id: "ember_bat",
    name: "Ember Bat",
    type: "fire",
    hp: [20, 24],
    moves: [move("flit", 50, [hit(6)]), move("singe", 30, [hit(3), debuff("burn", 2)]), move("swoop", 20, [hitBack(7)])],
  },
  {
    id: "lava_lizard",
    name: "Lava Lizard",
    type: "fire",
    hp: [62, 72],
    moves: [
      move("tail_whip", 45, [hit(13)]),
      move("bask", 25, [block(6), buff("strength", 1)]),
      move("flame_breath", 30, [hitAll(7), debuffAll("burn", 1)]),
    ],
  },
  {
    id: "fire_elemental",
    name: "Fire Elemental",
    type: "fire",
    hp: [95, 108],
    moves: [
      move("flare", 40, [hit(17)]),
      move("combust", 35, [hitAll(11), debuffAll("burn", 2)]),
      move("blaze_up", 25, [buff("strength", 2), block(6)]),
    ],
  },
  {
    id: "hellhound",
    name: "Hellhound",
    type: "fire",
    hp: [115, 130],
    moves: [
      move("maul", 40, [hit(10, 2)]),
      move("inferno_howl", 25, [buff("strength", 3)]),
      move("char", 35, [hit(16), debuff("burn", 3)]),
    ],
  },
  {
    id: "magma_colossus",
    name: "Magma Colossus",
    type: "fire",
    hp: [190, 210],
    moves: [
      move("crush", 30, [hit(26)]),
      move("molten_core", 25, [block(12), buff("strength", 2)]),
      move("eruption", 25, [hitAll(14), debuffAll("burn", 2)]),
      move("smash_back", 20, [hitBack(24)]),
    ],
  },
  {
    id: "obsidian_wyrm",
    name: "Obsidian Wyrm",
    type: "fire",
    hp: [360, 360],
    moves: [
      move("bite", 30, [hit(27)]),
      move("lava_breath", 25, [hitAll(14), debuffAll("burn", 3)]),
      move("tail_sweep", 20, [hitBack(26)]),
      move("molten_scales", 25, [block(16), buff("strength", 2)]),
    ],
  },

  // ===================================================================== plant
  {
    id: "sporeling",
    name: "Sporeling",
    type: "plant",
    hp: [25, 30],
    moves: [move("nibble", 55, [hit(8)]), move("spores", 45, [debuff("poison", 2)])],
  },
  {
    id: "thornvine",
    name: "Thornvine",
    type: "plant",
    hp: [51, 61],
    moves: [
      move("lash", 45, [hit(12)]),
      move("entangle", 35, [hit(8), debuff("weak", 1)]),
      move("root", 20, [block(6)]),
    ],
  },
  {
    id: "mandrake",
    name: "Mandrake",
    type: "plant",
    hp: [71, 80],
    moves: [
      move("bite", 50, [hit(12)]),
      move("shriek", 25, [debuffAll("weak", 2)]),
      move("regrow", 25, [heal(8), block(4)]),
    ],
  },
  {
    id: "carnivine",
    name: "Carnivine",
    type: "plant",
    hp: [126, 141],
    moves: [
      move("chomp", 30, [hit(18)]),
      move("digest", 30, [hit(10), debuff("poison", 3)]),
      move("swallow", 20, [hit(25)]),
      move("spit", 20, [hitBack(14)]),
    ],
  },
  {
    id: "elder_treant",
    name: "Elder Treant",
    type: "plant",
    hp: [350, 350],
    moves: [
      move("crush", 30, [hit(28)]),
      move("rootquake", 25, [hitAll(18)]),
      move("bark", 25, [block(15), buff("strength", 2)]),
      move("seed", 20, [summon("sporeling")]),
    ],
  },
  // --- second wave
  {
    id: "thorn_sprite",
    name: "Thorn Sprite",
    type: "plant",
    hp: [22, 26],
    moves: [move("prick", 50, [hit(6)]), move("toxin", 30, [debuff("poison", 2)]), move("skitter", 20, [hitBack(6)])],
  },
  {
    id: "bog_shambler",
    name: "Bog Shambler",
    type: "plant",
    hp: [66, 76],
    moves: [
      move("slam", 45, [hit(13)]),
      move("rot", 30, [hit(7), debuff("poison", 3)]),
      move("mend", 25, [heal(10)]),
    ],
  },
  {
    id: "venus_maw",
    name: "Venus Maw",
    type: "plant",
    hp: [92, 104],
    moves: [
      move("chomp", 40, [hit(18)]),
      move("acid", 35, [hitAll(9), debuffAll("poison", 2)]),
      move("lure", 25, [debuff("vulnerable", 2)]),
    ],
  },
  {
    id: "treant_guard",
    name: "Treant Guard",
    type: "plant",
    hp: [120, 135],
    moves: [
      move("crush", 35, [hit(21)]),
      move("bark", 25, [block(14), buff("strength", 1)]),
      move("spore_burst", 20, [debuffAll("poison", 4)]),
      move("root_slam", 20, [hitAll(12)]),
    ],
  },
  {
    id: "moss_titan",
    name: "Moss Titan",
    type: "plant",
    hp: [180, 200],
    moves: [
      move("boulder_fist", 30, [hit(24)]),
      move("regrow", 25, [heal(20), block(8)]),
      move("quake", 25, [hitAll(13)]),
      move("spore_cloud", 20, [debuffAll("poison", 3), debuffAll("weak", 1)]),
    ],
  },

  // ===================================================================== water
  {
    id: "puddle_frog",
    name: "Puddle Frog",
    type: "water",
    hp: [28, 33],
    moves: [move("lick", 55, [hit(8)]), move("tongue", 45, [hitBack(10)])],
  },
  {
    id: "tide_crab",
    name: "Tide Crab",
    type: "water",
    hp: [61, 71],
    moves: [
      move("pinch", 40, [hit(10)]),
      move("shell", 25, [block(8)]),
      move("clamp", 35, [hit(16), debuff("vulnerable", 1)]),
    ],
  },
  {
    id: "drowned_spirit",
    name: "Drowned Spirit",
    type: "water",
    hp: [66, 76],
    moves: [
      move("grasp", 40, [hit(10)]),
      move("haunt", 35, [hitBack(12)]),
      move("wail", 25, [debuffAll("weak", 1)]),
    ],
  },
  {
    id: "kraken_spawn",
    name: "Kraken Spawn",
    type: "water",
    hp: [139, 152],
    moves: [
      move("tentacle", 30, [hit(10, 2)]),
      move("crush", 30, [hit(25)]),
      move("whirlpool", 25, [hitAll(8)]),
      move("ink", 15, [debuffAll("weak", 2), shove()]),
    ],
  },
  {
    id: "leviathan",
    name: "Leviathan",
    type: "water",
    hp: [380, 380],
    moves: [
      move("tidal_crush", 30, [hit(21)]),
      move("deluge", 25, [hitAll(12)]),
      move("deep_breath", 25, [block(12), buff("strength", 2)]),
      move("drown", 20, [hitBack(18)]),
    ],
  },
  // --- second wave
  {
    id: "river_eel",
    name: "River Eel",
    type: "electric",
    hp: [22, 27],
    moves: [move("zap", 50, [hit(7)]), move("coil", 30, [hitBack(8)]), move("slick", 20, [debuff("weak", 1)])],
  },
  {
    id: "mire_toad",
    name: "Mire Toad",
    type: "water",
    hp: [64, 74],
    moves: [
      move("slurp", 40, [hit(12)]),
      move("croak", 25, [debuffAll("weak", 1), block(6)]),
      move("bounce", 35, [hit(7, 2)]),
    ],
  },
  {
    id: "tide_wraith",
    name: "Tide Wraith",
    type: "water",
    hp: [90, 102],
    moves: [
      move("drag", 35, [hitBack(16)]),
      move("drown", 40, [hit(15), debuff("vulnerable", 1)]),
      move("mist", 25, [debuffAll("weak", 2), block(8)]),
    ],
  },
  {
    id: "abyssal_eel",
    name: "Abyssal Eel",
    type: "electric",
    hp: [112, 126],
    moves: [
      move("shock", 40, [hit(11, 2)]),
      move("constrict", 30, [hit(18), debuff("weak", 2)]),
      move("surge", 30, [hitAll(12)]),
    ],
  },
  {
    id: "storm_serpent",
    name: "Storm Serpent",
    type: "electric",
    hp: [185, 205],
    moves: [
      move("lightning", 30, [hit(14, 2)]),
      move("tempest", 25, [hitAll(12), debuffAll("weak", 1)]),
      move("coil_up", 25, [block(14), buff("strength", 2)]),
      move("undertow", 20, [shove(), hit(16)]),
    ],
  },

  // ===================================================================== earth
  // Walls with fists: block, shoves, and heavy slams.
  {
    id: "rock_beetle",
    name: "Rock Beetle",
    type: "earth",
    hp: [26, 31],
    moves: [move("bite", 50, [hit(7)]), move("shell", 30, [block(5)]), move("roll", 20, [hitBack(7)])],
  },
  {
    id: "tunnel_mole",
    name: "Tunnel Mole",
    type: "earth",
    hp: [54, 64],
    moves: [
      move("claw", 45, [hit(12)]),
      move("ambush", 30, [hitBack(12)]),
      move("dig_in", 25, [block(8)]),
    ],
  },
  {
    id: "stone_golem",
    name: "Stone Golem",
    type: "earth",
    hp: [74, 84],
    moves: [
      move("pound", 45, [hit(12)]),
      move("harden", 30, [block(8)]),
      move("boulder", 25, [hitAll(7)]),
    ],
  },
  {
    id: "boulder_tortoise",
    name: "Boulder Tortoise",
    type: "earth",
    hp: [120, 134],
    block: 6,
    moves: [
      move("snap", 35, [hit(17)]),
      move("shell_up", 30, [block(12), buff("strength", 1)]),
      move("quake", 35, [hitAll(10)]),
    ],
  },
  {
    id: "granite_guardian",
    name: "Granite Guardian",
    type: "earth",
    hp: [140, 152],
    block: 8,
    moves: [
      move("pound", 40, [hit(21)]),
      move("fortify", 30, [block(12), buff("strength", 1)]),
      move("tremor", 30, [hitAll(9), shove()]),
    ],
  },
  {
    id: "mountain_troll",
    name: "Mountain Troll",
    type: "earth",
    hp: [188, 208],
    moves: [
      move("club", 30, [hit(26)]),
      move("regenerate", 20, [heal(16), block(8)]),
      move("boulder_toss", 25, [hitBack(22)]),
      move("stomp", 25, [hitAll(13)]),
    ],
  },
  {
    id: "earthshaker",
    name: "Earthshaker",
    type: "earth",
    hp: [360, 360],
    block: 10,
    moves: [
      move("crush", 30, [hit(26)]),
      move("quake", 25, [hitAll(14), shove()]),
      move("bedrock", 25, [block(18), buff("strength", 2)]),
      move("landslide", 20, [hitBack(24), debuffAll("weak", 1)]),
    ],
  },

  // ================================================================== electric
  // Fast and twitchy: multi-hits and Weak. The eels and the Storm Serpent
  // live here too (see the water section for their defs).
  {
    id: "static_hare",
    name: "Static Hare",
    type: "electric",
    hp: [50, 58],
    moves: [
      move("kick", 45, [hit(11)]),
      move("zap", 35, [hit(6), debuff("weak", 1)]),
      move("charge_up", 20, [buff("strength", 2)]),
    ],
  },
  {
    id: "spark_wisp",
    name: "Spark Wisp",
    type: "electric",
    hp: [70, 80],
    moves: [
      move("arc", 40, [hit(7, 2)]),
      move("flash", 30, [hitAll(6)]),
      move("crackle", 30, [hit(10), debuffAll("weak", 1)]),
    ],
  },
  {
    id: "thunderbird",
    name: "Thunderbird",
    type: "electric",
    hp: [136, 150],
    moves: [
      move("dive", 35, [hit(20)]),
      move("lightning", 30, [hit(8, 3)]),
      move("gale", 20, [hitAll(9), debuffAll("weak", 1)]),
      move("roost", 15, [block(8), buff("strength", 2)]),
    ],
  },
  {
    id: "tempest_wyvern",
    name: "Tempest Wyvern",
    type: "electric",
    hp: [340, 340],
    moves: [
      move("thunder_bite", 30, [hit(24)]),
      move("storm_call", 25, [hitAll(11), debuffAll("weak", 1)]),
      move("chain_lightning", 25, [hit(9, 3)]),
      move("updraft", 20, [block(12), buff("strength", 3)]),
    ],
  },

  // ======================================================================= ice
  // Slow, cold and patient: Frozen stops a pet from attacking for a round.
  {
    id: "frost_pup",
    name: "Frost Pup",
    type: "ice",
    hp: [24, 29],
    moves: [
      move("nip", 55, [hit(7)]),
      move("chill", 25, [hit(3), debuff("weak", 1)]),
      move("frost_breath", 20, [debuff("frozen", 1)]),
    ],
  },
  {
    id: "snow_wolf",
    name: "Snow Wolf",
    type: "ice",
    hp: [56, 66],
    moves: [
      move("bite", 45, [hit(12)]),
      move("howl", 25, [buff("strength", 1), block(4)]),
      move("cold_snap", 30, [hit(6), debuff("frozen", 1)]),
    ],
  },
  {
    id: "rime_spirit",
    name: "Rime Spirit",
    type: "ice",
    hp: [68, 78],
    moves: [
      move("grasp", 40, [hit(11)]),
      move("freezing_wail", 30, [debuffAll("weak", 1), debuff("frozen", 1)]),
      move("hail", 30, [hitAll(7)]),
    ],
  },
  {
    id: "yeti",
    name: "Yeti",
    type: "ice",
    hp: [118, 132],
    moves: [
      move("smash", 40, [hit(19)]),
      move("icy_grip", 30, [hit(10), debuff("frozen", 1)]),
      move("blizzard", 30, [hitAll(10), debuffAll("weak", 1)]),
    ],
  },
  {
    id: "frost_golem",
    name: "Frost Golem",
    type: "ice",
    hp: [138, 150],
    moves: [
      move("slam", 40, [hit(20)]),
      move("glaciate", 15, [debuffAll("frozen", 1)]),
      move("ice_armor", 25, [block(10), buff("strength", 1)]),
      move("shard_burst", 20, [hitAll(9)]),
    ],
  },
  {
    id: "ice_wyrm",
    name: "Ice Wyrm",
    type: "ice",
    hp: [185, 205],
    moves: [
      move("crush", 30, [hit(25)]),
      move("frost_breath", 25, [hitAll(12), debuff("frozen", 1)]),
      move("coil", 25, [block(14), buff("strength", 2)]),
      move("tail_sweep", 20, [hitBack(22)]),
    ],
  },
  {
    id: "glacial_colossus",
    name: "Glacial Colossus",
    type: "ice",
    hp: [350, 350],
    moves: [
      move("stomp", 30, [hit(24)]),
      move("deep_freeze", 20, [debuffAll("frozen", 1), block(10)]),
      move("avalanche", 25, [hitAll(13)]),
      move("permafrost", 25, [block(14), buff("strength", 3)]),
    ],
  },
];

export const MONSTERS: Record<string, MonsterDef> = Object.fromEntries(defs.map((d) => [d.id, d]));

export function getMonsterDef(id: string): MonsterDef {
  const def = MONSTERS[id];
  if (!def) throw new Error(`Unknown monster: ${id}`);
  return def;
}
