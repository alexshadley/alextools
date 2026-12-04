// Pixel-art shapes for every pet and monster. Each shape is a 16x16 grid of
// palette keys; `.` is transparent. Shapes are parameterised by colour and a
// few flags so the whole roster can share a handful of silhouettes, the same
// way the old SVG sprites did.
//
// Palette keys used across shapes:
//   o outline   b body   d dark shade   l light highlight   e eye   w white
//   f flame     y yellow g gold         i ice               r rock  m red
//   k wood/soil v vine   s skin         p cloth             c cloak
// Conditional keys resolve through the palette, so a flag just changes what a
// letter means: `a` = brow (outline when angry, else body), `t` = fang (white
// when fanged, else body), `q`/`u` = open mouth / tongue when spitting.

export const SIZE = 16;
export type Grid = string[];
export type Palette = Record<string, string>;
export interface Sprite {
  grid: Grid;
  palette: Palette;
}

export const OUTLINE = "#1c1917";
const WHITE = "#fafaf9";

/** Mix a hex colour toward white by `amt` (0..1). */
export function lighten(hex: string, amt = 0.35): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = (shift: number) => {
    const c = (n >> shift) & 0xff;
    return Math.round(c + (255 - c) * amt);
  };
  return `#${[ch(16), ch(8), ch(0)].map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

function base(palette: Palette): Palette {
  return {
    o: OUTLINE,
    w: WHITE,
    e: OUTLINE,
    f: "#f97316",
    y: "#fde047",
    g: "#fbbf24",
    i: "#cffafe",
    r: "#a8a29e",
    m: "#f43f5e",
    k: "#78350f",
    ...palette,
  };
}

function blank(): string[][] {
  return Array.from({ length: SIZE }, () => Array(SIZE).fill("."));
}

function toGrid(g: string[][]): Grid {
  return g.map((r) => r.join(""));
}

/** Write `rows` onto `g` at (x, y), skipping transparent cells. */
function stamp(g: string[][], rows: Grid, x: number, y: number) {
  rows.forEach((row, dy) => {
    for (let dx = 0; dx < row.length; dx++) {
      const c = row[dx];
      const px = x + dx;
      const py = y + dy;
      if (c === "." || px < 0 || py < 0 || px >= SIZE || py >= SIZE) continue;
      g[py][px] = c;
    }
  });
}

/** Layer `rows` under `g`: only fills cells that are still transparent. */
function under(g: string[][], rows: Grid, x: number, y: number) {
  rows.forEach((row, dy) => {
    for (let dx = 0; dx < row.length; dx++) {
      const c = row[dx];
      const px = x + dx;
      const py = y + dy;
      if (c === "." || px < 0 || py < 0 || px >= SIZE || py >= SIZE) continue;
      if (g[py][px] === ".") g[py][px] = c;
    }
  });
}

// ------------------------------------------------------------- flourishes

const FLAME: Grid = [
  ".f.",
  ".f.",
  "fff",
  "fyf",
  "fyf",
];

const FLAME_BIG: Grid = [
  "..f..",
  ".ff..",
  ".fff.",
  "ffyff",
  "fyyyf",
  ".fyf.",
];

const CROWN: Grid = [
  "g.g.g",
  "ggmgg",
  "ggggg",
];

const BOLT: Grid = [
  ".yy",
  "yy.",
  "yyy",
  ".y.",
  "y..",
];

const ICICLES: Grid = [
  "i.i",
  "i.i",
  "i..",
];

const PEBBLES: Grid = [
  ".oo.",
  "orro",
  "oooo",
];

const BUBBLE: Grid = [
  ".i.",
  "i.i",
  ".i.",
];

const LEAF: Grid = [
  ".d.",
  "ddd",
  "ddd",
  ".d.",
  ".o.",
];

export type DecorKind = "bolt" | "ice" | "rock";

function decorate(g: string[][], kind?: DecorKind) {
  if (!kind) return;
  if (kind === "bolt") {
    stamp(g, BOLT, 0, 0);
    stamp(g, BOLT, 13, 1);
  } else if (kind === "ice") {
    stamp(g, ICICLES, 0, 0);
    stamp(g, ICICLES, 13, 0);
  } else {
    stamp(g, PEBBLES, 0, 13);
    stamp(g, PEBBLES, 12, 13);
  }
}

// ------------------------------------------------------------------ shapes

interface Common {
  color: string;
  dark: string;
  big?: boolean;
  decor?: DecorKind;
}

function pal(color: string, dark: string, extra: Palette = {}): Palette {
  return base({ b: color, d: dark, l: lighten(color), ...extra });
}

const CRITTER: Grid = [
  "................",
  "..oo.......oo...",
  ".oddo.....oddo..",
  ".odbbo...obbdo..",
  ".obbbbooobbbbo..",
  ".olbbbbbbbbbbo..",
  ".olbabbbbbabbo..",
  ".obbebbbbbebbo..",
  ".obbbbbobbbbbo..",
  "..obbtdbdtbbo...",
  "..oobbbbbbboo...",
  ".obbbbbbbbbbbo..",
  ".obbbbbbbbbbbbo.",
  ".obbbbbbbbbbbbo.",
  ".oddoobbbboodo..",
  "..oo..oooo..oo..",
];

const CRITTER_BIG: Grid = [
  "................",
  ".oo.........oo..",
  ".odo.......odo..",
  ".oddo.....oddo..",
  ".odbbooooobbdo..",
  ".obbbbbbbbbbbo..",
  ".olbbbbbbbbbbo..",
  ".obbabbbbbabbo..",
  ".obbebbbbbebbo..",
  ".obbbbbdbbbbbbo.",
  "..obbtbddbtbbbo.",
  "..obbbbbbbbbbbo.",
  ".obbbbbbbbbbbbbo",
  ".obbbbbbbbbbbbo.",
  ".oddoodddoodddo.",
  ".ooo..ooo..ooo..",
];

const TAIL: Grid = [
  ".oo",
  "odo",
  "do.",
  "o..",
];

export function critter({ color, dark, big, decor, flames, fangs }: Common & { flames?: boolean; fangs?: boolean }): Sprite {
  const g = blank();
  if (flames) under(g, FLAME_BIG, big ? 5 : 6, 0);
  stamp(g, big ? CRITTER_BIG : CRITTER, 0, 0);
  if (!big) stamp(g, TAIL, 13, 8);
  decorate(g, decor);
  return { grid: toGrid(g), palette: pal(color, dark, { a: big ? OUTLINE : color, t: fangs ? WHITE : color }) };
}

const BLOB: Grid = [
  "................",
  "................",
  "................",
  "......oooo......",
  "....oobbbboo....",
  "...obbllbbbbo...",
  "..obblbbbbbbbo..",
  "..obbbbbbbbbbo..",
  ".obbbebbbbebbbo.",
  ".obbbebbbbebbbo.",
  ".obbbbbbbbbbbbo.",
  ".obbbbboobbbbbo.",
  ".odbbbbbbbbbbdo.",
  ".oddbbbbbbbbddo.",
  "..oddddddddddo..",
  "...oooooooooo...",
];

export function blob({ color, dark, decor, bubbles, flame, crown }: Common & { bubbles?: boolean; flame?: boolean; crown?: boolean }): Sprite {
  const g = blank();
  if (flame) under(g, FLAME_BIG, 6, 0);
  stamp(g, BLOB, 0, 0);
  if (bubbles) {
    stamp(g, BUBBLE, 1, 1);
    stamp(g, BUBBLE, 12, 0);
    stamp(g, ["i"], 11, 4);
  }
  if (crown) stamp(g, CROWN, 6, 0);
  decorate(g, decor);
  return { grid: toGrid(g), palette: pal(color, dark) };
}

const BAT: Grid = [
  "................",
  "................",
  "................",
  ".....o....o.....",
  "o...odo..odo...o",
  "oo..obboobbo..oo",
  "odo.obbbbbbo.odo",
  "oddoobebbebooddo",
  "odddobbbbbbodddo",
  ".oddobbtbtbbddo.",
  "..odobbbbbbodo..",
  "...o.obbbbo.o...",
  "......oooo......",
  "................",
  "................",
  "................",
];

const BAT_BIG: Grid = [
  "................",
  "o..............o",
  "oo...o....o...oo",
  "odo.odo..odo.odo",
  "oddoobboobbooddo",
  "odddobbbbbbodddo",
  "oddoobabbabooddo",
  "odddobebbebodddo",
  "oddoobbbbbbooddo",
  "odd.obtbbtbo.ddo",
  ".o..obbbbbbo..o.",
  ".....obbbbo.....",
  "......oooo......",
  "................",
  "................",
  "................",
];

export function bat({ color, dark, big, decor }: Common): Sprite {
  const g = blank();
  if (big) under(g, FLAME, 7, 0);
  stamp(g, big ? BAT_BIG : BAT, 0, 0);
  decorate(g, decor);
  return { grid: toGrid(g), palette: pal(color, dark, { a: big ? OUTLINE : color, t: big ? WHITE : color }) };
}

const SPROUT: Grid = [
  "................",
  "................",
  "................",
  "................",
  "................",
  "......oooo......",
  "....oobbbboo....",
  "...obblbbbbbo...",
  "..obbbbbbbbbbo..",
  "..obbebbbbebbo..",
  "..obbbbbbbbbbo..",
  "..obbbquqbbbbo..",
  "...obbbbbbbbo...",
  "..okkkkkkkkkko..",
  "..okkkkkkkkkko..",
  "...oooooooooo...",
];

const LEAF_X: Record<number, number[]> = { 1: [6], 2: [3, 9], 3: [2, 6, 10] };

export function sproutling({ color, dark, leaves, thorns, spit }: Common & { leaves: number; thorns?: boolean; spit?: boolean }): Sprite {
  const g = blank();
  stamp(g, SPROUT, 0, 0);
  for (const x of LEAF_X[Math.min(3, Math.max(1, leaves))]) stamp(g, LEAF, x, 1);
  if (thorns) {
    stamp(g, [".o", "od", ".o"], 0, 8);
    stamp(g, ["o.", "do", "o."], 14, 8);
  }
  return {
    grid: toGrid(g),
    palette: pal(color, dark, { q: spit ? OUTLINE : color, u: spit ? OUTLINE : "#f43f5e" }),
  };
}

const TREE: Grid = [
  "................",
  ".....ooooo......",
  "...oobbbbboo....",
  "..obblbbbbbbo...",
  ".obblbbbbbbbbo..",
  ".obbbbabbabbbo..",
  ".obbbebbbbebbo..",
  ".obbbbbbbbbbbo..",
  "..obbbbbooobbo..",
  "..obbbbbbbbbo...",
  "...ooookkoooo...",
  "......okko......",
  ".....ookkoo.....",
  "....ookkkkoo....",
  "...okkkkkkkko...",
  "...oooooooooo...",
];

const TREE_BIG: Grid = [
  "....ooooooo.....",
  "..oobbbbbbboo...",
  ".obblbbbbbbbbo..",
  "oblbbbbbbbbbbbo.",
  "obbbbbbbbbbbbbbo",
  "obbbbabbbbabbbbo",
  "obbbbebbbbebbbbo",
  "obbbbbbbbbbbbbbo",
  ".obbbbboooobbbo.",
  "..obbbbbbbbbbo..",
  "...ooookkoooo...",
  "......okko......",
  ".....ookkoo.....",
  "....ookkkkoo....",
  "...okkkkkkkko...",
  "...oooooooooo...",
];

export function treeish({ color, dark, big, angry }: Common & { angry?: boolean }): Sprite {
  const g = blank();
  stamp(g, big ? TREE_BIG : TREE, 0, 0);
  return { grid: toGrid(g), palette: pal(color, dark, { k: dark, e: "#fef3c7", a: angry ? OUTLINE : color }) };
}

const CRAB: Grid = [
  "................",
  "................",
  ".oo.........oo..",
  "oddo..e..e..oddo",
  "odddo.o..o.odddo",
  ".ooo.obbbbo.ooo.",
  "...oobbbbbboo...",
  "..obbblbbbbbbo..",
  ".obbbbbbbbbbbbo.",
  ".obbbbbbbbbbbbo.",
  ".obbbbbbbbbbbbo.",
  "..obddbbbbddbo..",
  "...oddddddddo...",
  "..o.o.o..o.o.o..",
  ".o..o.o..o.o..o.",
  "................",
];

export function crab({ color, dark, decor, crown }: Common & { crown?: boolean }): Sprite {
  const g = blank();
  stamp(g, CRAB, 0, 0);
  if (crown) stamp(g, CROWN, 6, 0);
  decorate(g, decor);
  return { grid: toGrid(g), palette: pal(color, dark) };
}

const SERPENT: Grid = [
  "................",
  "..........oooo..",
  ".........obabbo.",
  "........obbebbbo",
  "......mmobbebbbo",
  ".....m.oobbbbbo.",
  "........obbbbo..",
  ".......obbdbbo..",
  "......obbdbbo...",
  "..oooobbdbbbo...",
  ".obbbbbbdbbo....",
  ".obbddbbbbo.....",
  "..oobbbddbo.....",
  "....oobbbbo.....",
  "......oooo......",
  "................",
];

const SERPENT_BIG: Grid = [
  ".........ooooo..",
  "........obbbbbo.",
  ".......obbaebbbo",
  ".....mmobbbebbbo",
  "....m.oobbbbbbbo",
  ".......otbbbbbo.",
  ".......obbbbbo..",
  "......obbbdbbo..",
  ".....obbbdbbo...",
  ".oooobbbdbbbo...",
  "obbbbbbbdbbbo...",
  "obbddbbbbbbo....",
  ".oobbbbddbbo....",
  "...oobbbbbbo....",
  ".....oooooo.....",
  "................",
];

const SECOND_HEAD: Grid = [
  ".oooo.",
  "obbbbo",
  "obbebo",
  ".oooo.",
];

export function serpent({ color, dark, big, decor, heads = 1 }: Common & { heads?: number }): Sprite {
  const g = blank();
  stamp(g, big ? SERPENT_BIG : SERPENT, 0, 0);
  if (heads > 1) stamp(g, SECOND_HEAD, 0, big ? 6 : 6);
  decorate(g, decor);
  return { grid: toGrid(g), palette: pal(color, dark, { a: big ? OUTLINE : color, t: big ? WHITE : color }) };
}

const GOLEM: Grid = [
  "................",
  "....oooooooo....",
  "...obbbbbbbbo...",
  "...oblabbabbo...",
  "...obEbbbbEbo...",
  "...obbbbbbbbo...",
  "...obbGGGGbbo...",
  "..oooooooooooo..",
  ".oddoddddddoddo.",
  ".oddodGGGGdoddo.",
  ".oddoddddddoddo.",
  ".oooodGGGGdoooo.",
  "....odddddddo...",
  "....oddoodddo...",
  "....oddo.oddo...",
  "....oooo.oooo...",
];

export function golem({ color, dark, big, decor, glow = "#f97316", eyes = "#fde047" }: Common & { glow?: string; eyes?: string }): Sprite {
  const g = blank();
  if (big && glow === "#f97316") under(g, FLAME_BIG, 6, 0);
  stamp(g, GOLEM, 0, 0);
  decorate(g, decor);
  return { grid: toGrid(g), palette: pal(color, dark, { G: glow, E: eyes, a: big ? OUTLINE : color }) };
}

const FROG: Grid = [
  "................",
  "................",
  "................",
  "................",
  "...oo......oo...",
  "..obeo....obeo..",
  "..obbboooobbbo..",
  ".obbbbbbbbbbbbo.",
  ".obbbbbbbbbbbbo.",
  ".obbboooooobbbo.",
  ".obbbBBBBBBbbbo.",
  ".obbbBBBBBBbbbo.",
  ".obbbbBBBBbbbbo.",
  "oobbbbbbbbbbbboo",
  "oddooobbbboooddo",
  "ooo..oooooo..ooo",
];

export function frog({ color = "#22d3ee", dark = "#0e7490", belly = "#a5f3fc", big, decor }: Partial<Common> & { belly?: string } = {}): Sprite {
  const g = blank();
  stamp(g, FROG, 0, 0);
  if (big) stamp(g, ["d.d.d.d.d.d"], 3, 8);
  decorate(g, decor);
  return { grid: toGrid(g), palette: pal(color, dark, { B: belly }) };
}

const GHOST: Grid = [
  "................",
  "................",
  ".....oooooo.....",
  "....obbbbbbo....",
  "...obblbbbbbo...",
  "...obbbbbbbbo...",
  "...obebbbbebo...",
  "...obebbbbebo...",
  "...obbbbbbbbo...",
  "...obbboobbbo...",
  "...obbboobbbo...",
  "...obbbbbbbbo...",
  "...obbbbbbbbo...",
  "...obbbbbbbbo...",
  "...obobobbobo...",
  "...oo.o.oo.oo...",
];

export function ghost({ color = "#a5b4fc", dark = "#1e1b4b", wisp = "#38bdf8", decor }: Partial<Common> & { wisp?: string } = {}): Sprite {
  const g = blank();
  stamp(g, GHOST, 0, 0);
  stamp(g, ["W.", ".W", ".W", "W."], 1, 3);
  stamp(g, [".W", "W.", "W.", ".W"], 13, 3);
  decorate(g, decor);
  return { grid: toGrid(g), palette: pal(color, dark, { e: dark, o: OUTLINE, W: wisp }) };
}

// ------------------------------------------------------- one-off monsters

const IMP: Grid = [
  "................",
  "................",
  "................",
  "...oo.....oo....",
  "...odo...odo....",
  "....oooooooo....",
  "...obbbbbbbbo...",
  "..obbebbbbebbo..",
  "..obbbbbbbbbbo..",
  "...obbwbbwbbo...",
  "....obbbbbbo....",
  "...oodbbbbdoo...",
  "..odbbbbbbbbdo.o",
  "..obbbbbbbbbbood",
  "...oddooooddod..",
  "....oo....oo....",
];

export function imp(): Sprite {
  const g = blank();
  under(g, FLAME_BIG, 6, 0);
  stamp(g, IMP, 0, 0);
  return { grid: toGrid(g), palette: pal("#ef4444", "#7f1d1d", { e: "#fde047" }) };
}

const SLUG: Grid = [
  "................",
  "................",
  "................",
  "................",
  "..........o..o..",
  "..........e..e..",
  "..........o..o..",
  "........ooobbo..",
  ".....ooobbbbbo..",
  "...oobbbbbbbbo..",
  "..obbbyybbbyybo.",
  ".obbbbbbbybbbbo.",
  ".obyybbbbbbyybo.",
  ".obbbbbbbbbbbbo.",
  ".odddddddddddo..",
  "..oooooooooooo..",
];

export function slug(): Sprite {
  return { grid: SLUG, palette: pal("#ea580c", "#9a3412") };
}

const MUSHROOM: Grid = [
  "................",
  "................",
  "......oooo......",
  "....oobbbboo....",
  "...obbwbbbbbo...",
  "..obbbbbbbwbbo..",
  ".obwbbbbbbbbwbo.",
  ".obbbbbbwbbbbbo.",
  ".oooooooooooooo.",
  "....okkkkkko....",
  "....okkkkkko....",
  "....okekkeko....",
  "....okkkkkko....",
  "....okkokkko....",
  "....okkkkkko....",
  "....oooooooo....",
];

export function mushroom(): Sprite {
  return { grid: MUSHROOM, palette: pal("#a3e635", "#4d7c0f", { k: "#fef3c7", w: "#fef3c7" }) };
}

const VINE: Grid = [
  "................",
  "..........oooo..",
  ".........ommmmo.",
  ".........ommmmo.",
  "..........oooo..",
  "...........ov...",
  "..........ovvo..",
  "..oo.....ovvo...",
  ".oddo...ovvo....",
  ".odddo.ovvo.....",
  "..ooo.ovvo......",
  ".....ovvo..odd..",
  "....ovvo..oddo..",
  "...ovvo....ooo..",
  "...ovv..........",
  "...oooo.........",
];

const VINE_BIG: Grid = [
  "........ooooo...",
  ".......ommmmmo..",
  "......ommaemmmo.",
  "......ommmmmmmo.",
  ".......owmwmwo..",
  "........oooo....",
  "..........ov....",
  "..oo.....ovvo...",
  ".oddo...ovvo....",
  ".odddo.ovvo.....",
  "..ooo.ovvo......",
  ".....ovvo..odd..",
  "....ovvo..oddo..",
  "...ovvo....ooo..",
  "...ovv..........",
  "...oooo.........",
];

export function vine({ big }: { big?: boolean }): Sprite {
  const grid = big ? VINE_BIG : VINE;
  return { grid, palette: pal("#22c55e", "#22c55e", { v: "#15803d", m: big ? "#ec4899" : "#f43f5e", a: OUTLINE, e: OUTLINE }) };
}

const MANDRAKE: Grid = [
  "................",
  "................",
  "................",
  "................",
  "................",
  "....oooooooo....",
  "...obbbbbbbbo...",
  "...obbabbabbo...",
  "...obbebbebbo...",
  "...obbbbbbbbo...",
  "..oobbboobbboo..",
  ".odbobboobbobdo.",
  "..oobbbbbbbboo..",
  "....obbbbbbo....",
  "....obboobbo....",
  "....oo..oo......",
];

export function mandrake(): Sprite {
  const g = blank();
  stamp(g, MANDRAKE, 0, 0);
  stamp(g, LEAF, 3, 1);
  stamp(g, LEAF, 6, 0);
  stamp(g, LEAF, 9, 1);
  return { grid: toGrid(g), palette: pal("#d6a56b", "#22c55e", { a: OUTLINE }) };
}

const KRAKEN: Grid = [
  "................",
  "......oooo......",
  "....oobbbboo....",
  "...obblbbbbbo...",
  "..obbbbbbbbbbo..",
  "..obbbbbbbbbbo..",
  "..obyyybbbyyyo..",
  "..obyeybbbyeyo..",
  "..obbbbbbbbbbo..",
  "...obbbooobbbo..",
  "....obbbbbbbo...",
  "..o.odbdbdbdo.o.",
  ".od.ododododo.do",
  ".odoodo.o.odoodo",
  "..oo.oo...oo.oo.",
  "................",
];

export function kraken(): Sprite {
  return { grid: KRAKEN, palette: pal("#7c3aed", "#4c1d95", { y: "#fde047" }) };
}

const TRAINER: Grid = [
  "................",
  ".....oooooo.....",
  "....ommmmmmo....",
  "...ommmmmmmmo...",
  "...owwwwwwwwo...",
  "....ossssso.....",
  "....osesseo.....",
  "....osssssoo....",
  ".....oooooo.oo..",
  "...oowwwwwwoomo.",
  "..osowwmmwwosmo.",
  "..osowwmmwwo.oo.",
  "...oowwwwwwoo...",
  "....oppppppo....",
  "....oppooppo....",
  "....oooo.oooo...",
];

export function trainer(): Sprite {
  return { grid: TRAINER, palette: pal("#fcd9b6", "#1d4ed8", { s: "#fcd9b6", p: "#1d4ed8", m: "#dc2626", w: "#f4f4f5" }) };
}

const UNKNOWN: Grid = [
  "................",
  "................",
  ".....oooooo.....",
  "....obbbbbbo....",
  "...obbwwwwbbo...",
  "...obwbbbbwbo...",
  "...obbbbbbwbo...",
  "...obbbbbwwbo...",
  "...obbbbwwbbo...",
  "...obbbbwbbbo...",
  "...obbbbbbbbo...",
  "...obbbbwbbbo...",
  "....obbbbbbo....",
  ".....oooooo.....",
  "................",
  "................",
];

export function unknown(): Sprite {
  return { grid: UNKNOWN, palette: pal("#52525b", "#3f3f46") };
}
