
import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  computeIntent,
  getCardDef,
  getEvoProgress,
  getMonsterDef,
  petAttackStat,
  playBlocker,
  previewRound,
  TRAINER_ID,
  type CombatState,
  type GameState,
  type IncomingDamage,
  type Intent,
  type IntentPart,
  type PreviewHit,
  type Monster,
  type ElementType,
  type PetInstance,
  type PlayerAction,
} from "../game";
import { CardFace, CardView, ElementIcon, TYPE_STYLES } from "./CardView";
import { StatusBadges } from "./StatusBadges";
import { MonsterSprite, PetSprite } from "./Sprites";
import { KeywordBox, KeywordList, Tooltip } from "./Tooltip";
import { MECHANICS, MOVE_INFO, STATUS_INFO, TARGET_INFO, TARGET_LABEL, type Keyword } from "./glossary";
import {
  AtkIcon,
  AtkStat,
  attackPatternOf,
  AttackIcon,
  HpIcon,
  LivesStat,
  Icon,
  ShoveIcon,
  StatusIcon,
  SummonIcon,
  TargetIcon,
  type TargetMarker,
} from "./Icons";
import type { Floater, Fx } from "./useAnimatedGame";

// ------------------------------------------------------------- primitives

/**
 * Pets that fainted this combat. They are out of the fight — the pile never
 * shuffles back into the draw pile — so it is shown as a graveyard beside the
 * line rather than folded into the discard.
 */
function FaintedPile({ cards }: { cards: { uid: string; defId: string }[] }) {
  if (cards.length === 0) return null;
  return (
    <div className="flex w-16 shrink-0 flex-col items-center gap-1 self-start pt-2">
      <Tooltip
        side="right"
        content={
          <KeywordList
            keywords={[
              MECHANICS.faintedPile,
              ...cards.map((card) => {
                const def = getCardDef(card.defId);
                return { name: def.name, description: def.description };
              }),
            ]}
          />
        }
      >
        <div className="flex cursor-help flex-col items-center gap-1 rounded-lg border border-dashed border-zinc-300 bg-zinc-100 px-1.5 py-1">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
            Fainted
          </span>
          <div className="flex flex-col items-center gap-0.5">
            {cards.map((card) => (
              <div key={card.uid} className="h-8 w-8 opacity-40 grayscale">
                <PetSprite defId={card.defId} />
              </div>
            ))}
          </div>
        </div>
      </Tooltip>
    </div>
  );
}


type PileKey = "drawPile" | "discardPile" | "exhaustPile" | "faintedPile";

const PILES: { key: PileKey; label: string; keyword: Keyword }[] = [
  { key: "drawPile", label: "Deck", keyword: MECHANICS.draw },
  { key: "discardPile", label: "Discard", keyword: MECHANICS.discard },
  { key: "exhaustPile", label: "Exhausted", keyword: MECHANICS.exhaustPile },
  { key: "faintedPile", label: "Fainted", keyword: MECHANICS.faintedPile },
];

/** Full-pane list of one combat pile, grouped by card. Draw-pile order is hidden. */
function PileOverlay({
  pile,
  cards,
  onClose,
}: {
  pile: (typeof PILES)[number];
  cards: { uid: string; defId: string }[];
  onClose: () => void;
}) {
  const groups = new Map<string, number>();
  for (const card of cards) groups.set(card.defId, (groups.get(card.defId) ?? 0) + 1);
  const entries = [...groups.entries()].sort((a, b) => {
    const da = getCardDef(a[0]);
    const db = getCardDef(b[0]);
    const kindOrder = { pet: 0, attack: 1, skill: 2, power: 3 } as const;
    return kindOrder[da.kind] - kindOrder[db.kind] || da.cost - db.cost || da.name.localeCompare(db.name);
  });
  return (
    <div className="absolute inset-0 z-40 flex flex-col bg-zinc-50/95" onClick={onClose}>
      <div className="flex shrink-0 items-center gap-3 border-b border-zinc-200 bg-white px-4 py-2 text-sm">
        <span className="font-semibold">
          {pile.keyword.name} · {cards.length} {cards.length === 1 ? "card" : "cards"}
        </span>
        <span className="text-zinc-500">{pile.keyword.description}</span>
        <button
          type="button"
          className="ml-auto rounded border border-zinc-300 px-3 py-1 hover:bg-zinc-100"
          onClick={onClose}
        >
          Close
        </button>
      </div>
      <div className="flex flex-wrap content-start gap-3 overflow-y-auto p-4" onClick={(e) => e.stopPropagation()}>
        {entries.map(([id, n]) => (
          <div key={id} className="relative">
            <CardView defId={id} tooltipSide="bottom" />
            {n > 1 && (
              <span className="absolute -right-1 -top-1 rounded-full bg-zinc-800 px-1.5 font-mono text-xs font-bold text-zinc-50">
                ×{n}
              </span>
            )}
          </div>
        ))}
        {cards.length === 0 && <span className="text-sm text-zinc-500">Nothing here.</span>}
      </div>
    </div>
  );
}

