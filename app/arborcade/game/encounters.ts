import type { Rng } from "./rng";
import type { ElementType, NodeKind } from "./types";
import { getMonsterDef } from "./monsters";

export interface EncounterDef {
  id: string;
  name: string;
  /** Monster def ids, front to back. */
  monsters: string[];
}

const defs: EncounterDef[] = [
  // ------------------------------------------------- area 1: The Outskirts
  // band 0 (rows 0-2): weak
  { id: "imp", name: "Flame Imp", monsters: ["flame_imp"] },
  { id: "sporelings", name: "Sporelings", monsters: ["sporeling", "sporeling"] },
  { id: "frogs", name: "Puddle Frogs", monsters: ["puddle_frog", "puddle_frog"] },
  { id: "beetles", name: "Rock Beetles", monsters: ["rock_beetle", "rock_beetle"] },
  { id: "frost_pups", name: "Frost Pups", monsters: ["frost_pup", "frost_pup"] },
  { id: "imp_and_frog", name: "Imp & Frog", monsters: ["flame_imp", "puddle_frog"] },
  { id: "bat_and_beetle", name: "Bat & Beetle", monsters: ["ember_bat", "rock_beetle"] },
  { id: "eel_and_sporeling", name: "Eel & Sporeling", monsters: ["river_eel", "sporeling"] },
  { id: "stray_critters", name: "Stray Critters", monsters: ["ember_bat", "river_eel", "frost_pup"] },
  // band 1 (rows 3-5): easy
  { id: "thornvine", name: "Thornvine", monsters: ["thornvine", "thorn_sprite"] },
  { id: "tide_crab", name: "Tide Crab", monsters: ["tide_crab", "river_eel"] },
  { id: "magma_slug", name: "Magma Slug", monsters: ["magma_slug", "ember_bat"] },
  { id: "tunnel_mole", name: "Tunnel Mole", monsters: ["tunnel_mole", "rock_beetle"] },
  { id: "slug_and_frogs", name: "Slug & Frogs", monsters: ["magma_slug", "puddle_frog", "puddle_frog"] },
  { id: "vine_and_imps", name: "Vine & Imps", monsters: ["thornvine", "flame_imp", "flame_imp"] },
  { id: "hare_and_sprites", name: "Hare & Sprites", monsters: ["static_hare", "thorn_sprite", "thorn_sprite"] },
  { id: "wolf_and_pups", name: "Snow Wolf & Pups", monsters: ["snow_wolf", "frost_pup", "frost_pup"] },
  { id: "sprite_and_eels", name: "Sprite & Eels", monsters: ["thorn_sprite", "river_eel", "river_eel"] },
  { id: "mole_and_strays", name: "Mole & Strays", monsters: ["tunnel_mole", "ember_bat", "frost_pup"] },
  // band 2 (rows 6-8): mid
  { id: "thorn_patch", name: "Thorn Patch", monsters: ["thornvine", "thornvine"] },
  { id: "crab_and_frogs", name: "Crab & Frogs", monsters: ["tide_crab", "puddle_frog", "puddle_frog"] },
  { id: "tide_pool", name: "Tide Pool", monsters: ["mire_toad", "tide_crab"] },
  { id: "lizard_and_toad", name: "Lizard & Toad", monsters: ["lava_lizard", "mire_toad"] },
  { id: "mandrake_and_imps", name: "Mandrake & Imps", monsters: ["mandrake", "flame_imp", "flame_imp"] },
  { id: "golem_and_frogs", name: "Golem & Frogs", monsters: ["stone_golem", "puddle_frog", "puddle_frog"] },
  { id: "slug_crab_vine", name: "Mixed Menace", monsters: ["magma_slug", "tide_crab", "thornvine"] },
  { id: "wisp_and_sporelings", name: "Wisp & Sporelings", monsters: ["spark_wisp", "sporeling", "sporeling"] },
  { id: "spirit_and_sprites", name: "Rime Spirit & Sprites", monsters: ["rime_spirit", "thorn_sprite", "thorn_sprite"] },
  { id: "wolf_imp_frog", name: "Wolf, Imp & Frog", monsters: ["snow_wolf", "flame_imp", "puddle_frog"] },
  // elites
  { id: "cinder_golem", name: "Cinder Golem", monsters: ["cinder_golem", "sporeling"] },
  { id: "carnivine", name: "Carnivine", monsters: ["carnivine"] },
  { id: "kraken_spawn", name: "Kraken Spawn", monsters: ["kraken_spawn", "ember_bat"] },
  { id: "granite_guardian", name: "Granite Guardian", monsters: ["granite_guardian", "frost_pup"] },
  { id: "thunderbird", name: "Thunderbird", monsters: ["thunderbird", "rock_beetle"] },
  { id: "frost_golem", name: "Frost Golem", monsters: ["frost_golem"] },

  // ------------------------------------------------ area 2: The Deep Woods
  // band 0: mid
  { id: "spirit_and_sporelings", name: "Spirit & Sporelings", monsters: ["drowned_spirit", "sporeling", "sporeling"] },
  { id: "hound_and_frogs", name: "Hound & Frogs", monsters: ["ash_hound", "puddle_frog", "puddle_frog"] },
  { id: "shambler_and_bats", name: "Shambler & Bats", monsters: ["bog_shambler", "ember_bat", "ember_bat"] },
  { id: "golem_and_beetles", name: "Golem & Beetles", monsters: ["stone_golem", "rock_beetle", "rock_beetle"] },
  { id: "lizard_and_crab", name: "Lizard & Crab", monsters: ["lava_lizard", "tide_crab"] },
  { id: "mandrake_and_eels", name: "Mandrake & Eels", monsters: ["mandrake", "river_eel", "river_eel"] },
  { id: "toad_pond", name: "Toad Pond", monsters: ["mire_toad", "puddle_frog", "thorn_sprite"] },
  { id: "eel_swarm", name: "Eel Swarm", monsters: ["river_eel", "river_eel", "static_hare"] },
  { id: "wolf_and_slug", name: "Snow Wolf & Slug", monsters: ["snow_wolf", "magma_slug", "thorn_sprite"] },
  // band 1: hard
  { id: "spirits", name: "Drowned Spirits", monsters: ["drowned_spirit", "drowned_spirit", "river_eel"] },
  { id: "toad_chorus", name: "Toad Chorus", monsters: ["mire_toad", "mire_toad", "puddle_frog"] },
  { id: "elemental_and_sprites", name: "Elemental & Sprites", monsters: ["fire_elemental", "thorn_sprite", "thorn_sprite"] },
  { id: "maw_and_imps", name: "Maw & Imps", monsters: ["venus_maw", "flame_imp", "flame_imp"] },
  { id: "wraith_and_beetles", name: "Wraith & Beetles", monsters: ["tide_wraith", "rock_beetle", "rock_beetle"] },
  { id: "hound_and_mandrake", name: "Hound & Mandrake", monsters: ["ash_hound", "mandrake"] },
  { id: "golem_and_lizard", name: "Golem & Lizard", monsters: ["stone_golem", "lava_lizard", "puddle_frog"] },
  { id: "wraith_crab_imp", name: "Wraith, Crab & Imp", monsters: ["tide_wraith", "tide_crab", "flame_imp"] },
  { id: "yeti_and_hare", name: "Yeti & Hare", monsters: ["yeti", "static_hare"] },
  { id: "spirit_and_hound", name: "Spirit & Hound", monsters: ["drowned_spirit", "ash_hound"] },
  // band 2: harder
  { id: "golems", name: "Golems & Wisp", monsters: ["stone_golem", "stone_golem", "spark_wisp"] },
  { id: "elemental_and_toad", name: "Elemental & Toad", monsters: ["fire_elemental", "mire_toad", "ember_bat"] },
  { id: "maw_and_spirit", name: "Maw & Spirit", monsters: ["venus_maw", "drowned_spirit", "sporeling"] },
  { id: "wraith_and_lizard", name: "Wraith & Lizard", monsters: ["tide_wraith", "lava_lizard", "puddle_frog"] },
  { id: "hounds_and_shambler", name: "Hounds & Shambler", monsters: ["ash_hound", "ash_hound", "bog_shambler"] },
  { id: "elemental_and_mandrake", name: "Elemental & Mandrake", monsters: ["fire_elemental", "mandrake", "flame_imp"] },
  { id: "elemental_and_wraith", name: "Elemental & Wraith", monsters: ["fire_elemental", "tide_wraith"] },
  { id: "yeti_and_hound", name: "Yeti & Hound", monsters: ["yeti", "ash_hound", "frost_pup"] },
  { id: "deep_woods_menace", name: "Deep Woods Menace", monsters: ["boulder_tortoise", "mandrake", "lava_lizard"] },
  // elites
  { id: "magma_colossus", name: "Magma Colossus", monsters: ["magma_colossus", "puddle_frog"] },
  { id: "moss_titan", name: "Moss Titan", monsters: ["moss_titan", "ember_bat", "ember_bat"] },
  { id: "storm_serpent", name: "Storm Serpent", monsters: ["storm_serpent", "sporeling"] },
  { id: "frost_golem_and_lizard", name: "Frost Golem & Lizard", monsters: ["frost_golem", "lava_lizard"] },
  { id: "mountain_troll", name: "Mountain Troll", monsters: ["mountain_troll", "snow_wolf"] },
  { id: "ice_wyrm", name: "Ice Wyrm", monsters: ["ice_wyrm", "river_eel"] },
  { id: "kraken_and_hare", name: "Kraken Spawn & Hare", monsters: ["kraken_spawn", "static_hare"] },

  // ---------------------------------------------------- area 3: The Summit
  // band 0: hard+
  { id: "hellhound_and_toad", name: "Hellhound & Toad", monsters: ["hellhound", "mire_toad"] },
  { id: "guard_and_lizard", name: "Guard & Lizard", monsters: ["treant_guard", "lava_lizard"] },
  { id: "eel_and_mandrake", name: "Eel & Mandrake", monsters: ["abyssal_eel", "mandrake"] },
  { id: "yeti_and_strays", name: "Yeti & Strays", monsters: ["yeti", "lava_lizard", "puddle_frog"] },
  { id: "elementals_and_crab", name: "Elementals & Crab", monsters: ["fire_elemental", "fire_elemental", "tide_crab"] },
  { id: "tortoise_and_wisps", name: "Tortoise & Wisps", monsters: ["boulder_tortoise", "spark_wisp", "rime_spirit"] },
  { id: "yeti_and_wraith", name: "Yeti & Wraith", monsters: ["yeti", "tide_wraith", "sporeling"] },
  { id: "maw_elemental_spirit", name: "Maw, Elemental & Spirit", monsters: ["venus_maw", "fire_elemental", "drowned_spirit"] },
  // band 1: brutal
  { id: "hellhound_shambler_toad", name: "Hellhound, Shambler & Toad", monsters: ["hellhound", "bog_shambler", "mire_toad"] },
  { id: "guard_wraith_bat", name: "Guard, Wraith & Bat", monsters: ["treant_guard", "tide_wraith", "ember_bat"] },
  { id: "eel_elemental_sporeling", name: "Eel, Elemental & Sporeling", monsters: ["abyssal_eel", "fire_elemental", "sporeling"] },
  { id: "guard_lizard_crab", name: "Guard, Lizard & Crab", monsters: ["treant_guard", "lava_lizard", "tide_crab"] },
  { id: "hellhound_maw_eel", name: "Hellhound, Maw & Eel", monsters: ["hellhound", "venus_maw", "river_eel"] },
  { id: "tortoise_yeti_hare", name: "Tortoise, Yeti & Hare", monsters: ["boulder_tortoise", "yeti", "static_hare"] },
  { id: "wraith_guard_hound", name: "Wraith, Guard & Hound", monsters: ["tide_wraith", "treant_guard", "ash_hound"] },
  // band 2: brutal+
  { id: "hellhounds_and_toad", name: "Hellhounds & Toad", monsters: ["hellhound", "hellhound", "mire_toad"] },
  { id: "guards_and_lizard", name: "Treant Guards & Lizard", monsters: ["treant_guard", "treant_guard", "lava_lizard"] },
  { id: "eels_and_mandrake", name: "Abyssal Eels & Mandrake", monsters: ["abyssal_eel", "abyssal_eel", "mandrake"] },
  { id: "tortoise_elemental_wraith", name: "Tortoise, Elemental & Wraith", monsters: ["boulder_tortoise", "fire_elemental", "tide_wraith"] },
  { id: "summit_menace", name: "Summit Menace", monsters: ["hellhound", "treant_guard", "abyssal_eel"] },
  { id: "summit_company", name: "Summit Company", monsters: ["tide_wraith", "spark_wisp", "venus_maw", "boulder_tortoise"] },
  { id: "convergence", name: "Convergence", monsters: ["fire_elemental", "tide_wraith", "yeti"] },
  // elites
  { id: "colossus_and_wraith", name: "Colossus & Wraith", monsters: ["magma_colossus", "tide_wraith"] },
  { id: "titan_and_hellhound", name: "Titan & Hellhound", monsters: ["moss_titan", "hellhound"] },
  { id: "serpent_and_guard", name: "Serpent & Guard", monsters: ["storm_serpent", "treant_guard"] },
  { id: "granite_vanguard", name: "Granite Vanguard", monsters: ["granite_guardian", "fire_elemental", "drowned_spirit"] },
  { id: "troll_and_yeti", name: "Troll & Yeti", monsters: ["mountain_troll", "yeti"] },
  { id: "wyrm_and_golem", name: "Ice Wyrm & Golem", monsters: ["ice_wyrm", "stone_golem"] },
  { id: "thunderbird_and_tortoise", name: "Thunderbird & Tortoise", monsters: ["thunderbird", "boulder_tortoise"] },

  // --------------------------------------------------------------- bosses
  { id: "volcanic_titan", name: "Volcanic Titan", monsters: ["volcanic_titan"] },
  { id: "elder_treant", name: "Elder Treant", monsters: ["elder_treant"] },
  { id: "leviathan", name: "Leviathan", monsters: ["leviathan"] },
  { id: "obsidian_wyrm", name: "Obsidian Wyrm", monsters: ["obsidian_wyrm"] },
  { id: "earthshaker", name: "Earthshaker", monsters: ["earthshaker"] },
  { id: "tempest_wyvern", name: "Tempest Wyvern", monsters: ["tempest_wyvern"] },
  { id: "glacial_colossus", name: "Glacial Colossus", monsters: ["glacial_colossus"] },
];

