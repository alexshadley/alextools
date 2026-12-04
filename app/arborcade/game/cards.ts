import type {
  CardDef,
  Effect,
  EffectTarget,
  ElementType,
  EvolutionCondition,
  PetAbility,
  Rarity,
  StarterType,
  StatusId,
} from "./types";

// Card pool. Six elemental types, each with a flavour:
//  - fire:     aggression, Burn, Strength, pets that hit hard and die loud.
//  - plant:    Poison, healing, growth, pets that outlast the fight.
//  - water:    control, Weak/Vulnerable, repositioning, card draw.
//  - earth:    Block, Guard, Retaliate, and attacks that scale with Block.
//  - electric: Energy, cheap cards, pets that pay for themselves.
//  - ice:      Frozen (skip a turn), Weak, and "shatter" damage on Frozen targets.
// Pet cards place a creature in your line; attacks/skills/powers are the
// trainer's own tricks. Every card is typed, so everything cares about the
// type chart in engine.ts.
//
// Rarity: starter cards only come from the opening kits. The reward pool is
// 30 cards per element (12 common, 10 uncommon, 5 rare, 3 legendary); see
// `rarityWeights` in engine.ts for how often each tier drops.
//
// Evolution: a condition's amount is tuned so a pet that sees regular play
// needs about one full area (~6 fights) to meet it. Starters and one common
// per element evolve twice (one stage per area); a couple of commons and
// uncommons per element never evolve and get slightly better base stats
// instead; rares and legendaries arrive fully grown.
//
// Stats: pets are specialised rather than uniformly scaled. Guard, Block and
// retaliate lines are tanks (high HP, 2-6 attack, and they stay there as they
// evolve); faint-trigger, Eager and attacks-twice lines are glass cannons (low
// HP, attack well above their tier). Rough tier bands: base 8-18 HP / 4-7
// attack, second form 16-32 / 7-12, third form 28-46 / 8-15, with each
// evolution adding about 8-12 HP or 3-5 attack along the pet's own axis.

// ---------------------------------------------------------------- helpers

const dmg = (amount: number, extra: Partial<Extract<Effect, { kind: "damage" }>> = {}): Effect => ({
  kind: "damage",
  amount,
  ...extra,
});
const status = (status: StatusId, amount: number, to: EffectTarget = "target"): Effect => ({
  kind: "status",
  status,
  amount,
  to,
});

function pet(
  id: string,
  name: string,
  type: ElementType,
  cost: number,
  rarity: Rarity,
  hp: number,
  attack: number,
  description: string,
  opts: { ability?: PetAbility; evolve?: [EvolutionCondition["kind"], number, string] } = {},
): CardDef {
  return {
    id,
    name,
    kind: "pet",
    type,
    cost,
    rarity,
    target: "slot",
    description,
    effects: [],
    pet: {
      hp,
      attack,
      ability: opts.ability,
      evolution: opts.evolve
        ? { condition: { kind: opts.evolve[0], amount: opts.evolve[1] }, evolvesTo: opts.evolve[2] }
        : undefined,
    },
  };
}

function card(
  id: string,
  name: string,
  kind: "attack" | "skill" | "power",
  type: ElementType,
  cost: number,
  rarity: Rarity,
  target: CardDef["target"],
  description: string,
  effects: Effect[],
  extra: Partial<CardDef> = {},
): CardDef {
  return { id, name, kind, type, cost, rarity, target, description, effects, ...extra };
}

// ------------------------------------------------------------------ pets

