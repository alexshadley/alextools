
import type { GameState, PlayerAction } from "../game";
import { CardView } from "./CardView";
import { GoldAmount, TrinketCard } from "./Trinkets";

export function RewardView({
  state,
  dispatch,
  readOnly,
}: {
  state: GameState;
  dispatch: (a: PlayerAction) => void;
  readOnly?: boolean;
}) {
  const reward = state.reward;
  if (!reward) return null;
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-6 overflow-y-auto p-8">
      <div className="text-center">
        <h2 className="text-2xl font-bold">Victory</h2>
        <p className="text-zinc-600">
          You gain <GoldAmount amount={reward.gold} />.
        </p>
      </div>
      {reward.trinkets && (
        <section className="flex flex-col items-center gap-3">
          <div className="flex flex-wrap justify-center gap-4">
            {reward.trinkets.map((id) => (
              <TrinketCard key={id} id={id} disabled={readOnly} onClick={() => dispatch({ type: "chooseTrinket", trinketId: id })} />
            ))}
          </div>
          {!readOnly && (
            <button
              className="rounded border border-zinc-300 px-4 py-1 text-xs hover:bg-zinc-100"
              onClick={() => dispatch({ type: "skipTrinket" })}
            >
              Skip trinket
            </button>
          )}
        </section>
      )}
      {reward.cards && (
        <section className="flex flex-col items-center gap-3">
          <p className="text-zinc-600">Choose a card to add to your deck.</p>
          <div className="flex flex-wrap justify-center gap-4">
            {reward.cards.map((id) => (
              <CardView
                key={id}
                defId={id}
                tooltipSide="top"
                onClick={readOnly ? undefined : () => dispatch({ type: "chooseReward", cardDefId: id })}
              />
            ))}
          </div>
          {!readOnly && (
            <button
              className="rounded border border-zinc-300 px-4 py-2 text-sm hover:bg-zinc-100"
              onClick={() => dispatch({ type: "skipReward" })}
            >
              Skip
            </button>
          )}
        </section>
      )}
    </div>
  );
}
