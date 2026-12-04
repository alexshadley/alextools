
import { useState } from "react";
import {
  AREA_POOLS,
  BOSSES,
  CARDS,
  EVOLVED_IDS,
  getEncounterDef,
  MONSTERS,
  moveParts,
  type CardDef,
  type CardKind,
  type Combatant,
  type ElementType,
  type MonsterDef,
} from "../game";
import { CardView, ElementIcon } from "./CardView";
import { MoveParts } from "./CombatView";
import { HpIcon, Icon } from "./Icons";
import { MonsterSprite } from "./Sprites";
import { StatusBadges } from "./StatusBadges";

type Tab = "cards" | "monsters";
/** How the lists are sectioned: by element, or by what the thing does (card kind / monster tier). */
type GroupBy = "element" | "function";

const KIND_ORDER: CardKind[] = ["pet", "attack", "skill", "power"];
const KIND_LABEL: Record<CardKind, string> = {
  pet: "Pets",
  attack: "Attacks",
  skill: "Skills",
  power: "Powers",
};
const TYPE_ORDER: ElementType[] = ["fire", "plant", "water", "earth", "electric", "ice"];
const TYPE_LABEL: Record<ElementType, string> = {
  fire: "Fire",
  plant: "Plant",
  water: "Water",
  earth: "Earth",
  electric: "Electric",
  ice: "Ice",
};

/** Every card and monster in the game, for reference between fights. */
export function LibraryView({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<Tab>("cards");
  const [groupBy, setGroupBy] = useState<GroupBy>("element");
  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-zinc-200 bg-white px-4 py-2">
        <span className="font-bold">Library</span>
        {(["cards", "monsters"] as Tab[]).map((t) => (
          <button
            key={t}
            className={`rounded border px-3 py-1 text-sm capitalize hover:bg-zinc-100 ${
              tab === t ? "border-amber-500 text-amber-700" : "border-zinc-300"
            }`}
            onClick={() => setTab(t)}
          >
            {t}
          </button>
        ))}
        <span className="ml-4 text-sm text-zinc-500">Group by</span>
        {(["element", "function"] as GroupBy[]).map((g) => (
          <button
            key={g}
            className={`rounded border px-3 py-1 text-sm capitalize hover:bg-zinc-100 ${
              groupBy === g ? "border-amber-500 text-amber-700" : "border-zinc-300"
            }`}
            onClick={() => setGroupBy(g)}
          >
            {g}
          </button>
        ))}
        <button
          className="ml-auto rounded border border-zinc-300 px-3 py-1 text-sm hover:bg-zinc-100"
          onClick={onClose}
        >
          Close
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {tab === "cards" ? <CardLibrary groupBy={groupBy} /> : <MonsterLibrary groupBy={groupBy} />}
      </div>
    </div>
  );
}

/** Within a section, order by whichever axis the section does not already fix. */
function sortCards(a: CardDef, b: CardDef): number {
  return (
    KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
    TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type) ||
    a.cost - b.cost ||
    a.name.localeCompare(b.name)
  );
}