/** Forecast of the damage a unit takes before the next turn, shown beside its HP. */
function IncomingBadge({
  incoming,
  nameOf,
  selfId,
}: {
  incoming: IncomingDamage;
  nameOf: (id: string) => string;
  selfId: string;
}) {
  const { hp, blocked, lethal, sources } = incoming;
  const from = sources.map((id) => (id === selfId ? "Poison/Burn" : nameOf(id)));
  const detail =
    `Will lose ${hp} HP at the end of the round` +
    (blocked ? ` (${blocked} more absorbed by Block)` : "") +
    (from.length ? ` from ${from.join(", ")}` : "") +
    (lethal ? ". That's enough to take it down." : ".");
  return (
    <Tooltip
      side="bottom"
      content={<KeywordBox keyword={{ name: "Incoming damage", description: detail }} />}
    >
      <span
        className={`flex h-6 min-w-6 cursor-help items-center justify-center rounded-full px-1.5 font-mono text-xs font-bold shadow-sm ${
          hp === 0
            ? "bg-sky-100 text-sky-700 ring-1 ring-sky-300"
            : lethal
              ? "bg-red-600 text-white shadow-red-200"
              : "bg-red-100 text-red-700 ring-1 ring-red-300"
        }`}
      >
        −{hp}
      </span>
    </Tooltip>
  );
}

function HpBar({
  hp,
  maxHp,
  block,
  incoming,
  nameOf,
  selfId,
}: {
  hp: number;
  maxHp: number;
  block: number;
  incoming?: IncomingDamage;
  nameOf?: (id: string) => string;
  selfId?: string;
}) {
  const pct = Math.max(0, Math.min(100, (100 * hp) / maxHp));
  return (
    <div className="flex items-center gap-1.5">
      <div className="flex flex-1 items-center gap-1">
        <HpIcon />
        <div className="relative h-4 w-full overflow-hidden rounded bg-zinc-200">
          <div
            className="h-full bg-emerald-500 transition-[width] duration-300 ease-out"
            style={{ width: `${pct}%` }}
          />
          <span className="absolute inset-0 flex items-center justify-center font-mono text-[11px] font-semibold text-zinc-900">
            {hp}/{maxHp}
          </span>
        </div>
      </div>
      {block > 0 && (
        <Tooltip
          side="bottom"
          content={<KeywordBox keyword={MECHANICS.block} value={block} />}
        >
          <span className="flex h-6 min-w-6 cursor-help items-center justify-center rounded-full bg-sky-500 px-1 font-mono text-xs font-bold text-white shadow shadow-sky-200">
            {block}
          </span>
        </Tooltip>
      )}
      {incoming && nameOf && selfId && (
        <IncomingBadge incoming={incoming} nameOf={nameOf} selfId={selfId} />
      )}
    </div>
  );
}

const FLOATER_STYLE: Record<Floater["kind"], string> = {
  damage: "text-red-600 text-2xl",
  blocked: "text-sky-600 text-lg",
  block: "text-sky-600 text-xl",
  heal: "text-emerald-600 text-xl",
  buff: "text-amber-600 text-base",
  debuff: "text-purple-600 text-base",
  energy: "text-amber-600 text-base",
  super: "text-amber-600 text-base font-black uppercase tracking-wide",
  resist: "text-zinc-500 text-sm italic",
};

function Floaters({ items }: { items: Floater[] }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 top-[45%] z-20">
      {items.map((f, i) => (
        <div
          key={f.id}
          className={`fx-float absolute left-1/2 whitespace-nowrap font-bold drop-shadow-[0_1px_1px_rgba(255,255,255,0.95)] ${FLOATER_STYLE[f.kind]}`}
          style={{ top: -i * 22 }}
        >
          {f.text}
        </div>
      ))}
    </div>
  );
}

/** Sprite wrapper that replays a CSS animation whenever its nonce changes. */
function Animated({
  anim,
  dead,
  children,
  className,
}: {
  anim?: { kind: string; nonce: number };
  dead?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      key={anim?.nonce ?? 0}
      className={`${className ?? ""} ${anim ? `fx-${anim.kind}` : ""} ${dead ? "opacity-25 grayscale" : ""}`}
    >
      {children}
    </div>
  );
}

// ---------------------------------------------------------------- monsters

/** A target marker is needed when a part lands somewhere its own glyph doesn't say. */
function markerOf(p: IntentPart): TargetMarker | null {
  switch (p.kind) {
    case "status":
      return p.target === "front" || p.target === "none" ? null : p.target;
    case "block":
    case "heal":
      return p.target === "self" || p.target === "front" || p.target === "none" ? null : p.target;
    default:
      return null;
  }
}

/**
 * A move as a row of symbols, in execution order: attack glyph + damage,
 * shield + block, heart + heal, status glyph + stacks, shove, summon. Grey
 * markers in front of a group say where it lands when that isn't the front.
 *
 * Damage is the move's own number, never scaled by the type matchup, so it
 * reads the same whoever is standing in front. The target arrow and the
 * incoming-damage badge carry the real number and the ×2 / ×½ it comes from.
 */
