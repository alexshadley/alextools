// Plain-text rendering of a monster intent, shared by the combat log, the CLI
// and the LLM playtester. Moves have no names, so this is their only prose.

import type { Intent, IntentPart, IntentTarget, StatusId } from "./types";

const STATUS_NAME: Record<StatusId, string> = {
  strength: "Strength",
  vulnerable: "Vulnerable",
  weak: "Weak",
  poison: "Poison",
  burn: "Burn",
  frozen: "Frozen",
};

const TARGET: Record<IntentTarget, string> = {
  front: "front",
  back: "back pet",
  all: "all pets",
  self: "self",
  allies: "allies",
  none: "",
};

function partText(p: IntentPart): string {
  switch (p.kind) {
    case "damage": {
      const eff = p.effectiveness === 2 ? " (x2)" : p.effectiveness === 0.5 ? " (x0.5)" : "";
      return `${p.amount}${p.hits > 1 ? `x${p.hits}` : ""} damage -> ${TARGET[p.target]}${eff}`;
    }
    case "block":
      return `${p.amount} block${p.target === "self" ? "" : ` -> ${TARGET[p.target]}`}`;
    case "heal":
      return `heal ${p.amount}${p.target === "self" ? "" : ` -> ${TARGET[p.target]}`}`;
    case "status":
      return `${STATUS_NAME[p.status]} ${p.amount} -> ${TARGET[p.target]}`;
    case "shove":
      return `shove ${TARGET[p.target]} pet to the back`;
    case "summon":
      return `summon ${p.monster}`;
  }
}

/** e.g. "12 damage -> front (x2), Weak 1 -> front". */
export function intentText(i: Intent): string {
  if (i.parts.length === 0) return "nothing";
  return i.parts.map(partText).join(", ");
}