const PETS: CardDef[] = [
  // Every pet has an ability.
  // ------------------------------------------------------------------ fire
  // Starter: a glass cannon that gets a free hit the turn it lands.
  pet("sparkpup", "Sparkpup", "fire", 1, "starter", 12, 7, "Can't wait to be let off the leash.", {
    ability: {
      name: "Eager",
      description: "When it enters the field, it attacks immediately.",
      triggers: { onEnter: [{ kind: "petAttack", to: "self" }] },
    },
    evolve: ["kills", 3, "flarehound"],
  }),
  pet("flarehound", "Flarehound", "fire", 1, "starter", 20, 11, "Still can't wait.", {
    ability: {
      name: "Eager Bite",
      description: "When it enters the field, it attacks immediately. When it attacks, apply 1 Burn to the target.",
      triggers: { onEnter: [{ kind: "petAttack", to: "self" }], onAttack: [status("burn", 1, "target")] },
    },
    evolve: ["kills", 4, "emberfang"],
  }),
  pet("emberfang", "Emberfang", "fire", 1, "starter", 28, 15, "Never did learn to wait.", {
    ability: {
      name: "Eager Blaze",
      description:
        "When it enters the field, it attacks immediately. When it attacks, apply 2 Burn to the target. At the start of your turn, gain 1 Strength.",
      triggers: {
        onEnter: [{ kind: "petAttack", to: "self" }],
        onAttack: [status("burn", 2, "target")],
        startOfTurn: [status("strength", 1, "self")],
      },
    },
  }),
  pet("cinder", "Cinder", "fire", 1, "common", 14, 6, "A spark with ambitions.", {
    ability: {
      name: "Ember Heart",
      description: "When it faints, apply 2 Burn to the front monster.",
      triggers: { onFaint: [status("burn", 2, "front")] },
    },
    evolve: ["damageDealt", 40, "blazehound"],
  }),
  pet("blazehound", "Blazehound", "fire", 1, "common", 22, 11, "Its bite leaves embers.", {
    ability: {
      name: "Searing Bite",
      description: "When it attacks, apply 2 Burn to the target.",
      triggers: { onAttack: [status("burn", 2, "target")] },
    },
  }),
  pet("emberling", "Emberling", "fire", 1, "common", 6, 10, "Burns bright, burns out.", {
    ability: {
      name: "Last Flare",
      description: "When it faints, deal 6 fire damage to the front monster.",
      triggers: { onFaint: [dmg(6, { to: "front" })] },
    },
    evolve: ["kills", 3, "pyrewisp"],
  }),
  pet("pyrewisp", "Pyrewisp", "fire", 1, "common", 8, 16, "A grudge given form.", {
    ability: {
      name: "Final Pyre",
      description: "When it faints, deal 10 fire damage to all monsters.",
      triggers: { onFaint: [dmg(10, { to: "all" })] },
    },
  }),
  pet("lavapup", "Lavapup", "fire", 2, "common", 22, 4, "Gets angrier the more it's hurt.", {
    ability: {
      name: "Temper",
      description: "Whenever it takes damage, gain 1 Strength.",
      triggers: { onDamaged: [status("strength", 1, "self")] },
    },
    evolve: ["roundsSurvived", 14, "magmawolf"],
  }),
  pet("magmawolf", "Magmawolf", "fire", 2, "common", 32, 6, "Twice the teeth.", {
    ability: {
      name: "Fury",
      description: "Attacks twice. Whenever it takes damage, gain 1 Strength.",
      triggers: { onDamaged: [status("strength", 1, "self")] },
      passive: { attacksTwice: true },
    },
    evolve: ["roundsSurvived", 16, "volcanic_wolf"],
  }),
  pet("volcanic_wolf", "Volcanic Wolf", "fire", 2, "common", 42, 8, "The mountain learned to bite.", {
    ability: {
      name: "Eruption Fury",
      description: "Attacks twice. Whenever it takes damage, gain 2 Strength.",
      triggers: { onDamaged: [status("strength", 2, "self")] },
      passive: { attacksTwice: true },
    },
  }),
  pet("sparkbat", "Sparkbat", "fire", 1, "uncommon", 14, 5, "Flits across the whole line.", {
    ability: {
      name: "Sweep",
      description: "Attacks every monster instead of the front one.",
      passive: { attackPattern: "all" },
    },
  }),

  pet("ashpup", "Ashpup", "fire", 1, "common", 16, 6, "Warms up as the fight goes on.", {
    ability: {
      name: "Kindling",
      description: "At the start of your turn, gain 1 Strength.",
      triggers: { startOfTurn: [status("strength", 1, "self")] },
    },
  }),
  pet("flintbeak", "Flintbeak", "fire", 1, "common", 10, 4, "Pecks first, pecks again.", {
    ability: {
      name: "Double Peck",
      description: "Attacks twice.",
      passive: { attacksTwice: true },
    },
    evolve: ["kills", 4, "firehawk"],
  }),
  pet("firehawk", "Firehawk", "fire", 1, "common", 14, 7, "Every strike sparks.", {
    ability: {
      name: "Searing Peck",
      description: "Attacks twice. When it attacks, apply 1 Burn to the target.",
      triggers: { onAttack: [status("burn", 1, "target")] },
      passive: { attacksTwice: true },
    },
  }),
  pet("coalback", "Coalback", "fire", 2, "uncommon", 26, 4, "Smoulders wherever it stands.", {
    ability: {
      name: "Smoulder",
      description: "At the end of each round, apply 1 Burn to all monsters.",
      triggers: { endOfRound: [status("burn", 1, "all")] },
    },
    evolve: ["roundsSurvived", 14, "furnaceback"],
  }),
  pet("furnaceback", "Furnaceback", "fire", 2, "uncommon", 38, 6, "A walking kiln.", {
    ability: {
      name: "Blaze",
      description: "At the end of each round, apply 2 Burn to all monsters.",
      triggers: { endOfRound: [status("burn", 2, "all")] },
    },
  }),
  // Rare and legendary pets arrive fully grown: no evolution.
  pet("magmaw", "Magmaw", "fire", 2, "rare", 20, 12, "Arrives like an eruption.", {
    ability: {
      name: "Eruption",
      description: "When it enters the field, deal 6 fire damage to all monsters.",
      triggers: { onEnter: [dmg(6, { to: "all" })] },
    },
  }),
  pet("phoenix", "Phoenix", "fire", 3, "legendary", 20, 10, "Burns brightest at the end.", {
    ability: {
      name: "Immortal Flame",
      description: "Attacks every monster instead of the front one. When it faints, deal 15 fire damage to all monsters.",
      triggers: { onFaint: [dmg(15, { to: "all" })] },
      passive: { attackPattern: "all" },
    },
  }),

  // ----------------------------------------------------------------- plant
  // Starter: sturdy, and every hit leaves something behind.
  pet("nettling", "Nettling", "plant", 1, "starter", 16, 5, "Harmless-looking. Itches for days.", {
    ability: {
      name: "Sting",
      description: "When it attacks, apply 1 Poison to the target.",
      triggers: { onAttack: [status("poison", 1, "target")] },
    },
    evolve: ["roundsSurvived", 10, "bramblebeast"],
  }),
  pet("bramblebeast", "Bramblebeast", "plant", 1, "starter", 26, 8, "A hedge with opinions.", {
    ability: {
      name: "Bramble",
      description: "When it attacks, apply 2 Poison to the target. Whenever a monster hits it, deal 2 damage back.",
      triggers: { onAttack: [status("poison", 2, "target")] },
      passive: { retaliate: 2 },
    },
    evolve: ["roundsSurvived", 14, "thornwarden"],
  }),
  pet("thornwarden", "Thornwarden", "plant", 1, "starter", 38, 10, "The hedge has become a wall.", {
    ability: {
      name: "Thorn Wall",
      description:
        "Guard: monsters attack it first. When it attacks, apply 3 Poison to the target. Whenever a monster hits it, deal 3 damage back.",
      triggers: { onAttack: [status("poison", 3, "target")] },
      passive: { guard: true, retaliate: 3 },
    },
  }),
  pet("sprout", "Sprout", "plant", 1, "common", 18, 4, "Small, stubborn, growing.", {
    ability: {
      name: "Deep Roots",
      description: "At the start of your turn, heal 1.",
      triggers: { startOfTurn: [{ kind: "heal", amount: 1, to: "self" }] },
    },
    evolve: ["roundsSurvived", 10, "thornbloom"],
  }),
  pet("thornbloom", "Thornbloom", "plant", 1, "common", 28, 7, "Touch it and regret it.", {
    ability: {
      name: "Thorns",
      description: "Whenever a monster hits it, deal 3 damage back.",
      passive: { retaliate: 3 },
    },
    evolve: ["roundsSurvived", 14, "briar_queen"],
  }),
  pet("briar_queen", "Briar Queen", "plant", 1, "common", 40, 9, "The garden answers to her.", {
    ability: {
      name: "Briar Crown",
      description: "Whenever a monster hits it, deal 4 damage back. At the start of your turn, heal 2.",
      triggers: { startOfTurn: [{ kind: "heal", amount: 2, to: "self" }] },
      passive: { retaliate: 4 },
    },
  }),
  pet("mossling", "Mossling", "plant", 1, "common", 18, 4, "Soft, damp, soothing.", {
    ability: {
      name: "Spores",
      description: "At the end of each round, all your pets heal 2.",
      triggers: { endOfRound: [{ kind: "heal", amount: 2, to: "allies" }] },
    },
  }),
  pet("spitseed", "Spitseed", "plant", 1, "common", 10, 5, "Spits something unpleasant.", {
    ability: {
      name: "Toxic Spit",
      description: "When it attacks, apply 2 Poison to the target.",
      triggers: { onAttack: [status("poison", 2, "target")] },
    },
    evolve: ["damageDealt", 40, "venomvine"],
  }),
  pet("venomvine", "Venomvine", "plant", 1, "common", 14, 8, "Every lash festers.", {
    ability: {
      name: "Venom",
      description: "When it attacks, apply 4 Poison to the target.",
      triggers: { onAttack: [status("poison", 4, "target")] },
    },
  }),
  pet("barkhide", "Barkhide", "plant", 2, "uncommon", 30, 2, "Slow, wide and in the way.", {
    ability: {
      name: "Bulwark",
      description: "Guard: monsters attack it first. At the start of your turn, gain 4 Block.",
      triggers: { startOfTurn: [{ kind: "block", amount: 4, to: "self" }] },
      passive: { guard: true },
    },
    evolve: ["roundsSurvived", 16, "ironwood"],
  }),
  pet("ironwood", "Ironwood", "plant", 2, "uncommon", 46, 3, "Older than the mountain.", {
    ability: {
      name: "Ancient Bulwark",
      description: "Guard: monsters attack it first. At the start of your turn, gain 6 Block. Whenever a monster hits it, deal 2 damage back.",
      triggers: { startOfTurn: [{ kind: "block", amount: 6, to: "self" }] },
      passive: { guard: true, retaliate: 2 },
    },
  }),

  pet("puffcap", "Puffcap", "plant", 1, "common", 8, 4, "One good shake and the room goes green.", {
    ability: {
      name: "Spore Cloud",
      description: "When it enters the field, apply 2 Poison to all monsters.",
      triggers: { onEnter: [status("poison", 2, "all")] },
    },
    evolve: ["typeCardsPlayed", 8, "deathcap"],
  }),
  pet("deathcap", "Deathcap", "plant", 1, "common", 12, 6, "Pretty. Do not eat.", {
    ability: {
      name: "Toxic Cloud",
      description:
        "When it enters the field, apply 3 Poison to all monsters. At the end of each round, apply 1 Poison to all monsters.",
      triggers: { onEnter: [status("poison", 3, "all")], endOfRound: [status("poison", 1, "all")] },
    },
  }),
  pet("rootling", "Rootling", "plant", 2, "common", 18, 5, "Drinks deep.", {
    ability: {
      name: "Drain",
      description: "When it attacks, heal 2.",
      triggers: { onAttack: [{ kind: "heal", amount: 2, to: "self" }] },
    },
    evolve: ["damageDealt", 40, "sapdrinker"],
  }),
  pet("sapdrinker", "Sapdrinker", "plant", 2, "common", 26, 9, "Shares the harvest.", {
    ability: {
      name: "Deep Drain",
      description: "When it attacks, all your pets heal 2.",
      triggers: { onAttack: [{ kind: "heal", amount: 2, to: "allies" }] },
    },
  }),
  pet("cactiling", "Cactiling", "plant", 1, "uncommon", 18, 5, "Needles in every direction.", {
    ability: {
      name: "Needles",
      description: "Attacks every monster instead of the front one. When it attacks, apply 1 Poison to the front monster.",
      triggers: { onAttack: [status("poison", 1, "target")] },
      passive: { attackPattern: "all" },
    },
  }),
  pet("snaptrap", "Snaptrap", "plant", 2, "rare", 24, 10, "Closes on anything that touches it.", {
    ability: {
      name: "Snap",
      description: "When it attacks, apply 3 Poison to the target. Whenever it takes damage, heal 3.",
      triggers: { onAttack: [status("poison", 3, "target")], onDamaged: [{ kind: "heal", amount: 3, to: "self" }] },
    },
  }),
  pet("verdant_colossus", "Verdant Colossus", "plant", 3, "legendary", 56, 6, "The forest, standing up.", {
    ability: {
      name: "World Root",
      description:
        "Guard: monsters attack it first. Whenever a monster hits it, deal 5 damage back. At the end of each round, all your pets heal 3.",
      triggers: { endOfRound: [{ kind: "heal", amount: 3, to: "allies" }] },
      passive: { guard: true, retaliate: 5 },
    },
  }),

  // ----------------------------------------------------------------- water
  // Starter: softens whatever it lands in front of.
  pet("tadpole", "Tadpole", "water", 1, "starter", 14, 5, "Slippery, and getting bigger.", {
    ability: {
      name: "Slick",
      description: "When it enters the field, apply 1 Weak to the front monster.",
      triggers: { onEnter: [status("weak", 1, "front")] },
    },
    evolve: ["typeCardsPlayed", 12, "bullfrog"],
  }),
  pet("bullfrog", "Bullfrog", "water", 1, "starter", 24, 8, "Loud enough to be a problem.", {
    ability: {
      name: "Croak",
      description: "When it enters the field, apply 1 Weak to all monsters. At the start of your turn, gain 2 Block.",
      triggers: { onEnter: [status("weak", 1, "all")], startOfTurn: [{ kind: "block", amount: 2, to: "self" }] },
    },
    evolve: ["typeCardsPlayed", 12, "tidal_toad"],
  }),
  pet("tidal_toad", "Tidal Toad", "water", 1, "starter", 34, 12, "Its croak moves the tide.", {
    ability: {
      name: "Tidal Croak",
      description:
        "When it enters the field, apply 2 Weak to all monsters and draw 1 card. At the start of your turn, gain 3 Block.",
      triggers: {
        onEnter: [status("weak", 2, "all"), { kind: "draw", amount: 1 }],
        startOfTurn: [{ kind: "block", amount: 3, to: "self" }],
      },
    },
  }),
  pet("droplet", "Droplet", "water", 1, "common", 12, 6, "Goes with the flow.", {
    ability: {
      name: "Ripple",
      description: "When it enters the field, gain 3 Block.",
      triggers: { onEnter: [{ kind: "block", amount: 3, to: "self" }] },
    },
    evolve: ["typeCardsPlayed", 6, "tidefin"],
  }),
  pet("tidefin", "Tidefin", "water", 1, "common", 18, 11, "Fast enough to bring friends.", {
    ability: {
      name: "Current",
      description: "When it enters the field, draw 1 card.",
      triggers: { onEnter: [{ kind: "draw", amount: 1 }] },
    },
  }),
  pet("bubblet", "Bubblet", "water", 1, "common", 8, 4, "Mostly air, somehow helpful.", {
    ability: {
      name: "Pop",
      description: "When it enters the field, draw 1 card.",
      triggers: { onEnter: [{ kind: "draw", amount: 1 }] },
    },
    evolve: ["typeCardsPlayed", 10, "jellyking"],
  }),
  pet("jellyking", "Jellyking", "water", 1, "common", 16, 7, "Regal and slightly see-through.", {
    ability: {
      name: "Royal Tide",
      description: "When it enters the field, draw 2 cards. At the end of each round, apply 1 Weak to the front monster.",
      triggers: { onEnter: [{ kind: "draw", amount: 2 }], endOfRound: [status("weak", 1, "front")] },
    },
    evolve: ["typeCardsPlayed", 12, "abyssal_jelly"],
  }),
  pet("abyssal_jelly", "Abyssal Jelly", "water", 1, "common", 24, 11, "Lit from somewhere far below.", {
    ability: {
      name: "Deep Tide",
      description:
        "When it enters the field, draw 2 cards and apply 1 Weak to all monsters. At the end of each round, apply 1 Weak to the front monster.",
      triggers: { onEnter: [{ kind: "draw", amount: 2 }, status("weak", 1, "all")], endOfRound: [status("weak", 1, "front")] },
    },
  }),
  pet("snapclaw", "Snapclaw", "water", 2, "common", 16, 9, "Pinches where it hurts.", {
    ability: {
      name: "Crush",
      description: "When it attacks, apply 1 Vulnerable to the target.",
      triggers: { onAttack: [status("vulnerable", 1, "target")] },
    },
  }),
  pet("mistcoil", "Mistcoil", "water", 1, "uncommon", 10, 6, "Slips past the front line.", {
    ability: {
      name: "Flank",
      description: "Attacks the back monster instead of the front one.",
      passive: { attackPattern: "back" },
    },
    evolve: ["damageDealt", 60, "riptide_serpent"],
  }),
  pet("riptide_serpent", "Riptide Serpent", "water", 1, "uncommon", 14, 10, "Two bites from nowhere.", {
    ability: {
      name: "Ambush",
      description: "Attacks the back monster twice.",
      passive: { attackPattern: "back", attacksTwice: true },
    },
  }),
  pet("shellback", "Shellback", "water", 2, "common", 26, 2, "Hides. Very well.", {
    ability: {
      name: "Shell",
      description: "Guard: monsters attack it first. When it enters the field, gain 6 Block.",
      triggers: { onEnter: [{ kind: "block", amount: 6, to: "self" }] },
      passive: { guard: true },
    },
    evolve: ["roundsSurvived", 12, "fortoise"],
  }),
  pet("fortoise", "Fortoise", "water", 2, "common", 40, 3, "A wall with a face.", {
    ability: {
      name: "Hard Shell",
      description:
        "Guard: monsters attack it first. When it enters the field, gain 8 Block. At the start of your turn, gain 3 Block.",
      triggers: { onEnter: [{ kind: "block", amount: 8, to: "self" }], startOfTurn: [{ kind: "block", amount: 3, to: "self" }] },
      passive: { guard: true },
    },
  }),
  pet("minnow", "Minnow", "water", 0, "common", 6, 4, "Small, quick, and never alone for long.", {
    ability: {
      name: "Scatter",
      description: "When it faints, draw 2 cards.",
      triggers: { onFaint: [{ kind: "draw", amount: 2 }] },
    },
    evolve: ["typeCardsPlayed", 6, "shoal"],
  }),
  pet("shoal", "Shoal", "water", 0, "common", 8, 7, "Where one goes, many follow.", {
    ability: {
      name: "Swarm",
      description: "When it enters the field, draw 1 card. When it faints, draw 2 cards.",
      triggers: { onEnter: [{ kind: "draw", amount: 1 }], onFaint: [{ kind: "draw", amount: 2 }] },
    },
  }),
  pet("sirenling", "Sirenling", "water", 2, "uncommon", 20, 5, "Hums something you can't quite place.", {
    ability: {
      name: "Lull",
      description: "At the end of each round, apply 1 Weak to all monsters.",
      triggers: { endOfRound: [status("weak", 1, "all")] },
    },
  }),
  pet("krakenling", "Krakenling", "water", 3, "rare", 26, 9, "More arms than it needs.", {
    ability: {
      name: "Tentacles",
      description: "Attacks every monster instead of the front one. When it attacks, apply 1 Weak to the front monster.",
      triggers: { onAttack: [status("weak", 1, "target")] },
      passive: { attackPattern: "all" },
    },
  }),
  pet("leviathan_calf", "Leviathan Calf", "water", 3, "legendary", 34, 10, "Only a calf. For now.", {
    ability: {
      name: "Tidal Lord",
      description: "Attacks twice. When it enters the field, apply 2 Vulnerable to all monsters and draw 2 cards.",
      triggers: { onEnter: [status("vulnerable", 2, "all"), { kind: "draw", amount: 2 }] },
      passive: { attacksTwice: true },
    },
  }),

  // ----------------------------------------------------------------- earth
  // Starter: a wall that walks in already armoured.
  pet("pebblit", "Pebblit", "earth", 1, "starter", 18, 4, "Small, round, and not going anywhere.", {
    ability: {
      name: "Stonehide",
      description: "When it enters the field, gain 4 Block.",
      triggers: { onEnter: [{ kind: "block", amount: 4, to: "self" }] },
    },
    evolve: ["roundsSurvived", 10, "boulderback"],
  }),
  pet("boulderback", "Boulderback", "earth", 1, "starter", 30, 6, "Now it is the hill.", {
    ability: {
      name: "Bulwark",
      description: "Guard: monsters attack it first. When it enters the field, gain 6 Block. At the start of your turn, gain 2 Block.",
      triggers: { onEnter: [{ kind: "block", amount: 6, to: "self" }], startOfTurn: [{ kind: "block", amount: 2, to: "self" }] },
      passive: { guard: true },
    },
    evolve: ["roundsSurvived", 14, "mountainback"],
  }),
  pet("mountainback", "Mountainback", "earth", 1, "starter", 44, 8, "Now it is the mountain.", {
    ability: {
      name: "Mountain Wall",
      description:
        "Guard: monsters attack it first. When it enters the field, gain 8 Block. At the start of your turn, gain 3 Block. Whenever a monster hits it, deal 2 damage back.",
      triggers: { onEnter: [{ kind: "block", amount: 8, to: "self" }], startOfTurn: [{ kind: "block", amount: 3, to: "self" }] },
      passive: { guard: true, retaliate: 2 },
    },
  }),
  pet("mudpup", "Mudpup", "earth", 1, "common", 14, 6, "Mostly mud. Partly teeth.", {
    ability: {
      name: "Thick Hide",
      description: "When it enters the field, gain 3 Block.",
      triggers: { onEnter: [{ kind: "block", amount: 3, to: "self" }] },
    },
    evolve: ["damageDealt", 40, "boulderhound"],
  }),
  pet("boulderhound", "Boulderhound", "earth", 1, "common", 22, 10, "Set in stone.", {
    ability: {
      name: "Stone Jaw",
      description: "When it enters the field, gain 5 Block. When it attacks, gain 3 Block.",
      triggers: { onEnter: [{ kind: "block", amount: 5, to: "self" }], onAttack: [{ kind: "block", amount: 3, to: "self" }] },
    },
    evolve: ["damageDealt", 60, "bedrock_hound"],
  }),
  pet("bedrock_hound", "Bedrock Hound", "earth", 1, "common", 30, 14, "The ground itself, with teeth.", {
    ability: {
      name: "Bedrock Jaw",
      description:
        "When it enters the field, gain 6 Block. When it attacks, gain 4 Block. Whenever a monster hits it, deal 2 damage back.",
      triggers: { onEnter: [{ kind: "block", amount: 6, to: "self" }], onAttack: [{ kind: "block", amount: 4, to: "self" }] },
      passive: { retaliate: 2 },
    },
  }),
  pet("rockroach", "Rockroach", "earth", 1, "common", 14, 4, "Impossible to squash.", {
    ability: {
      name: "Carapace",
      description: "At the start of your turn, gain 3 Block.",
      triggers: { startOfTurn: [{ kind: "block", amount: 3, to: "self" }] },
    },
    evolve: ["roundsSurvived", 10, "granite_beetle"],
  }),
  pet("granite_beetle", "Granite Beetle", "earth", 1, "common", 24, 7, "Polished by years of being stepped on.", {
    ability: {
      name: "Granite Shell",
      description: "At the start of your turn, gain 5 Block. Whenever a monster hits it, deal 2 damage back.",
      triggers: { startOfTurn: [{ kind: "block", amount: 5, to: "self" }] },
      passive: { retaliate: 2 },
    },
  }),
  pet("dustmole", "Dustmole", "earth", 1, "common", 10, 7, "Comes up wherever it likes.", {
    ability: {
      name: "Upheaval",
      description: "When it enters the field, move the front monster to the back of its line.",
      triggers: { onEnter: [{ kind: "reposition", to: "front", position: "back" }] },
    },
    evolve: ["kills", 3, "quakemole"],
  }),
  pet("quakemole", "Quakemole", "earth", 1, "common", 14, 12, "The ground has opinions now.", {
    ability: {
      name: "Tremor",
      description: "When it enters the field, move the front monster to the back of its line. When it attacks, gain 2 Block.",
      triggers: { onEnter: [{ kind: "reposition", to: "front", position: "back" }], onAttack: [{ kind: "block", amount: 2, to: "self" }] },
    },
  }),
  pet("clayling", "Clayling", "earth", 2, "common", 26, 4, "Every dent makes it tougher.", {
    ability: {
      name: "Reshape",
      description: "Whenever it takes damage, gain 3 Block.",
      triggers: { onDamaged: [{ kind: "block", amount: 3, to: "self" }] },
    },
  }),
  pet("shardling", "Shardling", "earth", 1, "common", 12, 5, "Sharp on every side.", {
    ability: {
      name: "Splinter",
      description: "Whenever a monster hits it, deal 2 damage back.",
      passive: { retaliate: 2 },
    },
    evolve: ["damageDealt", 40, "crystalback"],
  }),
  pet("crystalback", "Crystalback", "earth", 1, "common", 22, 7, "Catches the light. Catches claws too.", {
    ability: {
      name: "Crystal Spines",
      description: "Whenever a monster hits it, deal 4 damage back. At the start of your turn, gain 2 Block.",
      triggers: { startOfTurn: [{ kind: "block", amount: 2, to: "self" }] },
      passive: { retaliate: 4 },
    },
  }),
  pet("tortoiseshell", "Tortoiseshell", "earth", 2, "uncommon", 28, 2, "Carries a wall on its back and shares it.", {
    ability: {
      name: "Rampart",
      description: "Guard: monsters attack it first. When it enters the field, all your pets gain 3 Block.",
      triggers: { onEnter: [{ kind: "block", amount: 3, to: "allies" }] },
      passive: { guard: true },
    },
    evolve: ["roundsSurvived", 14, "mountain_tortoise"],
  }),
  pet("mountain_tortoise", "Mountain Tortoise", "earth", 2, "uncommon", 44, 3, "Villages have been built on it.", {
    ability: {
      name: "Great Rampart",
      description:
        "Guard: monsters attack it first. When it enters the field, all your pets gain 5 Block. At the start of your turn, all your pets gain 2 Block.",
      triggers: { onEnter: [{ kind: "block", amount: 5, to: "allies" }], startOfTurn: [{ kind: "block", amount: 2, to: "allies" }] },
      passive: { guard: true },
    },
  }),
  pet("sandling", "Sandling", "earth", 1, "uncommon", 14, 5, "Gets everywhere.", {
    ability: {
      name: "Sandstorm",
      description: "Attacks every monster instead of the front one. When it attacks, gain 2 Block.",
      triggers: { onAttack: [{ kind: "block", amount: 2, to: "self" }] },
      passive: { attackPattern: "all" },
    },
  }),
  pet("geode_golem", "Geode Golem", "earth", 2, "rare", 30, 7, "Hollow, glittering and furious.", {
    ability: {
      name: "Crystal Core",
      description: "When it enters the field, all your pets gain 6 Block. Whenever a monster hits it, deal 3 damage back.",
      triggers: { onEnter: [{ kind: "block", amount: 6, to: "allies" }] },
      passive: { retaliate: 3 },
    },
  }),
  pet("worldbearer", "Worldbearer", "earth", 3, "legendary", 56, 5, "Holds up the sky. Holds the line too.", {
    ability: {
      name: "Atlas",
      description:
        "Guard: monsters attack it first. At the start of your turn, all your pets gain 5 Block. Whenever it takes damage, gain 2 Strength.",
      triggers: { startOfTurn: [{ kind: "block", amount: 5, to: "allies" }], onDamaged: [status("strength", 2, "self")] },
      passive: { guard: true },
    },
  }),

  // -------------------------------------------------------------- electric
  // Starter: pays its own way the moment it lands.
  pet("zaplet", "Zaplet", "electric", 1, "starter", 10, 6, "Hums when it's happy. It's always happy.", {
    ability: {
      name: "Static",
      description: "When it enters the field, gain 1 Energy.",
      triggers: { onEnter: [{ kind: "energy", amount: 1 }] },
    },
    evolve: ["typeCardsPlayed", 12, "voltcat"],
  }),
  pet("voltcat", "Voltcat", "electric", 1, "starter", 16, 9, "Faster than you can blink.", {
    ability: {
      name: "Live Wire",
      description: "When it enters the field, gain 1 Energy. Attacks twice.",
      triggers: { onEnter: [{ kind: "energy", amount: 1 }] },
      passive: { attacksTwice: true },
    },
    evolve: ["typeCardsPlayed", 12, "thundercat"],
  }),
  pet("thundercat", "Thundercat", "electric", 1, "starter", 22, 13, "You blinked.", {
    ability: {
      name: "Storm Wire",
      description: "When it enters the field, gain 2 Energy. Attacks twice.",
      triggers: { onEnter: [{ kind: "energy", amount: 2 }] },
      passive: { attacksTwice: true },
    },
  }),
  pet("joltrat", "Joltrat", "electric", 1, "common", 12, 6, "Chewed through the wrong cable once.", {
    ability: {
      name: "Jolt",
      description: "When it enters the field, gain 1 Energy.",
      triggers: { onEnter: [{ kind: "energy", amount: 1 }] },
    },
    evolve: ["kills", 3, "voltrat"],
  }),
  pet("voltrat", "Voltrat", "electric", 1, "common", 16, 8, "Still chewing.", {
    ability: {
      name: "Short Circuit",
      description: "When it enters the field, gain 1 Energy. Attacks twice.",
      triggers: { onEnter: [{ kind: "energy", amount: 1 }] },
      passive: { attacksTwice: true },
    },
    evolve: ["kills", 4, "gigarat"],
  }),
  pet("gigarat", "Gigarat", "electric", 1, "common", 20, 11, "Chewed through the grid.", {
    ability: {
      name: "Blackout",
      description: "When it enters the field, gain 2 Energy. Attacks twice.",
      triggers: { onEnter: [{ kind: "energy", amount: 2 }] },
      passive: { attacksTwice: true },
    },
  }),
  pet("static_moth", "Static Moth", "electric", 1, "common", 8, 5, "Drawn to anything that sparks.", {
    ability: {
      name: "Flicker",
      description: "At the start of your turn, gain 1 Energy.",
      triggers: { startOfTurn: [{ kind: "energy", amount: 1 }] },
    },
    evolve: ["roundsSurvived", 10, "storm_moth"],
  }),
  pet("storm_moth", "Storm Moth", "electric", 1, "common", 12, 8, "Brings the weather with it.", {
    ability: {
      name: "Thunderhead",
      description: "At the start of your turn, gain 1 Energy and draw 1 card.",
      triggers: { startOfTurn: [{ kind: "energy", amount: 1 }, { kind: "draw", amount: 1 }] },
    },
  }),
  pet("ampling", "Ampling", "electric", 0, "common", 10, 5, "Free of charge. Full of charge.", {
    ability: {
      name: "Conduit",
      description: "When it enters the field, gain 1 Energy.",
      triggers: { onEnter: [{ kind: "energy", amount: 1 }] },
    },
  }),
  pet("buzzbee", "Buzzbee", "electric", 1, "common", 10, 4, "Stings everything in reach.", {
    ability: {
      name: "Chain Sting",
      description: "Attacks every monster instead of the front one.",
      passive: { attackPattern: "all" },
    },
    evolve: ["damageDealt", 40, "thunderwasp"],
  }),
  pet("thunderwasp", "Thunderwasp", "electric", 1, "common", 14, 7, "The buzz you hear before the flash.", {
    ability: {
      name: "Chain Lightning",
      description: "Attacks every monster instead of the front one. When it enters the field, gain 1 Energy.",
      triggers: { onEnter: [{ kind: "energy", amount: 1 }] },
      passive: { attackPattern: "all" },
    },
  }),
  pet("zapfish", "Zapfish", "electric", 2, "common", 18, 9, "Do not touch the tank.", {
    ability: {
      name: "Discharge",
      description: "When it enters the field, deal 4 electric damage to all monsters.",
      triggers: { onEnter: [dmg(4, { to: "all" })] },
    },
  }),
  pet("thunder_chick", "Thunder Chick", "electric", 2, "uncommon", 16, 5, "Small now. Listen to that rumble.", {
    ability: {
      name: "Brewing Storm",
      description: "At the start of your turn, gain 1 Energy.",
      triggers: { startOfTurn: [{ kind: "energy", amount: 1 }] },
    },
    evolve: ["roundsSurvived", 12, "stormhawk"],
  }),
  pet("stormhawk", "Stormhawk", "electric", 2, "uncommon", 24, 9, "Rides the front of the storm.", {
    ability: {
      name: "Thunderstrike",
      description: "At the start of your turn, gain 1 Energy. Attacks twice.",
      triggers: { startOfTurn: [{ kind: "energy", amount: 1 }] },
      passive: { attacksTwice: true },
    },
  }),
  pet("lightning_bug", "Lightning Bug", "electric", 1, "uncommon", 8, 3, "A flash, and everyone jumps.", {
    ability: {
      name: "Flash",
      description: "When it enters the field, your front pet attacks immediately.",
      triggers: { onEnter: [{ kind: "petAttack", to: "frontAlly" }] },
    },
    evolve: ["typeCardsPlayed", 8, "lightning_beetle"],
  }),
  pet("lightning_beetle", "Lightning Beetle", "electric", 1, "uncommon", 12, 6, "Everyone moves when it says so.", {
    ability: {
      name: "Starting Gun",
      description: "When it enters the field, all your pets attack immediately.",
      triggers: { onEnter: [{ kind: "petAttack", to: "allies" }] },
    },
  }),
  pet("raiju", "Raiju", "electric", 2, "rare", 22, 9, "Sleeps in thunderclouds. Woke up cranky.", {
    ability: {
      name: "Thunderclap",
      description: "Attacks twice. When it enters the field, gain 2 Energy.",
      triggers: { onEnter: [{ kind: "energy", amount: 2 }] },
      passive: { attacksTwice: true },
    },
  }),
  pet("stormlord", "Stormlord", "electric", 3, "legendary", 30, 10, "The sky answers to it.", {
    ability: {
      name: "Tempest",
      description: "Attacks every monster instead of the front one. At the start of your turn, gain 2 Energy.",
      triggers: { startOfTurn: [{ kind: "energy", amount: 2 }] },
      passive: { attackPattern: "all" },
    },
  }),

  // ------------------------------------------------------------------- ice
  // Starter: bites harder when the target can't move.
  pet("snowpup", "Snowpup", "ice", 1, "starter", 12, 6, "Cold nose, colder bite.", {
    ability: {
      name: "Frostbite",
      description: "When it attacks a Frozen target, deal 4 more ice damage.",
      triggers: { onAttack: [{ kind: "conditional", condition: { type: "targetHasStatus", status: "frozen" }, then: [dmg(4)] }] },
    },
    evolve: ["kills", 3, "frostwolf"],
  }),
  pet("frostwolf", "Frostwolf", "ice", 1, "starter", 20, 10, "The winter has teeth.", {
    ability: {
      name: "Deep Frostbite",
      description: "When it enters the field, apply 1 Frozen to the front monster. When it attacks a Frozen target, deal 6 more ice damage.",
      triggers: {
        onEnter: [status("frozen", 1, "front")],
        onAttack: [{ kind: "conditional", condition: { type: "targetHasStatus", status: "frozen" }, then: [dmg(6)] }],
      },
    },
    evolve: ["kills", 4, "glacier_wolf"],
  }),
  pet("glacier_wolf", "Glacier Wolf", "ice", 1, "starter", 28, 15, "The winter has arrived.", {
    ability: {
      name: "Permafrost Bite",
      description: "When it enters the field, apply 1 Frozen to all monsters. When it attacks a Frozen target, deal 8 more ice damage.",
      triggers: {
        onEnter: [status("frozen", 1, "all")],
        onAttack: [{ kind: "conditional", condition: { type: "targetHasStatus", status: "frozen" }, then: [dmg(8)] }],
      },
    },
  }),
  pet("waddler", "Waddler", "ice", 1, "common", 16, 4, "Dignified, in its way.", {
    ability: {
      name: "Shatter",
      description: "When it attacks a Frozen target, deal 5 more ice damage.",
      triggers: { onAttack: [{ kind: "conditional", condition: { type: "targetHasStatus", status: "frozen" }, then: [dmg(5)] }] },
    },
    evolve: ["typeCardsPlayed", 8, "emperor"],
  }),
  pet("emperor", "Emperor", "ice", 1, "common", 24, 8, "Rules the ice shelf.", {
    ability: {
      name: "Cold Reign",
      description: "When it enters the field, apply 1 Frozen to the front monster. When it attacks a Frozen target, deal 6 more ice damage.",
      triggers: {
        onEnter: [status("frozen", 1, "front")],
        onAttack: [{ kind: "conditional", condition: { type: "targetHasStatus", status: "frozen" }, then: [dmg(6)] }],
      },
    },
    evolve: ["typeCardsPlayed", 12, "glacial_emperor"],
  }),
  pet("glacial_emperor", "Glacial Emperor", "ice", 1, "common", 34, 12, "Rules the whole shelf now.", {
    ability: {
      name: "Absolute Reign",
      description: "When it enters the field, apply 1 Frozen to all monsters. When it attacks a Frozen target, deal 8 more ice damage.",
      triggers: {
        onEnter: [status("frozen", 1, "all")],
        onAttack: [{ kind: "conditional", condition: { type: "targetHasStatus", status: "frozen" }, then: [dmg(8)] }],
      },
    },
  }),
  pet("snowy_owlet", "Snowy Owlet", "ice", 1, "common", 10, 6, "Watches. Waits. Judges.", {
    ability: {
      name: "Cold Stare",
      description: "At the end of each round, apply 1 Weak to the front monster.",
      triggers: { endOfRound: [status("weak", 1, "front")] },
    },
    evolve: ["roundsSurvived", 10, "frost_owl"],
  }),
  pet("frost_owl", "Frost Owl", "ice", 1, "common", 16, 9, "Its gaze stops hearts. Briefly.", {
    ability: {
      name: "Freezing Stare",
      description: "When it enters the field, apply 1 Frozen to the front monster. At the end of each round, apply 1 Weak to the front monster.",
      triggers: { onEnter: [status("frozen", 1, "front")], endOfRound: [status("weak", 1, "front")] },
    },
  }),
  pet("pupseal", "Pupseal", "ice", 2, "common", 24, 6, "Looks harmless. Everything around it has stopped.", {
    ability: {
      name: "Icy Hide",
      description: "When it enters the field, apply 1 Frozen to the front monster.",
      triggers: { onEnter: [status("frozen", 1, "front")] },
    },
  }),
  pet("frostfox", "Frostfox", "ice", 1, "common", 8, 7, "Leaves frost in its footprints.", {
    ability: {
      name: "Last Frost",
      description: "When it faints, apply 1 Frozen to the front monster.",
      triggers: { onFaint: [status("frozen", 1, "front")] },
    },
    evolve: ["kills", 3, "rime_fox"],
  }),
  pet("rime_fox", "Rime Fox", "ice", 1, "common", 12, 12, "Its last breath is a blizzard.", {
    ability: {
      name: "Whiteout",
      description: "When it faints, apply 1 Frozen to all monsters.",
      triggers: { onFaint: [status("frozen", 1, "all")] },
    },
  }),
  pet("snowhare", "Snowhare", "ice", 1, "common", 8, 5, "Kicks up a storm on arrival.", {
    ability: {
      name: "Flurry",
      description: "When it enters the field, deal 3 ice damage to all monsters.",
      triggers: { onEnter: [dmg(3, { to: "all" })] },
    },
    evolve: ["damageDealt", 40, "blizzard_hare"],
  }),
  pet("blizzard_hare", "Blizzard Hare", "ice", 1, "common", 10, 8, "You hear it before you see it.", {
    ability: {
      name: "Blizzard",
      description: "When it enters the field, deal 6 ice damage to all monsters. Attacks twice.",
      triggers: { onEnter: [dmg(6, { to: "all" })] },
      passive: { attacksTwice: true },
    },
  }),
  pet("polar_cub", "Polar Cub", "ice", 2, "uncommon", 28, 3, "Big paws. Bigger later.", {
    ability: {
      name: "Thick Fur",
      description: "Guard: monsters attack it first. Whenever it takes damage, apply 1 Weak to the attacker.",
      triggers: { onDamaged: [status("weak", 1, "target")] },
      passive: { guard: true },
    },
    evolve: ["roundsSurvived", 14, "polar_bear"],
  }),
  pet("polar_bear", "Polar Bear", "ice", 2, "uncommon", 44, 5, "Bigger now.", {
    ability: {
      name: "Arctic Guard",
      description:
        "Guard: monsters attack it first. When it enters the field, apply 1 Frozen to the front monster. Whenever it takes damage, apply 1 Weak to the attacker.",
      triggers: { onEnter: [status("frozen", 1, "front")], onDamaged: [status("weak", 1, "target")] },
      passive: { guard: true },
    },
  }),
  pet("frost_wisp", "Frost Wisp", "ice", 1, "uncommon", 14, 4, "The chill you can't explain.", {
    ability: {
      name: "Chill Aura",
      description: "At the start of your turn, apply 1 Weak to all monsters.",
      triggers: { startOfTurn: [status("weak", 1, "all")] },
    },
  }),
  pet("snow_leopard", "Snow Leopard", "ice", 2, "rare", 20, 12, "You never see the first pounce.", {
    ability: {
      name: "Ambush",
      description: "When it enters the field, it attacks immediately. When it attacks a Frozen target, deal 8 more ice damage.",
      triggers: {
        onEnter: [{ kind: "petAttack", to: "self" }],
        onAttack: [{ kind: "conditional", condition: { type: "targetHasStatus", status: "frozen" }, then: [dmg(8)] }],
      },
    },
  }),
  pet("blizzard_dragon", "Blizzard Dragon", "ice", 3, "legendary", 32, 10, "Winter, with wings.", {
    ability: {
      name: "Eternal Winter",
      description: "When it enters the field, apply 1 Frozen to all monsters. Attacks every monster instead of the front one.",
      triggers: { onEnter: [status("frozen", 1, "all")] },
      passive: { attackPattern: "all" },
    },
  }),
];

