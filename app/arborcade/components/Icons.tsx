
import type { ReactNode } from "react";
import type { IntentTarget, StatusId } from "../game";
import { MECHANICS, STATUS_INFO, TARGET_INFO } from "./glossary";
import { KeywordBox, Tooltip } from "./Tooltip";

const ICON_PATHS = {
  heart:
    "M12 20.5l-1.3-1.2C5.9 15 3 12.4 3 9.1 3 6.5 5 4.5 7.6 4.5c1.5 0 2.9.7 3.8 1.8l.6.7.6-.7c.9-1.1 2.3-1.8 3.8-1.8C19 4.5 21 6.5 21 9.1c0 3.3-2.9 5.9-7.7 10.2L12 20.5z",
  sword: "M3 21l3-3m0 0l10-10 4-4-1 5-10 10m-3-1l-3 3m3-3l3 3",
  shield: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z",
  up: "M12 19V5m0 0l-6 6m6-6l6 6",
  down: "M12 5v14m0 0l6-6m-6 6l-6-6",
  question: "M9 9a3 3 0 115 2.2c-1 .8-2 1.3-2 2.8m0 4h.01",
  plus: "M12 5v14M5 12h14",
};

export type IconName = keyof typeof ICON_PATHS;

/** Small inline line icon; the heart is drawn filled. */
export function Icon({
  name,
  className,
}: {
  name: IconName;
  className?: string;
}) {
  const filled = name === "heart";
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden
      className={`inline-block h-4 w-4 shrink-0 ${className ?? ""}`}
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth={filled ? 1.5 : 2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={ICON_PATHS[name]} />
    </svg>
  );
}

/** Green heart: the game-wide symbol for HP. */
export function HpIcon({ className }: { className?: string }) {
  return <Icon name="heart" className={`text-emerald-600 ${className ?? ""}`} />;
}

/** Rose heart: the trainer's lives. */
export function LivesIcon({ className }: { className?: string }) {
  return <Icon name="heart" className={`text-rose-600 ${className ?? ""}`} />;
}

/** `♥ 7/10` — the trainer's lives with the lives tooltip. */
export function LivesStat({ lives, maxLives, className }: { lives: number; maxLives: number; className?: string }) {
  return (
    <Tooltip side="bottom" content={<KeywordBox keyword={MECHANICS.lives} value={`${lives}/${maxLives}`} />}>
      <span
        aria-label={`${lives} of ${maxLives} lives`}
        className={`inline-flex cursor-help items-center gap-1 font-mono font-semibold text-rose-700 ${className ?? ""}`}
      >
        <LivesIcon />
        {lives}/{maxLives}
      </span>
    </Tooltip>
  );
}

/** Red sword: the game-wide symbol for a plain attack on the front. */
export function AtkIcon({ className }: { className?: string }) {
  return <AttackIcon pattern="front" className={className} />;
}

/** `♥ 12` — a pet's health as a compact stat with the HP tooltip. */
export function HpStat({
  value,
  className,
}: {
  value: number | string;
  className?: string;
}) {
  return (
    <Tooltip side="top" content={<KeywordBox keyword={MECHANICS.hp} value={value} />}>
      <span
        aria-label={`HP ${value}`}
        className={`inline-flex cursor-help items-center gap-0.5 font-mono font-bold text-emerald-600 ${className ?? ""}`}
      >
        <HpIcon className="h-[1em] w-[1em]" />
        {value}
      </span>
    </Tooltip>
  );
}

