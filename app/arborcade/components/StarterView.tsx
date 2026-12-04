
import { useState } from "react";
import {
  STARTER_DECKS,
  STARTER_TYPES,
  type GameState,
  type PlayerAction,
  type StarterType,
} from "../game";
import { CardView, ElementIcon, TYPE_STYLES } from "./CardView";
import { TYPE_INFO } from "./glossary";

const BLURBS: Record<StarterType, string> = {
  fire: "Fast and all offence. Two free cards, a pet that bites the turn it lands.",
  plant: "Slow poison and upkeep. Outlast the fight and let the Poison do the work.",
  water: "Block and debuffs that draw. Every trick replaces itself.",
  earth: "Block for one pet or all of them, and a pet that arrives armoured.",
  electric: "Attacks that refund Energy and a pet that pays for itself.",
  ice: "Freeze a monster so it skips its move, then shatter it for extra damage.",
};

/** The pre-run screen: pick two different types to combine their 5-card kits. */
export function StarterView({
  state,
  dispatch,
  readOnly,
}: {
  state: GameState;
  dispatch: (a: PlayerAction) => void;
  readOnly?: boolean;
}) {
  const [picked, setPicked] = useState<StarterType[]>([]);
  const [hovered, setHovered] = useState<StarterType | null>(null);
  const toggle = (t: StarterType) => {
    if (readOnly) return;
    setPicked((prev) => (prev.includes(t) ? prev.filter((x) => x !== t) : prev.length < 2 ? [...prev, t] : [prev[1], t]));
  };
  const ready = picked.length === 2;

  return (
    <div className="flex flex-1 flex-col items-center gap-6 overflow-y-auto p-6">
      <div className="text-center">
        <h2 className="text-2xl font-bold">Choose two types</h2>
        <p className="text-zinc-600">
          Each type brings a 5-card kit: one pet and four tricks. Your deck is both kits together.
        </p>
        <p className="text-xs text-zinc-400">seed {state.seed}</p>
      </div>
      <div className="flex flex-wrap justify-center gap-4">
        {STARTER_TYPES.map((t) => {
          const on = picked.includes(t);
          const style = TYPE_STYLES[t];
          return (
            <div
              key={t}
              onClick={() => toggle(t)}
              onMouseEnter={() => setHovered(t)}
              onMouseLeave={() => setHovered((h) => (h === t ? null : h))}
              onFocus={() => setHovered(t)}
              onBlur={() => setHovered((h) => (h === t ? null : h))}
              className={`flex w-[22rem] flex-col gap-3 rounded-xl border-2 p-4 text-left transition ${style.card} ${
                on ? "ring-4 ring-amber-400 ring-offset-2" : "opacity-90 hover:opacity-100"
              } ${readOnly ? "" : "cursor-pointer"}`}
            >
              <div className="flex items-center gap-2">
                <ElementIcon type={t} className="h-6 w-6" />
                <span className={`text-lg font-bold ${style.text}`}>{TYPE_INFO[t].name}</span>
                {!readOnly && (
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggle(t);
                    }}
                    className={`ml-auto rounded px-2 py-0.5 text-xs font-semibold ${
                      on ? "bg-amber-400 text-white" : "border border-zinc-300 bg-white text-zinc-600 hover:bg-zinc-100"
                    }`}
                  >
                    {on ? "Picked" : "Pick"}
                  </button>
                )}
              </div>
              <p className="text-sm text-zinc-700">{BLURBS[t]}</p>
            </div>
          );
        })}
      </div>
      <div className="flex min-h-44 flex-wrap items-center justify-center gap-2">
        {hovered ? (
          STARTER_DECKS[hovered].map((id, i) => (
            <CardView key={`${hovered}-${id}-${i}`} defId={id} small tooltipSide="top" />
          ))
        ) : (
          <p className="text-sm text-zinc-400">Hover a type to see its cards.</p>
        )}
      </div>
      {!readOnly && (
        <button
          type="button"
          className="rounded bg-amber-500 px-6 py-2 font-semibold text-white hover:bg-amber-600 disabled:cursor-not-allowed disabled:opacity-40"
          disabled={!ready}
          onClick={() => ready && dispatch({ type: "chooseStarters", types: [picked[0], picked[1]] })}
        >
          {ready ? `Start with ${TYPE_INFO[picked[0]].name} + ${TYPE_INFO[picked[1]].name}` : "Pick two types"}
        </button>
      )}
    </div>
  );
}