/** Evolved forms: reachable only by evolving, never offered as rewards. */
export const EVOLVED_IDS = new Set<string>(
  PETS.flatMap((p) => (p.pet?.evolution ? [p.pet.evolution.evolvesTo] : [])),
);

// ----------------------------------------------------------------- others

const FIRE: CardDef[] = [
  // starter kit: cheap, fast, all offence
  card("ember", "Ember", "attack", "fire", 1, "starter", "monster", "Deal 5 fire damage. Apply 1 Burn.", [
    dmg(5),
    status("burn", 1),
  ]),
  card("spark", "Spark", "attack", "fire", 0, "starter", "monster", "Deal 3 fire damage.", [dmg(3)]),
  card("rile", "Rile", "skill", "fire", 0, "starter", "pet", "A pet loses 2 HP and gains 1 Strength.", [
    { kind: "loseHp", amount: 2, to: "target" },
    status("strength", 1, "target"),
  ]),
  card("flame_burst", "Flame Burst", "attack", "fire", 1, "common", "none", "Deal 5 fire damage to all monsters.", [
    dmg(5, { to: "all" }),
  ]),
  card("scorch", "Scorch", "attack", "fire", 1, "common", "monster", "Deal 4 fire damage. Apply 3 Burn.", [
    dmg(4),
    status("burn", 3),
  ]),
  card("fireball", "Fireball", "attack", "fire", 2, "uncommon", "monster", "Deal 14 fire damage. Apply 3 Burn.", [
    dmg(14),
    status("burn", 3),
  ]),
  card("inferno", "Inferno", "attack", "fire", 3, "rare", "monster", "Deal 25 fire damage.", [dmg(25)]),
  card("ignite", "Ignite", "skill", "fire", 1, "common", "pet", "A pet gains 2 Strength.", [status("strength", 2, "target")]),
  card("charge", "Charge!", "skill", "fire", 1, "common", "pet", "A pet attacks immediately.", [
    { kind: "petAttack", to: "target" },
  ]),
  card("kindle", "Kindle", "skill", "fire", 0, "uncommon", "pet", "A pet loses 3 HP. Gain 2 Energy.", [
    { kind: "loseHp", amount: 3, to: "target" },
    { kind: "energy", amount: 2 },
  ]),
  card("bonfire", "Bonfire", "power", "fire", 1, "uncommon", "none", "Your fire pets have +2 attack.", [], {
    power: { attackBonus: { type: "fire", amount: 2 } },
  }),
  card(
    "burning_spirit",
    "Burning Spirit",
    "power",
    "fire",
    2,
    "uncommon",
    "none",
    "Whenever one of your pets faints, deal 8 fire damage to the front monster.",
    [],
    { power: { hooks: { petFaint: [dmg(8, { to: "front" })] } } },
  ),
  card("wildfire", "Wildfire", "power", "fire", 2, "rare", "none", "At the end of each round, deal 3 fire damage to all monsters.", [], {
    power: { hooks: { roundEnd: [dmg(3, { to: "all" })] } },
  }),
  card(
    "rekindle",
    "Rekindle",
    "skill",
    "fire",
    2,
    "rare",
    "none",
    "The most recently fainted pet returns to the front of your line at full HP. Exhaust.",
    [{ kind: "revive", amount: 1, toField: true }],
    { exhaust: true },
  ),
  card("flame_lash", "Flame Lash", "attack", "fire", 1, "common", "monster", "Deal 7 fire damage. If the target has Burn, deal 7 more.", [
    dmg(7),
    { kind: "conditional", condition: { type: "targetHasStatus", status: "burn" }, then: [dmg(7)] },
  ]),
  card("cinder_shot", "Cinder Shot", "attack", "fire", 0, "common", "monster", "Deal 2 fire damage. Apply 2 Burn.", [
    dmg(2),
    status("burn", 2),
  ]),
  card("rally", "Rally", "skill", "fire", 1, "common", "none", "All your pets gain 1 Strength.", [status("strength", 1, "allies")]),
  card("twin_flames", "Twin Flames", "attack", "fire", 1, "uncommon", "monster", "Deal 4 fire damage twice.", [dmg(4, { times: 2 })]),
  card("backdraft", "Backdraft", "attack", "fire", 1, "uncommon", "monster", "Deal fire damage equal to twice the target's Burn.", [
    dmg(0, { perTargetStatus: { status: "burn", multiplier: 2 } }),
  ]),
  card("frenzy", "Frenzy", "skill", "fire", 2, "uncommon", "none", "All your pets attack immediately.", [
    { kind: "petAttack", to: "allies" },
  ]),
  card("hot_streak", "Hot Streak", "power", "fire", 1, "uncommon", "none", "Whenever you play a fire card, deal 2 fire damage to the front monster.", [], {
    power: { hooks: { cardPlayed: [dmg(2, { to: "front" })] }, cardFilter: "fire" },
  }),
  card("meteor", "Meteor", "attack", "fire", 3, "rare", "none", "Deal 14 fire damage to all monsters.", [dmg(14, { to: "all" })]),
  card("supernova", "Supernova", "attack", "fire", 3, "legendary", "none", "Deal 30 fire damage to all monsters. Exhaust.", [dmg(30, { to: "all" })], {
    exhaust: true,
  }),
  card("eternal_flame", "Eternal Flame", "power", "fire", 2, "legendary", "none", "At the start of your turn, all your pets gain 2 Strength.", [], {
    power: { hooks: { turnStart: [status("strength", 2, "allies")] } },
  }),
];