export function MoveParts({ parts, className }: { parts: IntentPart[]; className?: string }) {
  if (parts.length === 0) {
    return (
      <span className={`inline-flex items-center gap-1 ${className ?? ""}`}>
        <Icon name="question" className="text-zinc-500" />
      </span>
    );
  }
  const nodes: ReactNode[] = [];
  let marker: TargetMarker | null = null;
  parts.forEach((p, i) => {
    const m = markerOf(p);
    if (m !== marker) {
      marker = m;
      if (m) nodes.push(<TargetIcon key={`t${i}`} target={m} />);
    }
    switch (p.kind) {
      case "damage":
        nodes.push(
          <span key={i} className="inline-flex items-center gap-0.5">
            <AttackIcon pattern={attackPatternOf(p.target)} />
            <span>
              {p.base}
              {p.hits > 1 && <span className="text-zinc-500"> ×{p.hits}</span>}
            </span>
          </span>,
        );
        break;
      case "block":
        nodes.push(
          <span key={i} className="inline-flex items-center gap-0.5">
            <Icon name="shield" className="text-sky-600" />
            {p.amount}
          </span>,
        );
        break;
      case "heal":
        nodes.push(
          <span key={i} className="inline-flex items-center gap-0.5">
            <HpIcon />
            {p.amount}
          </span>,
        );
        break;
      case "status":
        nodes.push(
          <span key={i} className="inline-flex items-center gap-0.5">
            <StatusIcon status={p.status} />
            {p.amount}
          </span>,
        );
        break;
      case "shove":
        nodes.push(<ShoveIcon key={i} />);
        break;
      case "summon":
        nodes.push(<SummonIcon key={i} />);
        break;
    }
  });
  return <span className={`inline-flex items-center gap-1.5 ${className ?? ""}`}>{nodes}</span>;
}

/** Prose for one move, from the player's point of view. */
function describeParts(parts: IntentPart[]): string {
  if (parts.length === 0) return "It does nothing this round.";
  const bits = parts.map((p) => {
    switch (p.kind) {
      case "damage": {
        const eff =
          p.effectiveness === 2
            ? ` — ${p.amount} against the type it faces now (super effective, ×2)`
            : p.effectiveness === 0.5
              ? ` — ${p.amount} against the type it faces now (resisted, ×½)`
              : "";
        const times = p.hits > 1 ? ` ${p.hits} times` : "";
        return `hits ${TARGET_LABEL[p.target]} for ${p.base} damage${times}${eff}`;
      }
      case "block":
        return p.target === "self" ? `gains ${p.amount} Block` : `gives ${TARGET_LABEL[p.target]} ${p.amount} Block`;
      case "heal":
        return p.target === "self" ? `heals itself for ${p.amount}` : `heals ${TARGET_LABEL[p.target]} for ${p.amount}`;
      case "status": {
        const name = STATUS_INFO[p.status].name;
        if (p.target === "self") return `gains ${p.amount} ${name}`;
        if (p.target === "allies") return `gives every monster ${p.amount} ${name}`;
        return `applies ${p.amount} ${name} to ${TARGET_LABEL[p.target]}`;
      }
      case "shove":
        return "shoves your front pet to the back";
      case "summon":
        return `summons a ${getMonsterDef(p.monster).name}`;
    }
  });
  const text = bits.join(", then ");
  return text.charAt(0).toUpperCase() + text.slice(1) + ".";
}

/** Glossary entries for every symbol a move shows, in order of appearance. */
function keywordsOf(parts: IntentPart[]): Keyword[] {
  const out: Keyword[] = [];
  const add = (k: Keyword) => {
    if (!out.includes(k)) out.push(k);
  };
  let marker: TargetMarker | null = null;
  for (const p of parts) {
    const m = markerOf(p);
    if (m && m !== marker) add(TARGET_INFO[m]);
    marker = m;
    if (p.kind === "status") add(STATUS_INFO[p.status]);
    if (p.kind === "block") add(MECHANICS.block);
    if (p.kind === "shove") add(MOVE_INFO.shove);
    if (p.kind === "summon") add(MOVE_INFO.summon);
  }
  return out;
}

/**
 * Everything a monster can do, as symbol rows. The move it has chosen for
 * this round is marked; the rest are what it might do on later rounds.
 */