/** `⚔ 3` — a pet's attack with the attack tooltip; `base` shows the unmodified value. */
export function AtkStat({
  value,
  base,
  pattern = "front",
  className,
}: {
  value: number;
  base?: number;
  /** Where the attack lands; changes the glyph. */
  pattern?: AttackPattern;
  className?: string;
}) {
  const modified = base !== undefined && base !== value;
  const keyword =
    pattern === "front"
      ? MECHANICS.attack
      : { name: `${ATTACK_INFO[pattern].name} ${MECHANICS.attack.name}`, description: `${ATTACK_INFO[pattern].description} ${MECHANICS.attack.description}` };
  return (
    <Tooltip
      side="top"
      content={
        <KeywordBox
          keyword={keyword}
          value={modified ? `${value} (base ${base})` : value}
        />
      }
    >
      <span
        aria-label={`Attack ${value}`}
        className={`inline-flex cursor-help items-center gap-0.5 font-mono font-bold text-red-600 ${className ?? ""}`}
      >
        <AttackIcon pattern={pattern} className="h-[1em] w-[1em]" />
        {value}
        {modified && <span className="font-normal text-zinc-500"> ({base})</span>}
      </span>
    </Tooltip>
  );
}

// ------------------------------------------------------------ attack shapes

export type AttackPattern = "front" | "back" | "all";

export const ATTACK_INFO: Record<AttackPattern, { name: string; description: string }> = {
  front: { name: "Attack", description: "Hits the nearest unit in the opposing line. A pet with Guard is always hit first; with no pets on your field it hits nothing, but you lose a life when the monsters' turn starts." },
  back: { name: "Lob", description: "An attack that arcs over the line and hits the unit furthest back. A pet with Guard is always hit first." },
  all: { name: "Sweep", description: "An attack that hits every unit in the opposing line. Guard does not stop it." },
};

/** Map a monster's intent target onto the attack glyph that encodes it. */
export function attackPatternOf(target: IntentTarget): AttackPattern {
  return target === "back" || target === "all" ? target : "front";
}

const ATTACK_GLYPH: Record<AttackPattern, ReactNode> = {
  // sword: hits the front
  front: <path d="M3 21l3-3m0 0l10-10 4-4-1 5-10 10m-3-1l-3 3m3-3l3 3" />,
  // lobbed arc over a hollow front unit onto the back one
  back: (
    <>
      <path d="M6 15C7 4 17 3 18.5 14" />
      <path d="M18.5 14l-3-2.4M18.5 14l2.8-2.6" />
      <circle cx="5.5" cy="20" r="1.8" />
      <circle cx="18.5" cy="20" r="1.8" fill="currentColor" />
    </>
  ),
  // burst: hits everything
  all: <path d="M12.0 1.5L13.9 7.4L19.4 4.6L16.6 10.1L22.5 12.0L16.6 13.9L19.4 19.4L13.9 16.6L12.0 22.5L10.1 16.6L4.6 19.4L7.4 13.9L1.5 12.0L7.4 10.1L4.6 4.6L10.1 7.4Z" strokeWidth="1.6" />,
};