const PLANT: CardDef[] = [
  // starter kit: slow poison and patching up
  card("leaf_cut", "Leaf Cut", "attack", "plant", 1, "starter", "monster", "Deal 6 plant damage.", [dmg(6)]),
  card("spore_puff", "Spore Puff", "skill", "plant", 1, "starter", "monster", "Apply 3 Poison.", [status("poison", 3)]),
  card("tend", "Tend", "skill", "plant", 1, "starter", "pet", "A pet heals 3 HP and gains 3 Block.", [
    { kind: "heal", amount: 3, to: "target" },
    { kind: "block", amount: 3, to: "target" },
  ]),
  card("razor_leaf", "Razor Leaf", "attack", "plant", 1, "common", "monster", "Deal 8 plant damage.", [dmg(8)]),
  card("venom_fang", "Venom Fang", "attack", "plant", 1, "common", "monster", "Deal 5 plant damage. Apply 2 Poison.", [
    dmg(5),
    status("poison", 2),
  ]),
  card("blight", "Blight", "attack", "plant", 1, "uncommon", "monster", "Deal plant damage equal to twice the target's Poison.", [
    dmg(0, { perTargetStatus: { status: "poison", multiplier: 2 } }),
  ]),
  card("poison_powder", "Poison Powder", "skill", "plant", 1, "common", "monster", "Apply 4 Poison.", [status("poison", 4)]),
  card("entangle", "Entangle", "skill", "plant", 1, "common", "monster", "Apply 2 Weak.", [status("weak", 2)]),
  card("synthesis", "Synthesis", "skill", "plant", 1, "common", "pet", "A pet heals 6 HP.", [
    { kind: "heal", amount: 6, to: "target" },
  ]),
  card("toxic_spores", "Toxic Spores", "skill", "plant", 2, "uncommon", "none", "Apply 3 Poison to all monsters.", [
    status("poison", 3, "all"),
  ]),
  card("grow", "Grow", "skill", "plant", 1, "uncommon", "pet", "A pet gains 4 max HP and heals 4.", [
    { kind: "maxHp", amount: 4, to: "target" },
    { kind: "heal", amount: 4, to: "target" },
  ]),
  card("bark_armor", "Bark Armor", "power", "plant", 1, "uncommon", "none", "At the start of your turn, all your pets gain 3 Block.", [], {
    power: { hooks: { turnStart: [{ kind: "block", amount: 3, to: "allies" }] } },
  }),
  card("overgrowth", "Overgrowth", "power", "plant", 2, "rare", "none", "At the start of your turn, all your pets heal 3.", [], {
    power: { hooks: { turnStart: [{ kind: "heal", amount: 3, to: "allies" }] } },
  }),
  card(
    "second_bloom",
    "Second Bloom",
    "skill",
    "plant",
    2,
    "rare",
    "none",
    "Return every fainted pet card to your hand. Exhaust.",
    [{ kind: "revive", amount: "all" }],
    { exhaust: true },
  ),
  card("seed_bomb", "Seed Bomb", "attack", "plant", 2, "common", "none", "Deal 6 plant damage to all monsters.", [dmg(6, { to: "all" })]),
  card("nourish", "Nourish", "skill", "plant", 1, "common", "none", "All your pets heal 3.", [{ kind: "heal", amount: 3, to: "allies" }]),
  card("drain_vine", "Drain Vine", "attack", "plant", 1, "uncommon", "monster", "Deal 6 plant damage. Your front pet heals 4.", [
    dmg(6),
    { kind: "heal", amount: 4, to: "frontAlly" },
  ]),
  card("pollinate", "Pollinate", "skill", "plant", 1, "uncommon", "none", "Apply 2 Poison to all monsters. Draw 1 card.", [
    status("poison", 2, "all"),
    { kind: "draw", amount: 1 },
  ]),
  card("sap_flow", "Sap Flow", "power", "plant", 1, "uncommon", "none", "Whenever you play a plant card, your front pet heals 2.", [], {
    power: { hooks: { cardPlayed: [{ kind: "heal", amount: 2, to: "frontAlly" }] }, cardFilter: "plant" },
  }),
  card("spore_bloom", "Spore Bloom", "power", "plant", 2, "uncommon", "none", "At the end of each round, apply 1 Poison to all monsters.", [], {
    power: { hooks: { roundEnd: [status("poison", 1, "all")] } },
  }),
  card("contagion", "Contagion", "attack", "plant", 2, "rare", "none", "Deal plant damage to every monster equal to twice its Poison.", [
    dmg(0, { to: "all", perTargetStatus: { status: "poison", multiplier: 2 } }),
  ]),
  card("bloom", "Bloom", "skill", "plant", 2, "rare", "none", "All your pets gain 5 max HP and heal 5.", [
    { kind: "maxHp", amount: 5, to: "allies" },
    { kind: "heal", amount: 5, to: "allies" },
  ]),
  card("thorn_tempest", "Thorn Tempest", "attack", "plant", 2, "legendary", "none", "Deal 12 plant damage to all monsters. Apply 3 Poison to all monsters.", [
    dmg(12, { to: "all" }),
    status("poison", 3, "all"),
  ]),
  card(
    "plague_garden",
    "Plague Garden",
    "power",
    "plant",
    2,
    "legendary",
    "none",
    "At the end of each round, apply 2 Poison to all monsters, then deal plant damage to each equal to its Poison.",
    [],
    {
      power: {
        hooks: {
          roundEnd: [status("poison", 2, "all"), dmg(0, { to: "all", perTargetStatus: { status: "poison", multiplier: 1 } })],
        },
      },
    },
  ),
];

