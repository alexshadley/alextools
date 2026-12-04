
import { forwardRef, type ReactNode } from "react";
import { getCardDef, type CardDef, type ElementType, type Rarity } from "../game";
import {
  keywordsIn,
  KEYWORD_RE,
  MECHANICS,
  TYPE_INFO,
  type Keyword,
} from "./glossary";
import { KeywordList, Tooltip } from "./Tooltip";
import { PetSprite } from "./Sprites";
import { AtkStat, HpStat } from "./Icons";

export const TYPE_STYLES: Record<ElementType, { card: string; text: string }> =
  {
    fire: { card: "border-red-300 bg-red-50", text: "text-red-600" },
    plant: {
      card: "border-emerald-300 bg-emerald-50",
      text: "text-emerald-600",
    },
    water: { card: "border-sky-300 bg-sky-50", text: "text-sky-600" },
    earth: { card: "border-amber-400 bg-amber-50", text: "text-amber-800" },
    electric: { card: "border-yellow-300 bg-yellow-50", text: "text-yellow-600" },
    ice: { card: "border-cyan-300 bg-cyan-50", text: "text-cyan-700" },
  };

/** Rarity marker shown next to the card kind; starters and commons stay quiet. */
export const RARITY_STYLES: Partial<Record<Rarity, { label: string; text: string; ring: string }>> = {
  uncommon: { label: "uncommon", text: "text-teal-600", ring: "" },
  rare: { label: "rare", text: "text-amber-600", ring: "ring-1 ring-amber-400/70" },
  legendary: { label: "legendary", text: "text-fuchsia-600", ring: "ring-2 ring-fuchsia-400/80" },
};

const ELEMENT_PATHS: Record<ElementType, string> = {
  // flame
  fire: "M12 2c1 3 4 5 4 9a4 4 0 01-8 0c0-1.5.5-2.5 1-3.5.5 1.5 1.5 2 2.5 2 0-3-1-5 .5-7.5zM12 22c-4 0-7-3-7-7 0-2.5 1.5-4.5 3-6 0 2.5 1.5 4 4 4s4-1.5 4-4c1.5 1.5 3 3.5 3 6 0 4-3 7-7 7z",
  // leaf
  plant:
    "M20 4c-8 0-14 4-15 12 0 1 .3 2 1 3 2-5 6-8 11-10-4 3-7 6-9 11 1 .5 2 1 3 1 8 0 10-8 9-17zM6 20c2-5 5-9 9-12",
  // droplet
  water: "M12 3c3 4 6 7.5 6 11a6 6 0 11-12 0c0-3.5 3-7 6-11z",
  // mountain
  earth: "M2 20L9 7l3.5 6L15 9l7 11z",
  // lightning bolt
  electric: "M13 2L4 14h7l-1 8 9-12h-7z",
  // snowflake
  ice: "M12 2v20M3.3 7l17.4 10M3.3 17l17.4-10M12 2l-2.5 3M12 2l2.5 3M12 22l-2.5-3M12 22l2.5-3M3.3 7l3.8 1M3.3 7l.3-3.8M20.7 17l-3.8-1M20.7 17l-.3 3.8M3.3 17l.3 3.8M3.3 17l3.8-1M20.7 7l-.3-3.8M20.7 7l-3.8 1",
};

/** Glyphs drawn as outlines rather than filled shapes, with their stroke width. */
const OUTLINE_STROKE: Partial<Record<ElementType, number>> = { plant: 1.8, earth: 1.8, ice: 1.8 };

/** Element glyph, coloured by type, with the type tooltip. */
export function ElementIcon({
  type,
  className,
}: {
  type: ElementType;
  className?: string;
}) {
  return (
    <Tooltip side="top" content={<KeywordList keywords={[TYPE_INFO[type]]} />}>
      <svg
        viewBox="0 0 24 24"
        aria-label={type}
        className={`inline-block h-4 w-4 shrink-0 cursor-help ${TYPE_STYLES[type].text} ${className ?? ""}`}
        fill={OUTLINE_STROKE[type] ? "none" : "currentColor"}
        stroke="currentColor"
        strokeWidth={OUTLINE_STROKE[type] ?? 1}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={ELEMENT_PATHS[type]} />
      </svg>
    </Tooltip>
  );
}

const EVO_LABEL: Record<string, string> = {
  damageDealt: "dmg dealt",
  roundsSurvived: "rounds survived",
  kills: "defeats",
  typeCardsPlayed: "same-type cards",
};

