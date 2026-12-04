// Area maps in the style of Slay the Spire: a grid of rows, a handful of
// branching paths from the bottom row to a single boss at the top, and a
// node kind at every stop. Everything is rolled from the run RNG at
// createGame so a seed always produces the same maps.

import type { Rng } from "./rng";
import { MAP_COLS, MAP_ROWS, type AreaMap, type MapNode, type NodeKind } from "./types";

export interface AreaDef {
  name: string;
  /** Monster HP multiplier. */
  hpScale: number;
  /** Strength every monster starts the fight with. */
  strength: number;
}

export const AREAS: AreaDef[] = [
  { name: "The Outskirts", hpScale: 1, strength: 0 },
  { name: "The Deep Woods", hpScale: 1.3, strength: 1 },
  { name: "The Summit", hpScale: 1.6, strength: 2 },
];

/** Number of paths walked from the bottom row; their union is the map. */
const PATHS = 6;
/** Row that always holds a chest. */
const CHEST_ROW = 4;
/** Elites and rest sites only appear from this row on. */
const MIN_SPECIAL_ROW = 3;

const SPECIAL: NodeKind[] = ["elite", "shop", "rest", "chest"];

export const nodeId = (row: number, col: number) => `n${row}-${col}`;

/** Roll a node kind. Special kinds never repeat straight after a parent of the same kind. */
function rollKind(rng: Rng, row: number, lastRow: number, parents: NodeKind[]): NodeKind {
  if (row === 0) return "combat";
  if (row === lastRow) return "rest";
  if (row === CHEST_ROW) return "chest";
  const weights: [NodeKind, number][] =
    row < MIN_SPECIAL_ROW
      ? [
          ["combat", 0.84],
          ["shop", 0.1],
          ["chest", 0.06],
        ]
      : [
          ["combat", 0.6],
          ["elite", 0.16],
          ["shop", 0.09],
          ["rest", row === lastRow - 1 ? 0 : 0.12],
          ["chest", 0.03],
        ];
  const allowed = weights.filter(([k, w]) => w > 0 && !(SPECIAL.includes(k) && parents.includes(k)));
  const total = allowed.reduce((s, [, w]) => s + w, 0);
  let r = rng.float() * total;
  for (const [k, w] of allowed) {
    r -= w;
    if (r < 0) return k;
  }
  return "combat";
}

export function generateMap(rng: Rng, area: number, bossId: string): AreaMap {
  const rows = MAP_ROWS;
  const cols = MAP_COLS;
  const lastRow = rows - 2; // the last regular row; rows - 1 is the boss
  const present: boolean[][] = Array.from({ length: rows }, () => Array(cols).fill(false));
  const edges: Set<number>[][] = Array.from({ length: rows }, () => Array.from({ length: cols }, () => new Set<number>()));

  // Walk PATHS paths upwards, each step moving at most one column, never crossing another path.
  const starts: number[] = [];
  for (let p = 0; p < PATHS; p++) {
    let x = rng.int(cols);
    if (p === 1) while (x === starts[0]) x = rng.int(cols);
    starts.push(x);
    present[0][x] = true;
    for (let row = 0; row < lastRow; row++) {
      let nx = Math.min(cols - 1, Math.max(0, x + rng.int(3) - 1));
      if (nx < x && edges[row][x - 1].has(x)) nx = x;
      if (nx > x && edges[row][x + 1].has(x)) nx = x;
      edges[row][x].add(nx);
      present[row + 1][nx] = true;
      x = nx;
    }
  }

  // Assign kinds row by row so a node knows what its parents are.
  const kinds: (NodeKind | null)[][] = Array.from({ length: rows }, () => Array(cols).fill(null));
  for (let row = 0; row <= lastRow; row++) {
    for (let col = 0; col < cols; col++) {
      if (!present[row][col]) continue;
      const parents: NodeKind[] = [];
      if (row > 0) {
        for (let pc = 0; pc < cols; pc++) {
          if (edges[row - 1][pc].has(col) && kinds[row - 1][pc]) parents.push(kinds[row - 1][pc]!);
        }
      }
      kinds[row][col] = rollKind(rng, row, lastRow, parents);
    }
  }

  // Every area gets at least one shop and one miniboss: convert a regular fight if the rolls missed.
  for (const want of ["shop", "elite"] as const) {
    if (kinds.some((r) => r.includes(want))) continue;
    const spots: [number, number][] = [];
    for (let row = MIN_SPECIAL_ROW; row < lastRow; row++) {
      for (let col = 0; col < cols; col++) if (kinds[row][col] === "combat") spots.push([row, col]);
    }
    if (spots.length === 0) continue;
    const [row, col] = rng.pick(spots);
    kinds[row][col] = want;
  }

  const nodes: MapNode[] = [];
  const bossCol = Math.floor(cols / 2);
  for (let row = 0; row <= lastRow; row++) {
    for (let col = 0; col < cols; col++) {
      const kind = kinds[row][col];
      if (!kind) continue;
      const next = row === lastRow ? [nodeId(rows - 1, bossCol)] : [...edges[row][col]].sort().map((c) => nodeId(row + 1, c));
      const node: MapNode = {
        id: nodeId(row, col),
        row,
        col,
        kind,
        next,
        dx: (rng.float() - 0.5) * 0.5,
        dy: (rng.float() - 0.5) * 0.4,
      };
      // Fights are rolled when the node is entered (see chooseNode in engine.ts),
      // so the whole run can avoid repeating an encounter.
      nodes.push(node);
    }
  }
  nodes.push({ id: nodeId(rows - 1, bossCol), row: rows - 1, col: bossCol, kind: "boss", next: [], encounterId: bossId, dx: 0, dy: 0 });
  return { rows, cols, nodes };
}

export function getNode(map: AreaMap, id: string): MapNode {
  const node = map.nodes.find((n) => n.id === id);
  if (!node) throw new Error(`Unknown map node: ${id}`);
  return node;
}

/** Nodes the player may move to next: the bottom row before the first pick, else the current node's links. */
export function reachableNodes(map: AreaMap, position: string | null): MapNode[] {
  if (position === null) return map.nodes.filter((n) => n.row === 0);
  return getNode(map, position).next.map((id) => getNode(map, id));
}

export const NODE_INFO: Record<NodeKind, { name: string; description: string }> = {
  combat: { name: "Fight", description: "A regular fight. Win it for gold and a card." },
  elite: { name: "Miniboss", description: "A tougher fight. Pays more gold, and sometimes a trinket." },
  shop: { name: "Shop", description: "Spend gold on cards and trinkets." },
  rest: { name: "Rest site", description: "Recover 6 lives, or remove a card from your deck for good." },
  chest: { name: "Chest", description: "Free loot: gold, and sometimes a trinket." },
  boss: { name: "Boss", description: "The area boss. Beating it earns a trinket and opens the next area." },
};