const WATER: CardDef[] = [
  // starter kit: block, debuffs, and every card replaces itself
  card("splash", "Splash", "attack", "water", 1, "starter", "monster", "Deal 6 water damage.", [dmg(6)]),
  card("bubble", "Bubble", "skill", "water", 1, "starter", "pet", "A pet gains 4 Block. Draw 1 card.", [
    { kind: "block", amount: 4, to: "target" },
    { kind: "draw", amount: 1 },
  ]),
  card("ripple", "Ripple", "skill", "water", 1, "starter", "monster", "Apply 1 Vulnerable. Draw 1 card.", [
    status("vulnerable", 1),
    { kind: "draw", amount: 1 },
  ]),
  card("water_gun", "Water Gun", "attack", "water", 1, "common", "monster", "Deal 7 water damage.", [dmg(7)]),
  card("bubble_beam", "Bubble Beam", "attack", "water", 1, "common", "monster", "Deal 5 water damage. Apply 1 Weak.", [
    dmg(5),
    status("weak", 1),
  ]),
  card("tidal_wave", "Tidal Wave", "attack", "water", 2, "uncommon", "none", "Deal 8 water damage to all monsters.", [
    dmg(8, { to: "all" }),
  ]),
  card("hydro_pump", "Hydro Pump", "attack", "water", 2, "rare", "monster", "Deal 18 water damage. Apply 2 Weak.", [
    dmg(18),
    status("weak", 2),
  ]),
  card("soak", "Soak", "skill", "water", 1, "common", "monster", "Apply 2 Vulnerable.", [status("vulnerable", 2)]),
  card("tide_pool", "Tide Pool", "skill", "water", 1, "common", "none", "Draw 2 cards.", [{ kind: "draw", amount: 2 }]),
  card("undertow", "Undertow", "skill", "water", 1, "common", "none", "Move the front monster to the back of its line.", [
    { kind: "reposition", to: "front", position: "back" },
  ]),
  card("recall", "Recall", "skill", "water", 1, "uncommon", "pet", "Return a pet to your hand.", [
    { kind: "returnToHand", to: "target" },
  ]),
  card(
    "rescue",
    "Rescue",
    "skill",
    "water",
    1,
    "uncommon",
    "none",
    "Return the most recently fainted pet card to your hand. Exhaust.",
    [{ kind: "revive", amount: 1 }],
    { exhaust: true },
  ),
  card("mirror_shield", "Mirror Shield", "skill", "water", 1, "uncommon", "pet", "A pet gains 10 Block.", [
    { kind: "block", amount: 10, to: "target" },
  ]),
  card(
    "rain_dance",
    "Rain Dance",
    "power",
    "water",
    1,
    "uncommon",
    "none",
    "Whenever you play a water card, your front pet gains 2 Block.",
    [],
    { power: { hooks: { cardPlayed: [{ kind: "block", amount: 2, to: "frontAlly" }] }, cardFilter: "water" } },
  ),
  card("aqua_ring", "Aqua Ring", "power", "water", 2, "rare", "none", "At the start of your turn, all your pets gain 4 Block.", [], {
    power: { hooks: { turnStart: [{ kind: "block", amount: 4, to: "allies" }] } },
  }),
  card("aqua_jet", "Aqua Jet", "attack", "water", 0, "common", "monster", "Deal 4 water damage. Draw 1 card.", [
    dmg(4),
    { kind: "draw", amount: 1 },
  ]),
  card("mist", "Mist", "skill", "water", 1, "common", "none", "All your pets gain 3 Block.", [{ kind: "block", amount: 3, to: "allies" }]),
  card("riptide", "Riptide", "attack", "water", 1, "uncommon", "monster", "Deal 6 water damage. Move the target to the back of its line.", [
    dmg(6),
    { kind: "reposition", to: "target", position: "back" },
  ]),
  card("whirlpool", "Whirlpool", "skill", "water", 2, "uncommon", "none", "Apply 2 Vulnerable to all monsters. Draw 1 card.", [
    status("vulnerable", 2, "all"),
    { kind: "draw", amount: 1 },
  ]),
  card("bubble_shield", "Bubble Shield", "power", "water", 1, "uncommon", "none", "Whenever a pet enters the field, it gains 4 Block.", [], {
    power: { hooks: { petEnter: [{ kind: "block", amount: 4, to: "target" }] } },
  }),
  card("maelstrom", "Maelstrom", "attack", "water", 3, "rare", "none", "Deal 10 water damage to all monsters. Apply 1 Weak to all monsters.", [
    dmg(10, { to: "all" }),
    status("weak", 1, "all"),
  ]),
  card("receding_tide", "Receding Tide", "skill", "water", 1, "rare", "none", "Return all your pets to your hand. Gain 2 Energy.", [
    { kind: "returnToHand", to: "allies" },
    { kind: "energy", amount: 2 },
  ]),
  card("great_flood", "Great Flood", "attack", "water", 3, "legendary", "none", "Deal 16 water damage to all monsters. Apply 2 Weak to all monsters.", [
    dmg(16, { to: "all" }),
    status("weak", 2, "all"),
  ]),
  card("moon_tide", "Moon Tide", "power", "water", 2, "legendary", "none", "At the start of your turn, gain 1 Energy and draw 1 card.", [], {
    power: { hooks: { turnStart: [{ kind: "energy", amount: 1 }, { kind: "draw", amount: 1 }] } },
  }),
];

