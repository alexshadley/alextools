
import { getCardDef, getEvoProgress, type GameState } from "../game";
import { CardView } from "./CardView";

export function DeckView({ state }: { state: GameState }) {
  const groups = new Map<string, string[]>();
  for (const c of state.deck) groups.set(c.defId, [...(groups.get(c.defId) ?? []), c.uid]);
  const entries = [...groups.entries()].sort((a, b) => {
    const da = getCardDef(a[0]);
    const db = getCardDef(b[0]);
    const kindOrder = { pet: 0, attack: 1, skill: 2, power: 3 } as const;
    return kindOrder[da.kind] - kindOrder[db.kind] || da.cost - db.cost || da.name.localeCompare(db.name);
  });
  return (
    <div className="flex flex-col p-3">
      <div className="mb-2 text-sm font-semibold">Deck · {state.deck.length} cards</div>
      <div className="flex flex-wrap gap-2">
        {entries.map(([id, uids]) => {
          const progress = uids.map((uid) => getEvoProgress(state, uid)).filter(Boolean);
          return (
            <div key={id} className="relative flex flex-col items-center gap-1">
              <CardView defId={id} small />
              {uids.length > 1 && (
                <span className="absolute -right-1 -top-1 rounded-full bg-zinc-800 px-1.5 font-mono text-xs font-bold text-zinc-50">
                  ×{uids.length}
                </span>
              )}
              {progress.length > 0 && (
                <div className="flex flex-wrap justify-center gap-1">
                  {progress.map((p, i) => (
                    <span key={i} className="rounded bg-violet-100 px-1 font-mono text-[10px] text-violet-800">
                      {p!.progress}/{p!.needed}
                    </span>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