/** Card text with mechanic keywords highlighted. */
export function CardText({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(KEYWORD_RE)) {
    const i = m.index!;
    if (i > last) parts.push(text.slice(last, i));
    parts.push(
      <span key={i} className="font-semibold text-amber-700">
        {m[0]}
      </span>,
    );
    last = i + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}

/** Everything a card's tooltip should explain. */
export function cardKeywords(def: CardDef): Keyword[] {
  const extra: Keyword[] = [TYPE_INFO[def.type]];
  const text = [def.description, def.pet?.ability?.description ?? ""].join(" ");
  if (def.pet?.ability?.passive?.guard) extra.push(MECHANICS.guard);
  if (def.pet?.ability?.passive?.retaliate) extra.push(MECHANICS.retaliate);
  if (def.kind === "power") extra.push(MECHANICS.power);
  if (def.exhaust) extra.push(MECHANICS.exhaust);
  return keywordsIn(text, extra);
}

export const CardView = forwardRef<
  HTMLButtonElement,
  {
    defId: string;
    onClick?: () => void;
    disabled?: boolean;
    selected?: boolean;
    small?: boolean;
    /** Show keyword tooltips on hover (default true). */
    tooltips?: boolean;
    /** Play the deal-in animation on mount. */
    dealIn?: boolean;
    /** Which side the keyword tooltips appear on. */
    tooltipSide?: "top" | "right" | "left" | "bottom";
  }
>(function CardView(
  {
    defId,
    onClick,
    disabled,
    selected,
    small,
    tooltips = true,
    dealIn,
    tooltipSide = "right",
  },
  ref,
) {
  const def = getCardDef(defId);
  const keywords = cardKeywords(def);
  const style = TYPE_STYLES[def.type];
  const rarity = RARITY_STYLES[def.rarity];
  const evo = def.pet?.evolution;

  const card = (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      disabled={disabled || !onClick}
      className={`relative flex ${small ? "h-40 w-28 p-2" : "h-64 w-48 p-3"} shrink-0 flex-col rounded-lg border-2 text-left transition duration-150
        ${style.card}
        ${!selected && rarity ? rarity.ring : ""}
        ${selected ? "-translate-y-3 ring-2 ring-amber-500" : ""}
        ${disabled ? "opacity-40" : onClick ? "cursor-pointer hover:-translate-y-2 hover:shadow-lg hover:shadow-zinc-400/50" : ""}
        ${dealIn ? "fx-deal" : ""}`}
    >
      <div className="flex items-start justify-between gap-1">
        <span
          className={`flex min-w-0 items-start gap-1 font-semibold leading-tight ${small ? "text-sm" : "text-base"}`}
        >
          <ElementIcon type={def.type} className="mt-0.5" />
          <span>{def.name}</span>
        </span>
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-amber-500 font-mono text-xs font-bold text-white">
          {def.cost}
        </span>
      </div>
      <div
        className={`mt-0.5 flex items-center justify-between gap-2 uppercase tracking-wide text-zinc-500 ${small ? "text-[10px]" : "text-xs"}`}
      >
        <span>
          {def.kind}
          {rarity && <span className={`ml-1 ${rarity.text}`}>· {rarity.label}</span>}
        </span>
        {def.pet && (
          <span
            className={`flex items-center gap-2 normal-case tracking-normal ${small ? "text-xs" : "text-base"}`}
          >
            <HpStat value={def.pet.hp} />
            <AtkStat
              value={def.pet.attack}
              pattern={def.pet.ability?.passive?.attackPattern}
            />
          </span>
        )}
      </div>
      {def.pet ? (
        <div
          className={`mt-1 flex flex-1 flex-col leading-snug text-zinc-700 ${small ? "text-xs" : "text-sm"}`}
        >
          <div className={`self-center ${small ? "h-12 w-12" : "h-20 w-20"}`}>
            <PetSprite defId={def.id} />
          </div>
          {def.pet.ability && (
            <div className="mt-1">
              <CardText text={def.pet.ability.description} />
            </div>
          )}
          {evo && (
            <div
              className={`mt-auto pt-1 text-violet-700 ${small ? "text-[10px]" : "text-xs"}`}
            >
              Evolves: {evo.condition.amount} {EVO_LABEL[evo.condition.kind]} →{" "}
              {getCardDef(evo.evolvesTo).name}
            </div>
          )}
        </div>
      ) : (
        <div
          className={`mt-2 flex-1 leading-snug text-zinc-700 ${small ? "text-xs" : "text-sm"}`}
        >
          <CardText text={def.description} />
        </div>
      )}
      {def.exhaust && (
        <div
          className={`italic text-zinc-500 ${small ? "text-[10px]" : "text-xs"}`}
        >
          Exhaust
        </div>
      )}
    </button>
  );

  if (!tooltips || keywords.length === 0) return card;
  return (
    <Tooltip side={tooltipSide} content={<KeywordList keywords={keywords} />}>
      {card}
    </Tooltip>
  );
});

/** Non-interactive card face used for the fly-out animation. */
export function CardFace({ defId }: { defId: string }) {
  return <CardView defId={defId} tooltips={false} />;
}