const frozenBonus = (amount: number): Effect => ({
  kind: "conditional",
  condition: { type: "targetHasStatus", status: "frozen" },
  then: [dmg(amount)],
});

const EARTH: CardDef[] = [
  // starter kit: block for one, block for all, and a rock to the face
  card("rock_throw", "Rock Throw", "attack", "earth", 1, "starter", "monster", "Deal 6 earth damage.", [dmg(6)]),
  card("harden", "Harden", "skill", "earth", 1, "starter", "pet", "A pet gains 5 Block.", [{ kind: "block", amount: 5, to: "target" }]),
  card("brace", "Brace", "skill", "earth", 0, "starter", "none", "All your pets gain 2 Block.", [{ kind: "block", amount: 2, to: "allies" }]),
  card("stone_fist", "Stone Fist", "attack", "earth", 1, "common", "monster", "Deal 6 earth damage. Your front pet gains 3 Block.", [
    dmg(6),
    { kind: "block", amount: 3, to: "frontAlly" },
  ]),
  card("boulder", "Boulder", "attack", "earth", 2, "common", "monster", "Deal 12 earth damage.", [dmg(12)]),
  card("pebble_shot", "Pebble Shot", "attack", "earth", 0, "common", "monster", "Deal 3 earth damage. Your front pet gains 2 Block.", [
    dmg(3),
    { kind: "block", amount: 2, to: "frontAlly" },
  ]),
  card("stone_skin", "Stone Skin", "skill", "earth", 1, "common", "pet", "A pet gains 7 Block.", [{ kind: "block", amount: 7, to: "target" }]),
  card("rampart", "Rampart", "skill", "earth", 1, "common", "none", "All your pets gain 4 Block.", [{ kind: "block", amount: 4, to: "allies" }]),
  card("fortify", "Fortify", "skill", "earth", 1, "common", "pet", "A pet gains 4 Block and 1 Strength.", [
    { kind: "block", amount: 4, to: "target" },
    status("strength", 1, "target"),
  ]),
  card("tremor", "Tremor", "attack", "earth", 1, "common", "none", "Deal 4 earth damage to all monsters.", [dmg(4, { to: "all" })]),
  card("avalanche", "Avalanche", "attack", "earth", 1, "uncommon", "monster", "Deal earth damage equal to your front pet's Block.", [
    dmg(0, { perFrontAllyBlock: 1 }),
  ]),
  card("landslide", "Landslide", "attack", "earth", 2, "uncommon", "none", "Deal 7 earth damage to all monsters. Move the front monster to the back of its line.", [
    dmg(7, { to: "all" }),
    { kind: "reposition", to: "front", position: "back" },
  ]),
  card("bedrock", "Bedrock", "power", "earth", 1, "uncommon", "none", "At the start of your turn, your front pet gains 5 Block.", [], {
    power: { hooks: { turnStart: [{ kind: "block", amount: 5, to: "frontAlly" }] } },
  }),
  card("quarry", "Quarry", "power", "earth", 1, "uncommon", "none", "Whenever you play an earth card, your front pet gains 3 Block.", [], {
    power: { hooks: { cardPlayed: [{ kind: "block", amount: 3, to: "frontAlly" }] }, cardFilter: "earth" },
  }),
  card("earthen_armor", "Earthen Armor", "skill", "earth", 2, "uncommon", "none", "All your pets gain 6 Block and 1 Strength.", [
    { kind: "block", amount: 6, to: "allies" },
    status("strength", 1, "allies"),
  ]),
  card("sinkhole", "Sinkhole", "skill", "earth", 1, "uncommon", "monster", "Apply 2 Weak. Move the target to the back of its line.", [
    status("weak", 2),
    { kind: "reposition", to: "target", position: "back" },
  ]),
  card("fissure", "Fissure", "attack", "earth", 1, "uncommon", "monster", "Deal 10 earth damage. Apply 1 Weak.", [dmg(10), status("weak", 1)]),
  card("entrench", "Entrench", "skill", "earth", 1, "uncommon", "pet", "A pet gains 6 Block and 3 max HP.", [
    { kind: "block", amount: 6, to: "target" },
    { kind: "maxHp", amount: 3, to: "target" },
  ]),
  card("earthquake", "Earthquake", "attack", "earth", 3, "rare", "none", "Deal 12 earth damage to all monsters. Move the front monster to the back of its line.", [
    dmg(12, { to: "all" }),
    { kind: "reposition", to: "front", position: "back" },
  ]),
  card("rockslide", "Rockslide", "attack", "earth", 2, "rare", "none", "Deal earth damage to every monster equal to your front pet's Block.", [
    dmg(0, { to: "all", perFrontAllyBlock: 1 }),
  ]),
  card("mountain_heart", "Mountain Heart", "power", "earth", 2, "rare", "none", "At the start of your turn, all your pets gain 5 Block.", [], {
    power: { hooks: { turnStart: [{ kind: "block", amount: 5, to: "allies" }] } },
  }),
  card("monolith", "Monolith", "skill", "earth", 2, "rare", "pet", "A pet gains 12 Block and 2 Strength.", [
    { kind: "block", amount: 12, to: "target" },
    status("strength", 2, "target"),
  ]),
  card("world_quake", "World Quake", "attack", "earth", 3, "legendary", "none", "Deal 22 earth damage to all monsters. Exhaust.", [dmg(22, { to: "all" })], {
    exhaust: true,
  }),
  card(
    "living_mountain",
    "Living Mountain",
    "power",
    "earth",
    2,
    "legendary",
    "none",
    "At the start of your turn, all your pets gain 6 Block and 1 Strength.",
    [],
    { power: { hooks: { turnStart: [{ kind: "block", amount: 6, to: "allies" }, status("strength", 1, "allies")] } } },
  ),
];