export const ENCOUNTERS: Record<string, EncounterDef> = Object.fromEntries(defs.map((d) => [d.id, d]));

/** Distinct elemental types in a fight. */
export function encounterElements(def: EncounterDef): Set<ElementType> {
  return new Set(def.monsters.map((id) => getMonsterDef(id).type));
}

export function getEncounterDef(id: string): EncounterDef {
  const def = ENCOUNTERS[id];
  if (!def) throw new Error(`Unknown encounter: ${id}`);
  return def;
}

/** Three of these are drawn per run, one per area, and scaled by the area. */
export const BOSSES = [
  "volcanic_titan",
  "elder_treant",
  "leviathan",
  "obsidian_wyrm",
  "earthshaker",
  "tempest_wyvern",
  "glacial_colossus",
];

/**
 * Encounter pools per area. Regular fights draw from the band matching the
 * node's row (`BAND_ROWS` rows per band, bottom to top), so fights get harder
 * as you climb; elites have their own pool. Areas use disjoint pools and the
 * run also remembers every encounter fought (`usedEncounters`), so no
 * encounter repeats within a run. On top of that each area scales monster HP
 * and strength (see AREAS in map.ts).
 *
 * Most fights mix elements (see `encounterElements`): roughly half in the
 * first band, nearly all by the Summit, so a two-element deck faces fights
 * where neither type is a clean answer more often as the run goes on. Every
 * area's elite pool has one miniboss per element.
 */
