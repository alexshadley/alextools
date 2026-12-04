
import type { GameState, PlayerAction } from "../game";
import { NodeIcon } from "./RunIcons";
import { GoldAmount, TrinketCard } from "./Trinkets";

export function ChestView({
  state,
  dispatch,
  readOnly,
}: {
  state: GameState;
  dispatch: (a: PlayerAction) => void;
  readOnly?: boolean;
}) {
  const chest = state.chest;
  if (!chest) return null;
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-6 p-8">
      <div className="text-center">
        <h2 className="flex items-center justify-center gap-2 text-2xl font-bold">
          <NodeIcon kind="chest" className="h-6 w-6 text-yellow-600" /> Chest
        </h2>
      </div>
      <div className="flex flex-wrap items-stretch justify-center gap-4">
        <div className="flex w-40 flex-col items-center justify-center gap-1 rounded-xl border-2 border-amber-300 bg-amber-50 p-4">
          <GoldAmount amount={chest.gold} className="text-2xl" />
          <span className="text-xs uppercase tracking-wide text-zinc-500">gold</span>
        </div>
        {chest.trinketId && <TrinketCard id={chest.trinketId} />}
      </div>
      {!readOnly && (
        <button
          type="button"
          autoFocus
          className="rounded bg-amber-500 px-6 py-2 font-semibold text-white hover:bg-amber-600"
          onClick={() => dispatch({ type: "takeLoot" })}
        >
          Take
        </button>
      )}
    </div>
  );
}