const ELECTRIC: CardDef[] = [
  // starter kit: attacks that refund energy and a free cantrip
  card("zap", "Zap", "attack", "electric", 1, "starter", "monster", "Deal 5 electric damage. Gain 1 Energy.", [dmg(5), { kind: "energy", amount: 1 }]),
  card("arc", "Arc", "attack", "electric", 0, "starter", "monster", "Deal 2 electric damage twice.", [dmg(2, { times: 2 })]),
  card("surge", "Surge", "skill", "electric", 0, "starter", "none", "Gain 1 Energy. Draw 1 card.", [
    { kind: "energy", amount: 1 },
    { kind: "draw", amount: 1 },
  ]),
  card("shock", "Shock", "attack", "electric", 1, "common", "monster", "Deal 7 electric damage.", [dmg(7)]),
  card("bolt", "Bolt", "attack", "electric", 0, "common", "monster", "Deal 4 electric damage.", [dmg(4)]),
  card("chain_lightning", "Chain Lightning", "attack", "electric", 2, "common", "none", "Deal 6 electric damage to all monsters.", [dmg(6, { to: "all" })]),
  card("battery", "Battery", "skill", "electric", 1, "common", "none", "Gain 3 Energy. Exhaust.", [{ kind: "energy", amount: 3 }], { exhaust: true }),
  card("static_field", "Static Field", "skill", "electric", 1, "common", "none", "Apply 1 Weak to all monsters. Gain 1 Energy.", [
    status("weak", 1, "all"),
    { kind: "energy", amount: 1 },
  ]),
  card("jumpstart", "Jumpstart", "skill", "electric", 1, "common", "pet", "A pet attacks immediately. Gain 1 Energy.", [
    { kind: "petAttack", to: "target" },
    { kind: "energy", amount: 1 },
  ]),
  card("volt_tackle", "Volt Tackle", "attack", "electric", 1, "common", "monster", "Deal 6 electric damage. Gain 1 Energy.", [dmg(6), { kind: "energy", amount: 1 }]),
  card("thunderbolt", "Thunderbolt", "attack", "electric", 2, "uncommon", "monster", "Deal 14 electric damage. Apply 1 Weak.", [dmg(14), status("weak", 1)]),
  card("overcharge", "Overcharge", "skill", "electric", 0, "uncommon", "none", "Gain 2 Energy. Your front pet loses 3 HP.", [
    { kind: "energy", amount: 2 },
    { kind: "loseHp", amount: 3, to: "frontAlly" },
  ]),
  card("dynamo", "Dynamo", "power", "electric", 1, "uncommon", "none", "Whenever a pet enters the field, gain 1 Energy.", [], {
    power: { hooks: { petEnter: [{ kind: "energy", amount: 1 }] } },
  }),
  card("static_charge", "Static Charge", "power", "electric", 1, "uncommon", "none", "Whenever you play an electric card, deal 1 electric damage to all monsters.", [], {
    power: { hooks: { cardPlayed: [dmg(1, { to: "all" })] }, cardFilter: "electric" },
  }),
  card("discharge", "Discharge", "attack", "electric", 1, "uncommon", "none", "Deal 4 electric damage to all monsters. Gain 1 Energy.", [
    dmg(4, { to: "all" }),
    { kind: "energy", amount: 1 },
  ]),
  card("arc_flash", "Arc Flash", "attack", "electric", 1, "uncommon", "monster", "Deal 3 electric damage three times.", [dmg(3, { times: 3 })]),
  card("power_surge", "Power Surge", "skill", "electric", 2, "uncommon", "none", "All your pets gain 1 Strength. Gain 2 Energy.", [
    status("strength", 1, "allies"),
    { kind: "energy", amount: 2 },
  ]),
  card("tesla_coil", "Tesla Coil", "power", "electric", 2, "uncommon", "none", "At the end of each round, deal 5 electric damage to a random monster.", [], {
    power: { hooks: { roundEnd: [dmg(5, { to: "random" })] } },
  }),
  card("capacitor", "Capacitor", "power", "electric", 2, "rare", "none", "At the start of your turn, gain 1 Energy.", [], {
    power: { hooks: { turnStart: [{ kind: "energy", amount: 1 }] } },
  }),
  card("lightning_storm", "Lightning Storm", "attack", "electric", 3, "rare", "none", "Deal 12 electric damage to all monsters. Apply 1 Weak to all monsters.", [
    dmg(12, { to: "all" }),
    status("weak", 1, "all"),
  ]),
  card("overdrive", "Overdrive", "skill", "electric", 1, "rare", "none", "Gain 3 Energy. Draw 2 cards. Exhaust.", [
    { kind: "energy", amount: 3 },
    { kind: "draw", amount: 2 },
  ], { exhaust: true }),
  card("gigavolt", "Gigavolt", "attack", "electric", 2, "rare", "monster", "Deal 20 electric damage.", [dmg(20)]),
  card("judgment_bolt", "Judgment Bolt", "attack", "electric", 3, "legendary", "monster", "Deal 40 electric damage. Gain 3 Energy. Exhaust.", [
    dmg(40),
    { kind: "energy", amount: 3 },
  ], { exhaust: true }),
  card("perpetual_motion", "Perpetual Motion", "power", "electric", 3, "legendary", "none", "At the start of your turn, gain 2 Energy and draw 1 card.", [], {
    power: { hooks: { turnStart: [{ kind: "energy", amount: 2 }, { kind: "draw", amount: 1 }] } },
  }),
];