/** Attack glyph that also says where it lands. Red like every attack symbol. */
export function AttackIcon({
  pattern = "front",
  className,
}: {
  pattern?: AttackPattern;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-label={ATTACK_INFO[pattern].name}
      className={`inline-block h-4 w-4 shrink-0 text-red-600 ${className ?? ""}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {ATTACK_GLYPH[pattern]}
    </svg>
  );
}

// ------------------------------------------------------------ status shapes

/** Badge colours per status: text on a tinted pill. */
export const STATUS_STYLE: Record<StatusId, { text: string; pill: string }> = {
  strength: { text: "text-amber-600", pill: "bg-amber-100 text-amber-800" },
  vulnerable: { text: "text-purple-600", pill: "bg-purple-100 text-purple-800" },
  weak: { text: "text-indigo-600", pill: "bg-indigo-100 text-indigo-800" },
  poison: { text: "text-lime-700", pill: "bg-lime-100 text-lime-900" },
  burn: { text: "text-orange-600", pill: "bg-orange-100 text-orange-800" },
  frozen: { text: "text-cyan-600", pill: "bg-cyan-100 text-cyan-800" },
};

const STATUS_GLYPH: Record<StatusId, ReactNode> = {
  // dumbbell
  strength: (
    <>
      <path d="M4 9.5v5M7.5 7v10M16.5 7v10M20 9.5v5" />
      <path d="M7.5 12h9" />
    </>
  ),
  // cracked shield
  vulnerable: (
    <>
      <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z" />
      <path d="M12 3.5l-1.6 5 2.8 2.3-2 4.4 1.6 5.6" strokeWidth="1.6" />
    </>
  ),
  // sword drooping down
  weak: (
    <>
      <path d="M5 5l8 8M4.5 10.5l3-3M9 15l-3 3" />
      <path d="M17 7v10m0 0l-3-3m3 3l3-3" />
    </>
  ),
  // droplet with a bubble
  poison: (
    <>
      <path d="M12 3c-3.2 4-6 7.3-6 10.6a6 6 0 0012 0C18 10.3 15.2 7 12 3z" />
      <circle cx="10" cy="14" r="1.4" fill="currentColor" stroke="none" />
    </>
  ),
  // flame
  burn: (
    <path d="M12 2.5c.4 3.6 4.5 5.4 4.5 10a4.5 4.5 0 01-9 0c0-1.7.7-3 1.6-4.2.2 1.4.9 2.3 1.9 2.7-.3-2.8.2-5.7 1-8.5z" />
  ),
  // snowflake
  frozen: (
    <>
      <path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9" />
      <path d="M12 3l-2 2.5M12 3l2 2.5M12 21l-2-2.5M12 21l2-2.5" strokeWidth="1.6" />
    </>
  ),
};

/** Glyph for a status effect, coloured per status. */
export function StatusIcon({ status, className }: { status: StatusId; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-label={STATUS_INFO[status].name}
      className={`inline-block h-4 w-4 shrink-0 ${STATUS_STYLE[status].text} ${className ?? ""}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {STATUS_GLYPH[status]}
    </svg>
  );
}

// ------------------------------------------------------------ target shapes

/** Markers that say who a non-attack component lands on. */
export type TargetMarker = Exclude<IntentTarget, "front" | "none">;

const TARGET_GLYPH: Record<TargetMarker, ReactNode> = {
  // arrow curling back onto its own dot
  self: (
    <>
      <path d="M8 18V9a4.5 4.5 0 019 0v5" />
      <path d="M17 14l-3-3M17 14l3-3" />
      <circle cx="8" cy="19.5" r="1.8" fill="currentColor" stroke="none" />
    </>
  ),
  // two figures side by side
  allies: (
    <>
      <circle cx="8" cy="7.5" r="2.8" />
      <circle cx="16.5" cy="8.5" r="2.3" />
      <path d="M2.5 20c0-3.3 2.4-5.5 5.5-5.5s5.5 2.2 5.5 5.5" />
      <path d="M13.5 19.5c.5-2.5 1.8-4 3.5-4 2.5 0 4.5 2 4.5 4.5" />
    </>
  ),
  // same shapes as the attack glyphs: they already say where things land
  back: ATTACK_GLYPH.back,
  all: ATTACK_GLYPH.all,
};

/** Grey marker for where a buff, debuff or shove lands. */
export function TargetIcon({ target, className }: { target: TargetMarker; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-label={TARGET_INFO[target].name}
      className={`inline-block h-4 w-4 shrink-0 text-zinc-500 ${className ?? ""}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {TARGET_GLYPH[target]}
    </svg>
  );
}

/** Summon marker: a plus in a circle. */
export function SummonIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-label="Summon"
      className={`inline-block h-4 w-4 shrink-0 text-emerald-600 ${className ?? ""}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 8v8M8 12h8" />
    </svg>
  );
}

/** Shove marker: an arrow pushing a unit back. */
export function ShoveIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-label="Shove"
      className={`inline-block h-4 w-4 shrink-0 text-purple-600 ${className ?? ""}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 12h11m0 0l-4-4m4 4l-4 4" />
      <circle cx="19" cy="12" r="2.5" fill="currentColor" stroke="none" />
    </svg>
  );
}
