// Plain-text rendering of game state, used by the CLI and by agents.

import { getCardDef, STARTER_DECKS } from "./cards";
import { currentMap, currentNode, getEvoProgress, getLegalActions, restRecoverAmount } from "./engine";
import { AREAS, getNode, NODE_INFO, reachableNodes } from "./map";
import { getTrinketDef } from "./trinkets";
import type { CardInstance, Combatant, GameState, PlayerAction, Statuses } from "./types";
import { intentText } from "./intentText";
import { NUM_AREAS, STARTER_TYPES } from "./types";

const EVO_LABEL: Record<string, string> = {
  damageDealt: "dmg dealt",
  roundsSurvived: "rounds survived",
  kills: "kills",
  typeCardsPlayed: "same-type cards played",
};

export function describeCard(card: CardInstance | string): string {
  const def = getCardDef(typeof card === "string" ? card : card.defId);
  let text = `${def.name} [${def.cost}] (${def.kind}/${def.type})`;
  if (def.pet) {
    text += ` HP ${def.pet.hp} ATK ${def.pet.attack}`;
    if (def.pet.ability) text += ` - ${def.pet.ability.name}: ${def.pet.ability.description}`;
    if (def.pet.evolution) {
      const evo = def.pet.evolution;
      text += ` {evolves into ${getCardDef(evo.evolvesTo).name} after ${evo.condition.amount} ${EVO_LABEL[evo.condition.kind]}}`;
    }
  } else {
    text += ` - ${def.description}`;
  }
  if (def.exhaust) text += " {Exhaust}";
  return text;
}

export function describeStatuses(st: Statuses): string {
  const parts = Object.entries(st)
    .filter(([, v]) => v !== undefined && v !== 0)
    .map(([k, v]) => `${k} ${v}`);
  return parts.length ? parts.join(", ") : "-";
}

function describeCombatant(c: Combatant): string {
  return `${c.name} (${c.type}): ${c.hp}/${c.maxHp} HP, ${c.block} block, statuses: ${describeStatuses(c.statuses)}`;
}

export function describeAction(state: GameState, a: PlayerAction): string {
  switch (a.type) {
    case "chooseStarters":
      return `start with ${a.types[0]} + ${a.types[1]}`;
    case "playCard": {
      const c = state.combat;
      const card = c?.hand.find((h) => h.uid === a.cardUid);
      const name = card ? getCardDef(card.defId).name : a.cardUid;
      if (a.slot !== undefined) {
        const where = a.slot === 0 ? "front" : a.slot === (c?.pets.length ?? 0) ? "back" : `slot ${a.slot}`;
        return `play ${name} -> ${where}`;
      }
      const target = a.targetId
        ? (c?.monsters.find((m) => m.id === a.targetId)?.name ??
          c?.pets.find((p) => p.id === a.targetId)?.name ??
          a.targetId)
        : null;
      return `play ${name}${target ? ` -> ${target}` : ""}`;
    }
    case "endTurn":
      return "end turn";
    case "chooseReward":
      return `take ${getCardDef(a.cardDefId).name}`;
    case "skipReward":
      return "skip card reward";
    case "chooseTrinket":
      return `take trinket ${getTrinketDef(a.trinketId).name}`;
    case "skipTrinket":
      return "skip trinket";
    case "chooseNode": {
      const node = getNode(currentMap(state), a.nodeId);
      return `go to ${NODE_INFO[node.kind].name.toLowerCase()} [${node.id}]`;
    }
    case "buyCard": {
      const item = state.shop?.cards.find((c) => c.defId === a.cardDefId);
      return `buy ${getCardDef(a.cardDefId).name}${item ? ` for ${item.price} gold` : ""}`;
    }
    case "buyTrinket": {
      const item = state.shop?.trinkets.find((t) => t.id === a.trinketId);
      return `buy trinket ${getTrinketDef(a.trinketId).name}${item ? ` for ${item.price} gold` : ""}`;
    }
    case "leaveShop":
      return "leave the shop";
    case "restRecover":
      return `rest (recover ${restRecoverAmount(state)} lives)`;
    case "restRemove": {
      const card = state.deck.find((c) => c.uid === a.cardUid);
      return `remove ${card ? getCardDef(card.defId).name : a.cardUid} from the deck`;
    }
    case "takeLoot":
      return "open the chest";
  }
}