const ICE: CardDef[] = [
  // starter kit: one freeze, two shatters, and a free snowball
  card("icicle", "Icicle", "attack", "ice", 1, "starter", "monster", "Deal 5 ice damage. If the target is Frozen, deal 5 more.", [dmg(5), frozenBonus(5)]),
  card("snowball", "Snowball", "attack", "ice", 0, "starter", "monster", "Deal 3 ice damage.", [dmg(3)]),
  card("frost_breath", "Frost Breath", "skill", "ice", 1, "starter", "monster", "Apply 1 Frozen.", [status("frozen", 1)]),
  card("ice_shard", "Ice Shard", "attack", "ice", 1, "common", "monster", "Deal 7 ice damage.", [dmg(7)]),
  card("cold_snap", "Cold Snap", "attack", "ice", 1, "common", "monster", "Deal 5 ice damage. Apply 1 Weak.", [dmg(5), status("weak", 1)]),
  card("hail", "Hail", "attack", "ice", 2, "common", "none", "Deal 6 ice damage to all monsters.", [dmg(6, { to: "all" })]),
  card("freeze", "Freeze", "skill", "ice", 2, "common", "monster", "Apply 1 Frozen.", [status("frozen", 1)]),
  card("shatter", "Shatter", "attack", "ice", 1, "common", "monster", "Deal 6 ice damage. If the target is Frozen, deal 8 more.", [dmg(6), frozenBonus(8)]),
  card("snow_drift", "Snow Drift", "skill", "ice", 1, "common", "none", "Apply 1 Weak to all monsters. Draw 1 card.", [
    status("weak", 1, "all"),
    { kind: "draw", amount: 1 },
  ]),
  card("icy_wind", "Icy Wind", "attack", "ice", 1, "common", "none", "Deal 3 ice damage to all monsters. Apply 1 Weak to all monsters.", [
    dmg(3, { to: "all" }),
    status("weak", 1, "all"),
  ]),
  card("deep_freeze", "Deep Freeze", "skill", "ice", 2, "uncommon", "monster", "Apply 2 Frozen.", [status("frozen", 2)]),
  card("glacier", "Glacier", "attack", "ice", 2, "uncommon", "monster", "Deal 16 ice damage.", [dmg(16)]),
  card("ice_lance", "Ice Lance", "attack", "ice", 1, "uncommon", "monster", "Deal 8 ice damage. If the target is Frozen, deal 10 more.", [dmg(8), frozenBonus(10)]),
  card("permafrost", "Permafrost", "power", "ice", 1, "uncommon", "none", "Whenever you play an ice card, apply 1 Weak to the front monster.", [], {
    power: { hooks: { cardPlayed: [status("weak", 1, "front")] }, cardFilter: "ice" },
  }),
  card("winter_coat", "Winter Coat", "power", "ice", 1, "uncommon", "none", "Your ice pets have +2 attack.", [], {
    power: { attackBonus: { type: "ice", amount: 2 } },
  }),
  card("flash_freeze", "Flash Freeze", "skill", "ice", 1, "uncommon", "none", "Apply 1 Frozen to the front monster. Draw 1 card.", [
    status("frozen", 1, "front"),
    { kind: "draw", amount: 1 },
  ]),
  card("cryo_blast", "Cryo Blast", "attack", "ice", 2, "uncommon", "none", "Deal 7 ice damage to all monsters. Apply 1 Weak to all monsters.", [
    dmg(7, { to: "all" }),
    status("weak", 1, "all"),
  ]),
  card("rime", "Rime", "power", "ice", 1, "uncommon", "none", "At the end of each round, apply 1 Weak to all monsters.", [], {
    power: { hooks: { roundEnd: [status("weak", 1, "all")] } },
  }),
  card("frost_nova", "Frost Nova", "skill", "ice", 2, "rare", "none", "Apply 1 Frozen to all monsters. Exhaust.", [status("frozen", 1, "all")], {
    exhaust: true,
  }),
  card("absolute_zero", "Absolute Zero", "attack", "ice", 3, "rare", "monster", "Deal 20 ice damage. Apply 1 Frozen.", [dmg(20), status("frozen", 1)]),
  card("hoarfrost", "Hoarfrost", "power", "ice", 2, "rare", "none", "Whenever a pet enters the field, apply 1 Frozen to the front monster.", [], {
    power: { hooks: { petEnter: [status("frozen", 1, "front")] } },
  }),
  card("shatterstorm", "Shatterstorm", "attack", "ice", 2, "rare", "none", "Deal ice damage to every monster equal to 8 times its Frozen.", [
    dmg(0, { to: "all", perTargetStatus: { status: "frozen", multiplier: 8 } }),
  ]),
  card("fimbulwinter", "Fimbulwinter", "attack", "ice", 3, "legendary", "none", "Deal 18 ice damage to all monsters. Apply 1 Frozen to all monsters. Exhaust.", [
    dmg(18, { to: "all" }),
    status("frozen", 1, "all"),
  ], { exhaust: true }),
  card("glacial_heart", "Glacial Heart", "power", "ice", 2, "legendary", "none", "Whenever you play an ice card, deal 3 ice damage to all monsters.", [], {
    power: { hooks: { cardPlayed: [dmg(3, { to: "all" })] }, cardFilter: "ice" },
  }),
];

const defs: CardDef[] = [...PETS, ...FIRE, ...PLANT, ...WATER, ...EARTH, ...ELECTRIC, ...ICE];

export const CARDS: Record<string, CardDef> = Object.fromEntries(defs.map((d) => [d.id, d]));

export function getCardDef(id: string): CardDef {
  const def = CARDS[id];
  if (!def) throw new Error(`Unknown card: ${id}`);
  return def;
}

/** Cards that can appear as rewards: everything non-starter, minus evolved forms. */
export const REWARD_POOL: CardDef[] = defs.filter((d) => !EVOLVED_IDS.has(d.id) && d.rarity !== "starter");

/**
 * One 5-card kit per starter type: a pet and four tricks. A run's starting
 * deck is two of these combined. Each kit has its own shape:
 *  - fire:  two Embers plus a free Spark and a free Rile. Fast, all offence.
 *  - plant: two Spore Puffs, one Leaf Cut, one Tend. Slow poison and upkeep.
 *  - water: two Bubbles, a Splash and a Ripple. Block and debuffs that cycle.
 *  - earth: two Hardens, a Rock Throw and a free Brace. Block for one, block for all.
 *  - electric: two Zaps, a free Arc and a free Surge. Attacks that refund energy.
 *  - ice: two Icicles, a free Snowball and a Frost Breath. Freeze, then shatter.
 */
export const STARTER_DECKS: Record<StarterType, string[]> = {
  fire: ["sparkpup", "ember", "ember", "spark", "rile"],
  plant: ["nettling", "spore_puff", "spore_puff", "leaf_cut", "tend"],
  water: ["tadpole", "bubble", "bubble", "splash", "ripple"],
  earth: ["pebblit", "harden", "harden", "rock_throw", "brace"],
  electric: ["zaplet", "zap", "zap", "arc", "surge"],
  ice: ["snowpup", "icicle", "icicle", "snowball", "frost_breath"],
};
