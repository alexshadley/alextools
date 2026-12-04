// Trinkets: always-on buffs carried for the rest of the run. Each one can be
// held once. They come from bosses (pick one of two), sometimes from elites
// and chests, and shops sell them.

import type { TrinketBonuses, TrinketDef } from "./types";

const defs: TrinketDef[] = [
  {
    id: "wide_collar",
    name: "Wide Collar",
    description: "Your field holds one more pet.",
    price: 180,
    bonuses: { fieldSize: 1 },
  },
  {
    id: "energy_crystal",
    name: "Energy Crystal",
    description: "Gain 1 extra Energy at the start of every turn.",
    price: 200,
    bonuses: { energy: 1 },
  },
  {
    id: "field_guide",
    name: "Field Guide",
    description: "Draw 1 extra card at the start of every turn.",
    price: 160,
    bonuses: { draw: 1 },
  },
  {
    id: "whetstone",
    name: "Whetstone",
    description: "All your pets have +1 Attack.",
    price: 150,
    bonuses: { petAttack: 1 },
  },
  {
    id: "hearty_medal",
    name: "Hearty Medal",
    description: "+2 max lives. Gain 2 lives when picked up.",
    price: 140,
    bonuses: { maxLives: 2 },
  },
  {
    id: "padded_vest",
    name: "Padded Vest",
    description: "Pets enter the field with 4 Block.",
    price: 150,
    bonuses: { petEnterBlock: 4 },
  },
  {
    id: "hearty_kibble",
    name: "Hearty Kibble",
    description: "All your pets have +4 max HP.",
    price: 160,
    bonuses: { petHp: 4 },
  },
  {
    id: "thorn_collar",
    name: "Thorn Collar",
    description: "Whenever a monster hits one of your pets, it takes 2 damage back.",
    price: 150,
    bonuses: { petRetaliate: 2 },
  },
  {
    id: "growth_charm",
    name: "Growth Charm",
    description: "Pets gain evolution progress twice as fast.",
    price: 170,
    bonuses: { evoSpeed: 1 },
  },
  {
    id: "lucky_coin",
    name: "Lucky Coin",
    description: "Every won fight pays 10 extra gold.",
    price: 120,
    bonuses: { fightGold: 10 },
  },
  {
    id: "bedroll",
    name: "Bedroll",
    description: "Rest sites recover 8 lives instead of 6.",
    price: 130,
    bonuses: { restLives: 2 },
  },
  {
    id: "four_leaf_clover",
    name: "Four-Leaf Clover",
    description: "Won fights offer a fourth card to choose from.",
    price: 140,
    bonuses: { rewardChoices: 1 },
  },
];

export const TRINKETS: Record<string, TrinketDef> = Object.fromEntries(defs.map((d) => [d.id, d]));
export const TRINKET_IDS: string[] = defs.map((d) => d.id);

export function getTrinketDef(id: string): TrinketDef {
  const def = TRINKETS[id];
  if (!def) throw new Error(`Unknown trinket: ${id}`);
  return def;
}

/** Sum of the bonuses of a set of trinkets. */
export function sumBonuses(ids: string[]): TrinketBonuses {
  const out: TrinketBonuses = {};
  for (const id of ids) {
    for (const [k, v] of Object.entries(getTrinketDef(id).bonuses) as [keyof TrinketBonuses, number][]) {
      out[k] = (out[k] ?? 0) + v;
    }
  }
  return out;
}