export function describeState(state: GameState, opts: { legal?: boolean; log?: number } = {}): string {
  const lines: string[] = [];
  const area = AREAS[Math.min(state.area, AREAS.length - 1)];
  lines.push(
    `Phase: ${state.phase} | Area ${Math.min(state.area + 1, NUM_AREAS)}/${NUM_AREAS} (${area.name}) | Fights so far ${state.fights} | Lives ${state.lives}/${state.maxLives} | Gold ${state.gold} | Deck ${state.deck.length} cards | Seed ${state.seed}`,
  );
  if (state.trinkets.length) {
    lines.push(`Trinkets: ${state.trinkets.map((id) => `${getTrinketDef(id).name} (${getTrinketDef(id).description})`).join("; ")}`);
  }
  if (state.phase === "setup") {
    lines.push("Setup - choose two different starter types. Each brings a 5-card kit; together they form your 10-card deck:");
    for (const t of STARTER_TYPES) {
      lines.push(`  ${t}:`);
      for (const id of STARTER_DECKS[t]) lines.push(`    ${describeCard(id)}`);
    }
  }
  if (state.starters.length) lines.push(`Starters: ${state.starters.join(" + ")}`);
  if (state.phase === "map") {
    const map = currentMap(state);
    const here = currentNode(state);
    lines.push(
      `Map of ${area.name}: ${map.rows} rows, boss at the top. ${here ? `You are at row ${here.row} (${NODE_INFO[here.kind].name}).` : "Pick where to start."}`,
    );
    lines.push("Next stops:");
    for (const n of reachableNodes(map, state.position)) {
      const info = NODE_INFO[n.kind];
      const onward = n.next.map((id) => NODE_INFO[getNode(map, id).kind].name.toLowerCase());
      lines.push(`  [${n.id}] ${info.name} - ${info.description}${onward.length ? ` Leads to: ${onward.join(", ")}.` : ""}`);
    }
  }
  if (state.phase === "shop" && state.shop) {
    lines.push(`Shop (you have ${state.gold} gold):`);
    state.shop.cards.forEach((item, i) => lines.push(`  card ${i}. [${item.defId}] ${item.price}g ${describeCard(item.defId)}`));
    state.shop.trinkets.forEach((item, i) => {
      const def = getTrinketDef(item.id);
      lines.push(`  trinket ${i}. [${item.id}] ${item.price}g ${def.name}: ${def.description}`);
    });
    if (state.shop.cards.length + state.shop.trinkets.length === 0) lines.push("  (sold out)");
  }
  if (state.phase === "rest") {
    lines.push(`Rest site: recover ${restRecoverAmount(state)} lives, or remove one card from your deck permanently.`);
    lines.push("Deck:");
    state.deck.forEach((card) => lines.push(`  [${card.uid}] ${describeCard(card)}`));
  }
  if (state.phase === "chest" && state.chest) {
    const t = state.chest.trinketId ? ` and a trinket: ${getTrinketDef(state.chest.trinketId).name} (${getTrinketDef(state.chest.trinketId).description})` : "";
    lines.push(`Chest: ${state.chest.gold} gold${t}.`);
  }
  if (state.combat) {
    const c = state.combat;
    lines.push(`Combat: ${c.encounterName}, round ${c.turn}, energy ${c.energy}/${c.maxEnergy}`);
    const powers = Object.entries(c.powers).map(([id, n]) => `${getCardDef(id).name}${n > 1 ? ` x${n}` : ""}`);
    if (powers.length) lines.push(`  Powers: ${powers.join(", ")}`);
    lines.push("Field (front -> back):");
    if (c.pets.length === 0) lines.push("  (empty - you lose a life when the monsters' turn starts)");
    c.pets.forEach((p, i) => {
      const evo = getEvoProgress(state, p.cardUid);
      const evoText = evo ? `, evo ${evo.progress}/${evo.needed} ${EVO_LABEL[evo.kind]}` : "";
      lines.push(`  ${i}. [${p.id}] ${describeCombatant(p)}, atk ${p.attack}${evoText}`);
    });
    lines.push("Monsters (front -> back):");
    c.monsters.forEach((m, i) => {
      if (m.hp <= 0) {
        lines.push(`  ${i}. [${m.id}] ${m.name}: defeated`);
        return;
      }
      lines.push(`  ${i}. [${m.id}] ${describeCombatant(m)}`);
      lines.push(`       intent: ${intentText(m.intent)}`);
    });
    lines.push(`Hand (${c.hand.length}):`);
    c.hand.forEach((card, i) => lines.push(`  ${i}. [${card.uid}] ${describeCard(card)}`));
    lines.push(
      `Draw ${c.drawPile.length} | Discard ${c.discardPile.length} | Exhaust ${c.exhaustPile.length}` +
        ` | Fainted ${c.faintedPile.length}${
          c.faintedPile.length > 0
            ? ` (${c.faintedPile.map((card) => getCardDef(card.defId).name).join(", ")})`
            : ""
        }`,
    );
  }
  if (state.evolutions.length && (state.phase === "reward" || state.phase === "victory")) {
    lines.push("Evolved after that fight:");
    for (const e of state.evolutions) {
      lines.push(`  [${e.cardUid}] ${getCardDef(e.fromDefId).name} -> ${describeCard(e.toDefId)}`);
    }
  }
  if (state.phase === "reward" && state.reward) {
    lines.push(`Rewards: +${state.reward.gold} gold.`);
    if (state.reward.trinkets) {
      lines.push("Trinket - choose one:");
      state.reward.trinkets.forEach((id, i) => lines.push(`  ${i}. [${id}] ${getTrinketDef(id).name}: ${getTrinketDef(id).description}`));
    }
    if (state.reward.cards) {
      lines.push("Card reward - choose one:");
      state.reward.cards.forEach((id, i) => lines.push(`  ${i}. [${id}] ${describeCard(id)}`));
    }
  }
  if (state.phase === "victory") lines.push("*** VICTORY ***");
  if (state.phase === "defeat") lines.push("*** DEFEAT ***");
  if (opts.log) {
    lines.push("Recent log:");
    for (const l of state.log.slice(-opts.log)) lines.push(`  ${l}`);
  }
  if (opts.legal) {
    lines.push("Legal actions:");
    getLegalActions(state).forEach((a, i) =>
      lines.push(`  ${i}. ${describeAction(state, a)}  ${JSON.stringify(a)}`),
    );
  }
  return lines.join("\n");
}
