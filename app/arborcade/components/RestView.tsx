
import { useState } from "react";
import { getCardDef, removeBlocker, restRecoverAmount, type GameState, type PlayerAction } from "../game";
import { CardView } from "./CardView";
import { LivesIcon } from "./Icons";
import { NodeIcon } from "./RunIcons";
import { Tooltip } from "./Tooltip";

export function RestView({
  state,
  dispatch,
  readOnly,
}: {
  state: GameState;
  dispatch: (a: PlayerAction) => void;
  readOnly?: boolean;
}) {
  const [removing, setRemoving] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const recover = restRecoverAmount(state);

  if (removing) {
    const pickedCard = picked ? state.deck.find((c) => c.uid === picked) : null;
    const blocked = picked ? removeBlocker(state, picked) : null;
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center gap-4 overflow-y-auto p-6">
        <div className="text-center">
          <h2 className="text-2xl font-bold">Remove a card</h2>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            className="rounded border border-zinc-300 px-4 py-2 text-sm hover:bg-zinc-100"
            onClick={() => {
              setRemoving(false);
              setPicked(null);
            }}
          >
            Back
          </button>
          <button
            type="button"
            disabled={!pickedCard || !!blocked}
            className="rounded bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-40"
            onClick={() => picked && dispatch({ type: "restRemove", cardUid: picked })}
          >
            {pickedCard ? `Remove ${getCardDef(pickedCard.defId).name}` : "Pick a card"}
          </button>
        </div>
        <div className="flex flex-wrap justify-center gap-x-2 gap-y-8 pb-8">
          {state.deck.map((card) => {
            const why = removeBlocker(state, card.uid);
            return (
              <Tooltip key={card.uid} side="top" content={why ? <span className="rounded bg-zinc-800 px-2 py-1 text-xs text-white">{why}</span> : null} disabled={!why}>
                <CardView
                  defId={card.defId}
                  small
                  tooltips={false}
                  selected={picked === card.uid}
                  disabled={!!why}
                  onClick={() => setPicked(card.uid)}
                />
              </Tooltip>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-6 p-8">
      <div className="text-center">
        <h2 className="flex items-center justify-center gap-2 text-2xl font-bold">
          <NodeIcon kind="rest" className="h-6 w-6 text-emerald-600" /> Rest site
        </h2>
      </div>
      <div className="flex flex-wrap justify-center gap-4">
        <button
          type="button"
          disabled={readOnly}
          onClick={() => dispatch({ type: "restRecover" })}
          className="flex w-64 flex-col items-start gap-1 rounded-xl border-2 border-emerald-300 bg-emerald-50 p-5 text-left transition hover:-translate-y-1 hover:shadow-lg disabled:cursor-default disabled:hover:translate-y-0 disabled:hover:shadow-none"
        >
          <span className="text-lg font-bold text-emerald-800">Rest</span>
          <span className="flex items-center gap-1 text-sm text-zinc-700">
            Recover <LivesIcon /> <span className="font-mono font-semibold">{recover}</span> {recover === 1 ? "life" : "lives"}
            <span className="text-zinc-500">
              ({state.lives} → {state.lives + recover} / {state.maxLives})
            </span>
          </span>
        </button>
        <button
          type="button"
          disabled={readOnly}
          onClick={() => setRemoving(true)}
          className="flex w-64 flex-col items-start gap-1 rounded-xl border-2 border-zinc-300 bg-white p-5 text-left transition hover:-translate-y-1 hover:shadow-lg disabled:cursor-default disabled:hover:translate-y-0 disabled:hover:shadow-none"
        >
          <span className="text-lg font-bold text-zinc-800">Train</span>
          <span className="text-sm text-zinc-700">Remove one card from your deck permanently.</span>
        </button>
      </div>
    </div>
  );
}
