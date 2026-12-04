
import type { GameState, PlayerAction } from "../game";
import { CardView } from "./CardView";
import { GoldIcon } from "./RunIcons";
import { GoldAmount, TrinketCard } from "./Trinkets";

export function ShopView({
  state,
  dispatch,
  readOnly,
}: {
  state: GameState;
  dispatch: (a: PlayerAction) => void;
  readOnly?: boolean;
}) {
  const shop = state.shop;
  if (!shop) return null;
  const empty = shop.cards.length + shop.trinkets.length === 0;
  return (
    <div className="flex flex-1 flex-col items-center gap-6 overflow-y-auto p-8">
      <div className="text-center">
        <h2 className="text-2xl font-bold">Shop</h2>
        <p className="text-zinc-600">
          You have <GoldAmount amount={state.gold} />.
        </p>
      </div>
      {shop.cards.length > 0 && (
        <section className="flex flex-col items-center gap-3">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">Cards</h3>
          <div className="flex flex-wrap justify-center gap-4">
            {shop.cards.map((item) => {
              const can = !readOnly && item.price <= state.gold;
              return (
                <div key={item.defId} className="flex flex-col items-center gap-2">
                  <CardView defId={item.defId} tooltipSide="top" />
                  <button
                    type="button"
                    disabled={!can}
                    onClick={() => can && dispatch({ type: "buyCard", cardDefId: item.defId })}
                    className="flex items-center gap-1 rounded bg-amber-500 px-3 py-1 text-sm font-semibold text-white hover:bg-amber-600 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Buy <GoldIcon className="text-amber-100" /> <span className="font-mono">{item.price}</span>
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}
      {shop.trinkets.length > 0 && (
        <section className="flex flex-col items-center gap-3">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">Trinkets</h3>
          <div className="flex flex-wrap justify-center gap-4">
            {shop.trinkets.map((item) => (
              <TrinketCard
                key={item.id}
                id={item.id}
                price={item.price}
                actionLabel="Buy"
                disabled={readOnly || item.price > state.gold}
                onClick={() => dispatch({ type: "buyTrinket", trinketId: item.id })}
              />
            ))}
          </div>
        </section>
      )}
      {empty && <p className="text-zinc-500">Sold out.</p>}
      {!readOnly && (
        <button
          type="button"
          className="rounded border border-zinc-300 px-5 py-2 font-semibold hover:bg-zinc-100"
          onClick={() => dispatch({ type: "leaveShop" })}
        >
          Leave
        </button>
      )}
    </div>
  );
}