function CardLibrary({ groupBy }: { groupBy: GroupBy }) {
  const all = Object.values(CARDS);
  const sections: [string, CardDef[]][] =
    groupBy === "element"
      ? TYPE_ORDER.map((t) => [TYPE_LABEL[t], all.filter((c) => c.type === t)])
      : KIND_ORDER.map((k) => [KIND_LABEL[k], all.filter((c) => c.kind === k)]);
  return (
    <div className="flex flex-col gap-6">
      {sections.map(([label, unsorted]) => {
        const cards = [...unsorted].sort(sortCards);
        if (cards.length === 0) return null;
        return (
          <section key={label}>
            <h3 className="mb-2 text-sm font-semibold">
              {label} · {cards.length}
            </h3>
            <div className="flex flex-wrap gap-3">
              {cards.map((c) => (
                <div key={c.id} className="flex flex-col items-center gap-1">
                  <CardView defId={c.id} tooltipSide="top" />
                  <span className="text-xs capitalize text-zinc-500">
                    {EVOLVED_IDS.has(c.id) ? "evolved" : c.rarity}
                  </span>
                </div>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

const BOSS_IDS = new Set(BOSSES.flatMap((id) => getEncounterDef(id).monsters));
// Elite fights bring regular monsters along; only those never seen in a regular fight are elites.
const REGULAR_IDS = new Set(
  AREA_POOLS.flatMap((p) => p.bands.flat()).flatMap((id) => getEncounterDef(id).monsters),
);
const ELITE_IDS = new Set(
  AREA_POOLS.flatMap((p) => p.elite)
    .flatMap((id) => getEncounterDef(id).monsters)
    .filter((id) => !REGULAR_IDS.has(id)),
);

type Tier = "regular" | "elite" | "boss";
const TIER_ORDER: Tier[] = ["regular", "elite", "boss"];
const TIER_LABEL: Record<Tier, string> = { regular: "Monsters", elite: "Elites", boss: "Bosses" };

function tierOf(id: string): Tier {
  if (BOSS_IDS.has(id)) return "boss";
  if (ELITE_IDS.has(id)) return "elite";
  return "regular";
}

function sortMonsters(a: MonsterDef, b: MonsterDef): number {
  return (
    TIER_ORDER.indexOf(tierOf(a.id)) - TIER_ORDER.indexOf(tierOf(b.id)) ||
    TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type) ||
    a.hp[0] - b.hp[0] ||
    a.name.localeCompare(b.name)
  );
}

function MonsterLibrary({ groupBy }: { groupBy: GroupBy }) {
  const all = Object.values(MONSTERS);
  const sections: [string, MonsterDef[]][] =
    groupBy === "element"
      ? TYPE_ORDER.map((t) => [TYPE_LABEL[t], all.filter((m) => m.type === t)])
      : TIER_ORDER.map((t) => [TIER_LABEL[t], all.filter((m) => tierOf(m.id) === t)]);
  return (
    <div className="flex flex-col gap-6">
      {sections.map(([label, unsorted]) => {
        const monsters = [...unsorted].sort(sortMonsters);
        return monsters.length === 0 ? null : (
          <section key={label}>
            <h3 className="mb-2 text-sm font-semibold">
              {label} · {monsters.length}
            </h3>
            <div className="flex flex-wrap gap-3">
              {monsters.map((m) => (
                <MonsterCard key={m.id} def={m} />
              ))}
            </div>
          </section>
        );
      })}
      <p className="text-xs text-zinc-500">
        HP shown is the base roll for area 1; later areas scale it up and give
        every monster Strength. Percentages are how often a move is chosen each
        round.
      </p>
    </div>
  );
}

/** A monster's base stats and full moveset, previewed with nothing to hit. */
function MonsterCard({ def }: { def: MonsterDef }) {
  const self: Combatant = {
    id: def.id,
    kind: "monster",
    side: "monster",
    name: def.name,
    type: def.type,
    hp: def.hp[0],
    maxHp: def.hp[0],
    block: def.block ?? 0,
    statuses: def.statuses ?? {},
  };
  const total = def.moves.reduce((s, m) => s + (m.weight ?? 1), 0);
  const tier = tierOf(def.id);
  return (
    <div className="flex w-64 flex-col gap-2 rounded-lg border-2 border-zinc-300 bg-white p-3">
      <div className="flex items-center gap-2 font-semibold">
        <ElementIcon type={def.type} />
        <span className="min-w-0 truncate">{def.name}</span>
        {tier !== "regular" && (
          <span className="ml-auto rounded bg-zinc-800 px-1.5 text-[10px] font-bold uppercase text-zinc-50">
            {tier}
          </span>
        )}
      </div>
      <div className="flex items-center gap-3">
        <div className="h-20 w-20 shrink-0">
          <MonsterSprite defId={def.id} />
        </div>
        <div className="flex flex-col gap-1 text-sm">
          <span className="flex items-center gap-1 font-mono">
            <HpIcon />
            {def.hp[0]}–{def.hp[1]}
          </span>
          {(def.block ?? 0) > 0 && (
            <span className="flex items-center gap-1 font-mono">
              <Icon name="shield" className="text-sky-600" />
              {def.block}
            </span>
          )}
          <StatusBadges statuses={def.statuses ?? {}} />
        </div>
      </div>
      <ul className="flex flex-col gap-1">
        {def.moves.map((mv) => (
          <li
            key={mv.id}
            className="flex items-center gap-2 rounded bg-zinc-50 px-1.5 py-0.5 text-sm font-semibold text-zinc-800"
          >
            <span className="w-9 shrink-0 font-mono text-xs font-normal text-zinc-500">
              {Math.round(((mv.weight ?? 1) / total) * 100)}%
            </span>
            <MoveParts parts={moveParts(self, mv, [])} />
          </li>
        ))}
      </ul>
    </div>
  );
}
