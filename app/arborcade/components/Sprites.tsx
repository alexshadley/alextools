// Pixel-art sprites for the trainer, every pet and every monster. Each is a
// 16x16 grid drawn in `pixel/art.ts`; the roster in `pixel/roster.ts` maps ids
// to coloured shapes. Rendered as crisp SVG rects so they scale to any size.

import type { SVGProps } from "react";
import { SIZE, trainer, unknown, type Sprite } from "./pixel/art";
import { MONSTER_SPRITES, PET_SPRITES } from "./pixel/roster";

export { MONSTER_SPRITES, PET_SPRITES };

/** Horizontal runs of same-coloured pixels, so each sprite is a few dozen rects. */
function runs(sprite: Sprite) {
  const out: { x: number; y: number; w: number; fill: string }[] = [];
  sprite.grid.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      const c = row[x];
      let w = 1;
      while (x + w < row.length && row[x + w] === c) w++;
      if (c !== ".") out.push({ x, y, w, fill: sprite.palette[c] ?? "#ff00ff" });
      x += w;
    }
  });
  return out;
}

export function PixelSprite({ sprite, ...rest }: { sprite: Sprite } & SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox={`0 0 ${SIZE} ${SIZE}`} width="100%" height="100%" shapeRendering="crispEdges" {...rest}>
      {runs(sprite).map((r, i) => (
        <rect key={i} x={r.x} y={r.y} width={r.w} height={1} fill={r.fill} />
      ))}
    </svg>
  );
}

const TRAINER = trainer();
const UNKNOWN = unknown();

export function TrainerSprite() {
  return <PixelSprite sprite={TRAINER} />;
}

export function PetSprite({ defId }: { defId: string }) {
  return <PixelSprite sprite={PET_SPRITES[defId] ?? UNKNOWN} />;
}

export function MonsterSprite({ defId }: { defId: string }) {
  return <PixelSprite sprite={MONSTER_SPRITES[defId] ?? UNKNOWN} />;
}
