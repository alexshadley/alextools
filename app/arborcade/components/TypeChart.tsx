
import { STARTER_TYPES, typeAdvantages, type StarterType } from "../game";
import { ElementIcon, TYPE_STYLES } from "./CardView";
import { TYPE_INFO } from "./glossary";

/** Arrow colour per attacking type (Tailwind 500/600/700 shades, matching TYPE_STYLES). */
const ARROW_COLOR: Record<StarterType, string> = {
  fire: "#ef4444",
  plant: "#10b981",
  water: "#0ea5e9",
  earth: "#b45309",
  electric: "#eab308",
  ice: "#0891b2",
};

const SIZE = 360;
const CENTER = SIZE / 2;
/** Distance of each type chip from the centre. */
const RADIUS = 118;
/** Half the chip size: arrows stop at the chip's edge. */
const CHIP = 26;
/** Labels sit outside the ring, this far beyond the chip centre, clear of the arrows. */
const LABEL_OFFSET = 46;

/**
 * Clockwise from the top, ordered so that as many matchups as possible are
 * hexagon sides rather than chords: 6 of the 11 edges, no diameters, and 3
 * arrow crossings, which a brute-force check of all 720 orders says is the
 * minimum for the current chart. Worth redoing if BEATS changes again.
 */
const RING: StarterType[] = ["fire", "plant", "earth", "electric", "water", "ice"];

function angleOf(type: StarterType): number {
  return -Math.PI / 2 + (RING.indexOf(type) * Math.PI) / 3;
}

function position(type: StarterType, radius = RADIUS): { x: number; y: number } {
  const a = angleOf(type);
  return { x: CENTER + radius * Math.cos(a), y: CENTER + radius * Math.sin(a) };
}

/**
 * The type chart as a hexagon: one chip per element at the corners, and an
 * arrow from every type to each type it beats (2x dealt, 0.5x taken). Pairs
 * with no arrow are neutral.
 */
export function TypeChart() {
  const edges = typeAdvantages();

  return (
    <div className="flex flex-col items-center">
      <div className="relative" style={{ width: SIZE, height: SIZE }}>
        <svg viewBox={`0 0 ${SIZE} ${SIZE}`} width={SIZE} height={SIZE} className="absolute inset-0" aria-hidden>
          <defs>
            {STARTER_TYPES.map((t) => (
              <marker key={t} id={`arrow-${t}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M0 0 L10 5 L0 10 Z" fill={ARROW_COLOR[t]} />
              </marker>
            ))}
          </defs>
          <polygon
            points={RING.map((t) => {
              const p = position(t);
              return `${p.x},${p.y}`;
            }).join(" ")}
            fill="none"
            stroke="#e4e4e7"
            strokeWidth="2"
            strokeDasharray="4 6"
          />
          {edges.map(([atk, def]) => {
            const a = position(atk);
            const b = position(def);
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const len = Math.hypot(dx, dy);
            const ux = dx / len;
            const uy = dy / len;
            // Trim both ends so the line starts and the arrowhead stops at the chip edges.
            const x1 = a.x + ux * (CHIP + 2);
            const y1 = a.y + uy * (CHIP + 2);
            const x2 = b.x - ux * (CHIP + 4);
            const y2 = b.y - uy * (CHIP + 4);
            return (
              <line
                key={`${atk}-${def}`}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={ARROW_COLOR[atk]}
                strokeWidth={2.5}
                strokeLinecap="round"
                markerEnd={`url(#arrow-${atk})`}
              />
            );
          })}
        </svg>
        {RING.map((t) => {
          const p = position(t);
          const label = position(t, RADIUS + LABEL_OFFSET);
          const style = TYPE_STYLES[t];
          return (
            <div key={t}>
              <div
                className={`absolute flex items-center justify-center rounded-full border-2 bg-white shadow-sm ${style.card}`}
                style={{ left: p.x - CHIP, top: p.y - CHIP, width: CHIP * 2, height: CHIP * 2 }}
              >
                <ElementIcon type={t} className="h-7 w-7" />
              </div>
              <span
                className={`absolute w-20 -translate-x-1/2 -translate-y-1/2 text-center text-xs font-semibold ${style.text}`}
                style={{ left: label.x, top: label.y }}
              >
                {TYPE_INFO[t].name}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