export interface AreaPools {
  bands: string[][];
  elite: string[];
}

/** Rows per difficulty band within an area. */
export const BAND_ROWS = 3;

export const AREA_POOLS: AreaPools[] = [
  {
    bands: [
      ["imp", "sporelings", "frogs", "beetles", "frost_pups", "imp_and_frog", "bat_and_beetle", "eel_and_sporeling", "stray_critters"],
      ["thornvine", "tide_crab", "magma_slug", "tunnel_mole", "slug_and_frogs", "vine_and_imps", "hare_and_sprites", "wolf_and_pups", "sprite_and_eels", "mole_and_strays"],
      ["thorn_patch", "crab_and_frogs", "tide_pool", "lizard_and_toad", "mandrake_and_imps", "golem_and_frogs", "slug_crab_vine", "wisp_and_sporelings", "spirit_and_sprites", "wolf_imp_frog"],
    ],
    elite: ["cinder_golem", "carnivine", "kraken_spawn", "granite_guardian", "thunderbird", "frost_golem"],
  },
  {
    bands: [
      ["spirit_and_sporelings", "hound_and_frogs", "shambler_and_bats", "golem_and_beetles", "lizard_and_crab", "mandrake_and_eels", "toad_pond", "eel_swarm", "wolf_and_slug"],
      ["spirits", "toad_chorus", "elemental_and_sprites", "maw_and_imps", "wraith_and_beetles", "hound_and_mandrake", "golem_and_lizard", "wraith_crab_imp", "yeti_and_hare", "spirit_and_hound"],
      ["golems", "elemental_and_toad", "maw_and_spirit", "wraith_and_lizard", "hounds_and_shambler", "elemental_and_mandrake", "elemental_and_wraith", "yeti_and_hound", "deep_woods_menace"],
    ],
    elite: ["magma_colossus", "moss_titan", "storm_serpent", "frost_golem_and_lizard", "mountain_troll", "ice_wyrm", "kraken_and_hare"],
  },
  {
    bands: [
      ["hellhound_and_toad", "guard_and_lizard", "eel_and_mandrake", "yeti_and_strays", "elementals_and_crab", "tortoise_and_wisps", "yeti_and_wraith", "maw_elemental_spirit"],
      ["hellhound_shambler_toad", "guard_wraith_bat", "eel_elemental_sporeling", "guard_lizard_crab", "hellhound_maw_eel", "tortoise_yeti_hare", "wraith_guard_hound"],
      ["hellhounds_and_toad", "guards_and_lizard", "eels_and_mandrake", "tortoise_elemental_wraith", "summit_menace", "summit_company", "convergence"],
    ],
    elite: ["colossus_and_wraith", "titan_and_hellhound", "serpent_and_guard", "granite_vanguard", "troll_and_yeti", "wyrm_and_golem", "thunderbird_and_tortoise"],
  },
];

/** The band a row of an area falls in. */
export function bandForRow(area: number, row: number): number {
  const bands = AREA_POOLS[Math.min(area, AREA_POOLS.length - 1)].bands;
  return Math.min(bands.length - 1, Math.floor(Math.max(0, row) / BAND_ROWS));
}

/**
 * Pick an encounter for a node the player is entering. Prefers the node's own
 * band (or the elite pool) minus anything fought this run; if that is
 * exhausted, any unused encounter of the area of the same kind; only when the
 * whole area is used up may something repeat.
 */
export function rollEncounter(
  rng: Rng,
  area: number,
  kind: Exclude<NodeKind, "shop" | "rest" | "chest" | "boss">,
  row: number,
  used: string[],
): string {
  const pools = AREA_POOLS[Math.min(area, AREA_POOLS.length - 1)];
  const own = kind === "elite" ? pools.elite : pools.bands[bandForRow(area, row)];
  const wider = kind === "elite" ? pools.elite : pools.bands.flat();
  const fresh = own.filter((id) => !used.includes(id));
  if (fresh.length > 0) return rng.pick(fresh);
  const widerFresh = wider.filter((id) => !used.includes(id));
  if (widerFresh.length > 0) return rng.pick(widerFresh);
  return rng.pick(own);
}