function MovesetBox({ monster, combat }: { monster: Monster; combat: CombatState }) {
  const def = getMonsterDef(monster.defId);
  return (
    <div className="rounded-md border border-amber-200 bg-white px-3 py-2 shadow-lg shadow-zinc-300/70">
      <div className="mb-1 text-sm font-semibold text-amber-700">Moves</div>
      <ul className="flex flex-col gap-1">
        {def.moves.map((mv) => {
          const current = mv.id === monster.move.id;
          const intent: Intent = computeIntent(combat, monster, mv);
          return (
            <li
              key={mv.id}
              className={`flex items-center gap-3 rounded px-1.5 py-0.5 text-sm font-semibold text-zinc-800 ${
                current ? "bg-amber-100 ring-1 ring-amber-300" : ""
              }`}
            >
              <MoveParts parts={intent.parts} />
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * The parts of a monster's chosen move. Recomputed from the move itself when
 * the stored intent predates the parts list (e.g. state kept alive across a
 * hot reload), so the UI never trips on a stale shape.
 */
function partsOf(monster: Monster, combat: CombatState): IntentPart[] {
  return monster.intent?.parts ?? computeIntent(combat, monster).parts;
}

/** Tooltip for the intent badge: what the chosen move does, its symbols, and the full moveset. */
function IntentTooltip({ monster, combat }: { monster: Monster; combat: CombatState }) {
  const parts = partsOf(monster, combat);
  return (
    <div className="flex flex-col gap-1.5">
      <KeywordBox keyword={{ name: "Next move", description: describeParts(parts) }} />
      {keywordsOf(parts).map((k) => (
        <KeywordBox key={k.name} keyword={k} />
      ))}
      <MovesetBox monster={monster} combat={combat} />
    </div>
  );
}

/** Round-forecast props shared by every unit on the field. */
interface ForecastProps {
  incoming?: IncomingDamage;
  nameOf: (id: string) => string;
  /** This unit is hit by whatever the player is hovering. */
  highlighted: boolean;
  onHover: (id: string | null) => void;
}

/** Soft light behind a unit's sprite while the player's hover would hit it. */
function Glow({ on, className }: { on: boolean; className?: string }) {
  return (
    <span
      aria-hidden
      className={`pointer-events-none absolute rounded-full bg-[radial-gradient(circle,rgba(248,113,113,0.75)_0%,rgba(248,113,113,0.35)_45%,rgba(248,113,113,0)_72%)] transition-opacity duration-200 ${
        on ? "opacity-100" : "opacity-0"
      } ${className ?? "-inset-4"}`}
    />
  );
}

function MonsterView({
  monster,
  combat,
  targetable,
  onClick,
  fx,
  registerAnchor,
  incoming,
  nameOf,
  highlighted,
  onHover,
}: {
  monster: Monster;
  combat: CombatState;
  targetable: boolean;
  onClick?: () => void;
  fx: Fx;
  registerAnchor: (key: string, el: HTMLElement | null) => void;
} & ForecastProps) {
  const dead = monster.hp <= 0;
  return (
    <button
      type="button"
      onClick={targetable ? onClick : undefined}
      onMouseEnter={() => onHover(monster.id)}
      onMouseLeave={() => onHover(null)}
      ref={(el) => registerAnchor(monster.id, el)}
      className={`relative flex w-44 flex-col items-center gap-1 rounded-lg p-2 text-left transition
        ${targetable ? "fx-targetable cursor-pointer hover:bg-amber-50" : "cursor-default"}`}
    >
      <Floaters items={fx.floaters.filter((f) => f.who === monster.id)} />
      <div className="h-6">
        {!dead && (
          <Tooltip side="top" content={<IntentTooltip monster={monster} combat={combat} />}>
            <span className="cursor-help px-2 py-0.5 text-sm font-semibold text-zinc-800">
              <MoveParts parts={partsOf(monster, combat)} />
            </span>
          </Tooltip>
        )}
      </div>
      <Tooltip side="top" disabled={dead} content={<MovesetBox monster={monster} combat={combat} />}>
        <div className="relative h-28 w-28">
          <Glow on={highlighted} />
          <Animated anim={fx.anims[monster.id]} dead={dead} className="relative h-28 w-28">
            <MonsterSprite defId={monster.defId} />
          </Animated>
        </div>
      </Tooltip>
      <div className="w-full">
        <div className="mb-1 flex items-center justify-center gap-2 text-sm font-semibold">
          <ElementIcon type={monster.type} />
          <span>{monster.name}</span>
        </div>
        <HpBar
          hp={monster.hp}
          maxHp={monster.maxHp}
          block={monster.block}
          incoming={incoming}
          nameOf={nameOf}
          selfId={monster.id}
        />
        <div className="mt-1 flex justify-center">
          <StatusBadges statuses={monster.statuses} />
        </div>
      </div>
    </button>
  );
}

// -------------------------------------------------------------------- pets

function PetView({
  pet,
  state,
  targetable,
  onClick,
  fx,
  registerAnchor,
  incoming,
  nameOf,
  highlighted,
  onHover,
}: {
  pet: PetInstance;
  state: GameState;
  targetable: boolean;
  onClick?: () => void;
  fx: Fx;
  registerAnchor: (key: string, el: HTMLElement | null) => void;
} & ForecastProps) {
  const def = getCardDef(pet.defId);
  const ability = def.pet?.ability;
  const evo = getEvoProgress(state, pet.cardUid);
  const atk = petAttackStat(state.combat!, pet);
  const dead = pet.hp <= 0;
  return (
    <button
      type="button"
      onClick={targetable ? onClick : undefined}
      onMouseEnter={() => onHover(pet.id)}
      onMouseLeave={() => onHover(null)}
      ref={(el) => registerAnchor(pet.id, el)}
      className={`relative flex w-40 flex-col items-center gap-1 rounded-lg p-2 text-left transition
        ${targetable ? "fx-targetable cursor-pointer hover:bg-amber-50" : "cursor-default"}`}
    >
      <Floaters items={fx.floaters.filter((f) => f.who === pet.id)} />
      {/* Mirror of the monsters' intent row: what this pet will do at the end
          of the round — its attack glyph says where the hit lands. */}
      <div className="flex h-6 items-center gap-1.5 text-[10px] uppercase tracking-wide text-zinc-500">
        {!dead && (
          <AtkStat
            value={atk}
            base={pet.attack}
            pattern={ability?.passive?.attackPattern}
            className="text-sm normal-case"
          />
        )}
        {!dead && ability?.passive?.guard && (
          <Tooltip
            side="top"
            content={<KeywordBox keyword={MECHANICS.guard} />}
          >
            <span className="cursor-help rounded bg-amber-200 px-1.5 py-0.5 text-amber-900">
              guard
            </span>
          </Tooltip>
        )}
      </div>
      <Tooltip side="top" content={<CardView defId={pet.defId} tooltips={false} />}>
        {/* Same box as a monster's sprite so every HP bar on the field sits at one height. */}
        <div className="relative flex h-28 w-28 items-center justify-center">
          <Glow on={highlighted} />
          <Animated anim={fx.anims[pet.id]} dead={dead} className="relative h-24 w-24">
            <PetSprite defId={pet.defId} />
          </Animated>
        </div>
      </Tooltip>
      <div className="w-full">
        <div className="mb-1 flex items-center justify-center gap-2 text-sm font-semibold">
          <ElementIcon type={pet.type} />
          <span>{pet.name}</span>
        </div>
        <HpBar
          hp={pet.hp}
          maxHp={pet.maxHp}
          block={pet.block}
          incoming={incoming}
          nameOf={nameOf}
          selfId={pet.id}
        />
        {evo && (
          <Tooltip
            side="bottom"
            content={
              <KeywordBox
                keyword={{
                  name: `Evolves into ${getCardDef(evo.evolvesTo).name}`,
                  description: `${evo.progress}/${evo.needed} ${EVO_LABEL[evo.kind]}.`,
                }}
              />
            }
            className="block"
          >
            <div className="mt-1 h-1.5 w-full cursor-help overflow-hidden rounded bg-zinc-200">
              <div
                className="h-full bg-violet-500 transition-[width] duration-300"
                style={{
                  width: `${Math.min(100, (100 * evo.progress) / evo.needed)}%`,
                }}
              />
            </div>
          </Tooltip>
        )}
        <div className="mt-1 flex justify-center">
          <StatusBadges statuses={pet.statuses} />
        </div>
      </div>
    </button>
  );
}

const EVO_LABEL: Record<string, string> = {
  damageDealt: "damage dealt",
  roundsSurvived: "rounds survived",
  kills: "monsters defeated",
  typeCardsPlayed: "same-type cards played",
};

function SlotButton({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="fx-targetable mt-11 flex h-24 w-14 shrink-0 flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-amber-500 bg-amber-50 text-amber-700 hover:bg-amber-100"
    >
      <Icon name="plus" />
      <span className="text-[10px] uppercase">{label}</span>
    </button>
  );
}

/** The trainer's lives, shown beside the encounter name; also the anchor for your card animations. */
function TrainerLives({
  lives,
  maxLives,
  livesLost,
  fx,
  registerAnchor,
}: {
  lives: number;
  maxLives: number;
  /** Lives the forecast says you lose if you end the turn now. */
  livesLost: number;
  fx: Fx;
  registerAnchor: (key: string, el: HTMLElement | null) => void;
}) {
  return (
    <div
      ref={(el) => registerAnchor(TRAINER_ID, el)}
      className="relative flex items-center gap-2 rounded-lg px-1.5 py-0.5"
    >
      <Floaters items={fx.floaters.filter((f) => f.who === TRAINER_ID)} />
      <Animated anim={fx.anims[TRAINER_ID]} dead={lives <= 0}>
        <LivesStat lives={lives} maxLives={maxLives} />
      </Animated>
      {livesLost > 0 && (
        <Tooltip
          side="bottom"
          content={
            <span className="rounded bg-zinc-800 px-2 py-1 text-xs text-white">
              You lose {livesLost} {livesLost === 1 ? "life" : "lives"} if you end the turn now
            </span>
          }
        >
          <span className="cursor-help rounded-full bg-rose-600 px-1.5 font-mono text-xs font-bold text-white">
            −{livesLost}
          </span>
        </Tooltip>
      )}
    </div>
  );
}

// ----------------------------------------------------------------- arrows

interface Arc {
  hit: PreviewHit;
  from: { x: number; y: number };
  to: { x: number; y: number };
  ctrl: { x: number; y: number };
  mid: { x: number; y: number };
}

/** Quadratic arc between the tops of two units, bulging upward. */
function makeArc(hit: PreviewHit, a: DOMRect, b: DOMRect, origin: DOMRect): Arc {
  const from = { x: a.left + a.width / 2 - origin.left, y: a.top + a.height * 0.3 - origin.top };
  const to = { x: b.left + b.width / 2 - origin.left, y: b.top + b.height * 0.3 - origin.top };
  const dx = Math.abs(to.x - from.x);
  const lift = Math.min(140, 40 + dx * 0.25);
  // Keep the arc's peak inside the view so the label never leaves the screen.
  const ctrl = { x: (from.x + to.x) / 2, y: Math.max(16, Math.min(from.y, to.y) - lift) };
  const mid = {
    x: 0.25 * from.x + 0.5 * ctrl.x + 0.25 * to.x,
    y: 0.25 * from.y + 0.5 * ctrl.y + 0.25 * to.y,
  };
  return { hit, from, to, ctrl, mid };
}

/** Arcing arrows from the hovered unit to everything it will hit, labelled with damage and type. */
function TargetArrows({
  arcs,
  typeOf,
}: {
  arcs: Arc[];
  typeOf: (id: string) => ElementType | null;
}) {
  if (arcs.length === 0) return null;
  return (
    <div className="pointer-events-none absolute inset-0 z-20">
      <svg className="absolute inset-0 h-full w-full overflow-visible">
        <defs>
          <marker
            id="arrow-head"
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M0 0L10 5L0 10z" fill="#dc2626" />
          </marker>
        </defs>
        {arcs.map((a) => (
          <path
            key={`${a.hit.source}-${a.hit.target}`}
            d={`M${a.from.x} ${a.from.y} Q${a.ctrl.x} ${a.ctrl.y} ${a.to.x} ${a.to.y}`}
            fill="none"
            stroke="#dc2626"
            strokeWidth="3"
            strokeLinecap="round"
            strokeDasharray="7 5"
            markerEnd="url(#arrow-head)"
            className="fx-arc"
          />
        ))}
      </svg>
      {arcs.map((a) => {
        const type = typeOf(a.hit.source);
        const eff = a.hit.effectiveness;
        return (
          <div
            key={`${a.hit.source}-${a.hit.target}-label`}
            className="absolute flex -translate-x-1/2 -translate-y-1/2 items-center gap-1 rounded-full border border-red-300 bg-white px-2 py-0.5 font-mono text-sm font-bold text-red-700 shadow-md"
            style={{ left: a.mid.x, top: a.mid.y }}
          >
            {type && <ElementIcon type={type} />}
            <AtkIcon className="h-[1em] w-[1em]" />
            {a.hit.amount}
            {a.hit.times > 1 && (
              <span className="text-xs font-normal text-zinc-500">×{a.hit.times}</span>
            )}
            {eff === 2 && <span className="text-xs text-amber-600">×2</span>}
            {eff === 0.5 && <span className="text-xs text-zinc-500">×½</span>}
            {a.hit.blocked > 0 && (
              <span className="text-xs font-normal text-sky-600">
                ({a.hit.blocked} blocked)
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ------------------------------------------------------------------- main

export function CombatView({
  state,
  dispatch,
  fx,
  registerAnchor,
  highlight,
}: {
  state: GameState;
  dispatch: (a: PlayerAction) => void;
  fx: Fx;
  registerAnchor: (key: string, el: HTMLElement | null) => void;
  /** Mark a card and/or unit, e.g. the action a replayed agent chose. */
  highlight?: { cardUid?: string; targetId?: string };
}) {
  const c = state.combat!;
  const [selectedUid, setSelected] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [openPile, setOpenPile] = useState<PileKey | null>(null);
  const over = state.phase !== "combat";

  // Forecast of the coming round. Hidden while the display is still catching
  // up on animations, since mid-round state would give a misleading answer.
  const preview = useMemo(
    () => (over || fx.busy ? null : previewRound(state)),
    [state, over, fx.busy],
  );
  // Keep our own copy of the unit elements so arrows can be measured.
  const anchors = useRef(new Map<string, HTMLElement>());
  const rootRef = useRef<HTMLDivElement | null>(null);
  const register = useCallback(
    (key: string, el: HTMLElement | null) => {
      if (el) anchors.current.set(key, el);
      else anchors.current.delete(key);
      registerAnchor(key, el);
    },
    [registerAnchor],
  );

  // Hover forecasts are only meaningful when the player is not aiming a card.
  const aiming = selectedUid !== null && c.hand.some((h) => h.uid === selectedUid);
  const activeHover = aiming ? null : hoverId;
  const hoverHits = useMemo(
    () => (activeHover && preview ? preview.hits.filter((h) => h.source === activeHover) : []),
    [activeHover, preview],
  );
  const isHit = (id: string) => hoverHits.some((h) => h.target === id);

  const [arcs, setArcs] = useState<Arc[]>([]);
  useLayoutEffect(() => {
    const origin = rootRef.current?.getBoundingClientRect();
    if (!origin || hoverHits.length === 0) {
      setArcs([]);
      return;
    }
    const next: Arc[] = [];
    for (const h of hoverHits) {
      const a = anchors.current.get(h.source)?.getBoundingClientRect();
      const b = anchors.current.get(h.target)?.getBoundingClientRect();
      if (a && b) next.push(makeArc(h, a, b, origin));
    }
    setArcs(next);
  }, [hoverHits]);

  const typeOf = (id: string): ElementType | null =>
    c.pets.find((p) => p.id === id)?.type ??
    c.monsters.find((m) => m.id === id)?.type ??
    null;
  const incomingOf = (id: string) => preview?.incoming[id];
  const nameOf = (id: string) =>
    id === TRAINER_ID
      ? "you"
      : (c.pets.find((p) => p.id === id)?.name ??
        c.monsters.find((m) => m.id === id)?.name ??
        id);
  // A selection only counts while that card is still in hand.
  const selected =
    selectedUid && c.hand.some((h) => h.uid === selectedUid)
      ? selectedUid
      : null;

  const monsters = c.monsters.filter((m) => m.hp > 0);
  const pets = c.pets.filter((p) => p.hp > 0);
  const selectedDef = selected
    ? getCardDef(c.hand.find((h) => h.uid === selected)!.defId)
    : null;
  const fieldFull = c.pets.length >= c.fieldSize;

  const playable = (defId: string) => !over && !playBlocker(c, getCardDef(defId));

  const onCardClick = (uid: string) => {
    if (over) return;
    const def = getCardDef(c.hand.find((h) => h.uid === uid)!.defId);
    if (!playable(def.id)) return;
    const toggle = () => setSelected(selected === uid ? null : uid);
    switch (def.target) {
      case "slot":
        if (c.pets.length === 0) {
          dispatch({ type: "playCard", cardUid: uid, slot: 0 });
          setSelected(null);
        } else toggle();
        break;
      case "monster":
        if (monsters.length === 1) {
          dispatch({
            type: "playCard",
            cardUid: uid,
            targetId: monsters[0].id,
          });
          setSelected(null);
        } else toggle();
        break;
      case "pet":
        if (pets.length === 1) {
          dispatch({ type: "playCard", cardUid: uid, targetId: pets[0].id });
          setSelected(null);
        } else toggle();
        break;
      case "none":
        dispatch({ type: "playCard", cardUid: uid });
        setSelected(null);
        break;
    }
  };

  const onTarget = (targetId: string) => {
    if (!selected) return;
    dispatch({ type: "playCard", cardUid: selected, targetId });
    setSelected(null);
  };

  const onSlot = (slot: number) => {
    if (!selected) return;
    dispatch({ type: "playCard", cardUid: selected, slot });
    setSelected(null);
  };

  const hint =
    selectedDef?.target === "slot"
      ? `Choose where ${selectedDef.name} joins the line`
      : selectedDef?.target === "pet"
        ? `Choose a pet for ${selectedDef.name}`
        : selectedDef
          ? `Choose a monster for ${selectedDef.name}`
          : null;

  const showSlots = selectedDef?.target === "slot" && !fieldFull && !over;
  const petsTargetable = selectedDef?.target === "pet" && !over;
  const monstersTargetable = selectedDef?.target === "monster" && !over;

  // Display the line back → front so the front pet stands next to the monsters.
  const lineItems: ReactNode[] = [];
  for (let slot = c.pets.length; slot >= 0; slot--) {
    if (showSlots) {
      const label =
        slot === 0 ? "front" : slot === c.pets.length ? "back" : `slot ${slot}`;
      lineItems.push(
        <SlotButton
          key={`slot-${slot}`}
          label={label}
          onClick={() => onSlot(slot)}
        />,
      );
    }
    if (slot > 0) {
      const pet = c.pets[slot - 1];
      lineItems.push(
        <PetView
          key={pet.id}
          pet={pet}
          state={state}
          targetable={(petsTargetable && pet.hp > 0) || highlight?.targetId === pet.id}
          onClick={() => onTarget(pet.id)}
          fx={fx}
          registerAnchor={register}
          incoming={incomingOf(pet.id)}
          nameOf={nameOf}
          highlighted={isHit(pet.id)}
          onHover={setHoverId}
        />,
      );
    }
  }

  const powers = Object.entries(c.powers);

  return (
    <div ref={rootRef} className="relative flex h-full min-h-0 flex-1 flex-col">
      <TargetArrows arcs={arcs} typeOf={typeOf} />
      <div className="flex shrink-0 items-center justify-between px-4 py-2 text-sm text-zinc-500">
        <span className="flex items-center gap-4">
          <TrainerLives
            lives={state.lives}
            maxLives={state.maxLives}
            livesLost={preview?.livesLost ?? 0}
            fx={fx}
            registerAnchor={register}
          />
          <span>
            {c.encounterName} ·{" "}
            <Tooltip
              side="bottom"
              content={<KeywordBox keyword={MECHANICS.round} />}
            >
              <span className="cursor-help underline decoration-dotted">
                Round {c.turn}
              </span>
            </Tooltip>
          </span>
          {powers.length > 0 && (
            <span className="flex items-center gap-1">
              {powers.map(([id, n]) => {
                const def = getCardDef(id);
                return (
                  <Tooltip
                    key={id}
                    side="bottom"
                    content={
                      <KeywordList
                        keywords={[
                          { name: def.name, description: def.description },
                          MECHANICS.power,
                        ]}
                      />
                    }
                  >
                    <span
                      className={`inline-flex cursor-help items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${TYPE_STYLES[def.type].card}`}
                    >
                      <ElementIcon type={def.type} className="h-3 w-3" />
                      {def.name}
                      {n > 1 && ` ×${n}`}
                    </span>
                  </Tooltip>
                );
              })}
            </span>
          )}
        </span>
        {hint && (
          <span className="font-medium text-amber-700">
            {hint}
            <button
              className="ml-2 text-xs text-zinc-500 underline"
              onClick={() => setSelected(null)}
            >
              cancel
            </button>
          </span>
        )}
      </div>

      {/* battlefield */}
      <div
        ref={(el) => registerAnchor("field", el)}
        className="relative flex min-h-0 flex-1 items-center gap-4 overflow-hidden px-6 py-4"
      >
        {/* `?? []`: playtest logs recorded before the fainted pile existed. */}
        <FaintedPile cards={c.faintedPile ?? []} />
        <div className="flex min-w-0 flex-1 basis-0 justify-end overflow-x-auto overflow-y-hidden">
          <div
            ref={(el) => registerAnchor("pets", el)}
            className={`flex min-h-64 items-start gap-2 rounded-xl px-3 py-2 ${showSlots ? "bg-amber-50 ring-2 ring-amber-400" : ""}`}
          >
            {lineItems}
          </div>
        </div>
        <div className="h-32 w-px shrink-0 bg-zinc-300" />
        {/* Mirrors the pet row's box so both sides' units start at the same height. */}
        <div className="flex min-w-0 flex-1 basis-0 overflow-x-auto overflow-y-hidden">
          <div className="flex min-h-64 items-start gap-3 px-3 py-2">
            {c.monsters.map((m) => (
              <MonsterView
                key={m.id}
                monster={m}
                combat={c}
                fx={fx}
                registerAnchor={register}
                targetable={(monstersTargetable && m.hp > 0) || highlight?.targetId === m.id}
                onClick={() => onTarget(m.id)}
                incoming={incomingOf(m.id)}
                nameOf={nameOf}
                highlighted={isHit(m.id)}
                onHover={setHoverId}
              />
            ))}
          </div>
        </div>
        {fx.banner && (
          <div
            key={fx.banner}
            className="fx-banner pointer-events-none absolute left-1/2 top-1/2 z-30 rounded-lg border border-amber-300 bg-white/95 px-8 py-3 text-2xl font-bold tracking-wide text-amber-700 shadow-xl"
          >
            {fx.banner}
          </div>
        )}
      </div>

      {/* hand */}
      <div className="relative shrink-0 border-t border-zinc-200 bg-white px-4 py-3">
        <Tooltip
          className="absolute left-4 top-3 z-10"
          side="top"
          content={
            <KeywordBox
              keyword={MECHANICS.energy}
              value={`${c.energy}/${c.maxEnergy}`}
            />
          }
        >
          <div className="flex h-14 w-14 cursor-help flex-col items-center justify-center rounded-full bg-amber-500 text-white shadow-lg shadow-amber-200">
            <span className="font-mono text-xl font-bold leading-none">
              {c.energy}
            </span>
            <span className="text-[10px] leading-none">/{c.maxEnergy}</span>
          </div>
        </Tooltip>
        <div className="flex min-h-64 flex-wrap items-end justify-center gap-3">
          {c.hand.map((card) => (
            <CardView
              key={card.uid}
              ref={(el) => registerAnchor(`card:${card.uid}`, el)}
              defId={card.defId}
              dealIn
              tooltipSide="top"
              selected={selected === card.uid || highlight?.cardUid === card.uid}
              disabled={!playable(card.defId)}
              onClick={() => onCardClick(card.uid)}
            />
          ))}
          {c.hand.length === 0 && (
            <span className="text-sm text-zinc-500">
              {fx.busy ? "" : "No cards in hand."}
            </span>
          )}
        </div>
        <div className="absolute bottom-4 right-4 flex flex-col items-stretch gap-2">
          <div className="grid grid-cols-2 gap-1">
            {PILES.map((pile) => (
              <button
                key={pile.key}
                type="button"
                className="flex items-center justify-between gap-2 rounded border border-zinc-300 bg-white px-2 py-1 text-xs text-zinc-700 hover:bg-zinc-100"
                onClick={() => setOpenPile(pile.key)}
              >
                <span>{pile.label}</span>
                <span className="font-mono font-semibold">{(c[pile.key] ?? []).length}</span>
              </button>
            ))}
          </div>
          <button
            className="rounded bg-amber-500 px-5 py-2.5 text-sm font-semibold text-white shadow transition hover:bg-amber-600 disabled:opacity-40"
            disabled={over || fx.busy}
            onClick={() => {
              setSelected(null);
              dispatch({ type: "endTurn" });
            }}
          >
            End Turn
          </button>
        </div>
      </div>
      {openPile && (
        <PileOverlay
          pile={PILES.find((p) => p.key === openPile)!}
          cards={c[openPile] ?? []}
          onClose={() => setOpenPile(null)}
        />
      )}

      {/* cards flying from hand to their target */}
      {fx.flying.map((f) => (
        <div
          key={f.id}
          className="fx-fly pointer-events-none fixed left-0 top-0 z-40"
          style={
            {
              "--from-x": `${f.from.x}px`,
              "--from-y": `${f.from.y}px`,
              "--to-x": `${f.to.x - f.from.w / 2}px`,
              "--to-y": `${f.to.y - f.from.h / 2}px`,
            } as React.CSSProperties
          }
        >
          <CardFace defId={f.defId} />
        </div>
      ))}
    </div>
  );
}
