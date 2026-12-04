
import { useEffect, useState } from "react";
import { AREAS, NUM_AREAS, type GameState } from "../game";
import { CombatView } from "./CombatView";
import { RewardView } from "./RewardView";
import { EvolutionView } from "./EvolutionView";
import { StarterView } from "./StarterView";
import { TypeChart } from "./TypeChart";
import { MapView } from "./MapView";
import { ShopView } from "./ShopView";
import { RestView } from "./RestView";
import { ChestView } from "./ChestView";
import { DeckView } from "./DeckView";
import { LogView } from "./LogView";
import { LibraryView } from "./LibraryView";
import { LivesStat } from "./Icons";
import { GoldAmount, TrinketBadge } from "./Trinkets";
import { LOADING } from "./saveStore";
import { useAnimatedGame } from "./useAnimatedGame";

export function Game() {
  const { display, real, fx, error, dispatch, newGame, abandon, registerAnchor } =
    useAnimatedGame();
  const [showDeck, setShowDeck] = useState(false);
  const [showLog, setShowLog] = useState(false);
  /** Escape menu: closed, the menu itself, or the library opened from it. */
  const [menu, setMenu] = useState<"closed" | "menu" | "library">("closed");
  const [seedInput, setSeedInput] = useState("");
  /** "seed:fight" whose end-of-fight evolutions the player has already dismissed. */
  const [evoSeen, setEvoSeen] = useState<string | null>(null);
  /** Transient label on the copy-state button: null, "ok" or "fail". */
  const [copied, setCopied] = useState<"ok" | "fail" | null>(null);

  // Copy the authoritative state (not the lagging display copy) as JSON, for
  // bug reports and for replaying a situation in the CLI.
  const copyState = async () => {
    const snapshot = real === LOADING ? null : real;
    if (!snapshot) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(snapshot, null, 2));
      setCopied("ok");
    } catch {
      setCopied("fail");
    }
  };
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(null), 1500);
    return () => clearTimeout(t);
  }, [copied]);

  const startRun = () => {
    const seed =
      seedInput.trim() === ""
        ? Math.floor(Math.random() * 1_000_000)
        : Number(seedInput);
    newGame(Number.isFinite(seed) ? seed : 0);
    setShowDeck(false);
    setMenu("closed");
  };

  // Escape opens the menu, or backs out one layer (library → menu → closed).
  // On the title screen there is no menu, so Escape only closes the library.
  const inRun = display !== LOADING && display !== null;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      setMenu((m) => {
        if (!inRun) return "closed";
        return m === "closed" ? "menu" : m === "library" ? "menu" : "closed";
      });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [inRun]);

  if (display === LOADING) return null;
  const state: GameState | null = display;

  if (!state) {
    return (
      <main className="relative flex flex-1 flex-col items-center justify-center gap-6 overflow-y-auto p-8">
        <h1 className="text-5xl font-bold tracking-tight">Arborcade</h1>
        <TypeChart />
        <div className="flex items-center gap-2">
          <input
            className="w-40 rounded border border-zinc-300 bg-white px-3 py-2 font-mono text-sm"
            placeholder="seed (optional)"
            value={seedInput}
            onChange={(e) => setSeedInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && startRun()}
          />
          <button
            className="rounded bg-amber-500 px-5 py-2 font-semibold text-white hover:bg-amber-600"
            onClick={startRun}
          >
            New Run
          </button>
        </div>
        <button
          className="text-sm text-zinc-500 underline-offset-2 hover:underline"
          onClick={() => setMenu("library")}
        >
          Library
        </button>
        {menu === "library" && (
          <div className="absolute inset-0 z-40 bg-zinc-50">
            <LibraryView onClose={() => setMenu("closed")} />
          </div>
        )}
      </main>
    );
  }

  const ended = state.phase === "victory" || state.phase === "defeat";
  const evoKey = `${state.seed}:${state.fights}`;
  const showEvolutions =
    (state.phase === "reward" || state.phase === "victory") &&
    state.evolutions.length > 0 &&
    evoSeen !== evoKey;
  const area = AREAS[Math.min(state.area, AREAS.length - 1)];

  return (
    <main className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      <header className="flex shrink-0 items-center gap-4 border-b border-zinc-200 bg-white px-4 py-2 text-sm">
        <span className="font-bold tracking-tight">Arborcade</span>
        <span className="text-zinc-600">
          {state.phase === "setup"
            ? "Setup"
            : `Area ${Math.min(state.area + 1, NUM_AREAS)}/${NUM_AREAS} · ${area.name}`}
        </span>
        {state.phase !== "setup" && (
          <>
            <LivesStat lives={state.lives} maxLives={state.maxLives} />
            <GoldAmount amount={state.gold} />
            {state.trinkets.length > 0 && (
              <span className="flex flex-wrap items-center gap-1">
                {state.trinkets.map((id) => (
                  <TrinketBadge key={id} id={id} />
                ))}
              </span>
            )}
          </>
        )}
        <span className="text-zinc-400">seed {state.seed}</span>
        <div className="ml-auto flex gap-2">
          <button
            className={`rounded border px-3 py-1 hover:bg-zinc-100 ${showDeck ? "border-amber-500 text-amber-700" : "border-zinc-300"}`}
            onClick={() => setShowDeck((v) => !v)}
          >
            Deck ({state.deck.length})
          </button>
          <button
            className={`hidden rounded border px-3 py-1 hover:bg-zinc-100 lg:block ${showLog ? "border-amber-500 text-amber-700" : "border-zinc-300"}`}
            onClick={() => setShowLog((v) => !v)}
          >
            Log
          </button>
          <button
            className={`rounded border px-3 py-1 hover:bg-zinc-100 ${menu !== "closed" ? "border-amber-500 text-amber-700" : "border-zinc-300"}`}
            onClick={() => setMenu((m) => (m === "closed" ? "menu" : "closed"))}
          >
            Menu
          </button>
        </div>
      </header>

      {error && (
        <div className="shrink-0 bg-red-100 px-4 py-1 text-sm text-red-800">
          {error}
        </div>
      )}

      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {menu === "menu" && (
          <EscMenu
            onResume={() => setMenu("closed")}
            onLibrary={() => setMenu("library")}
            onCopyState={copyState}
            copied={copied}
            onAbandon={() => {
              if (ended || confirm("Abandon this run?")) {
                setMenu("closed");
                abandon();
              }
            }}
          />
        )}
        {menu === "library" && (
          <div className="absolute inset-0 z-40 bg-zinc-50">
            <LibraryView onClose={() => setMenu("closed")} />
          </div>
        )}
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          {state.phase === "setup" && (
            <StarterView state={state} dispatch={dispatch} />
          )}
          {state.phase === "map" && <MapView state={state} dispatch={dispatch} />}
          {state.phase === "shop" && <ShopView state={state} dispatch={dispatch} />}
          {state.phase === "rest" && <RestView state={state} dispatch={dispatch} />}
          {state.phase === "chest" && <ChestView state={state} dispatch={dispatch} />}
          {state.combat &&
            (state.phase === "combat" || state.phase === "defeat") && (
              <CombatView
                state={state}
                dispatch={dispatch}
                fx={fx}
                registerAnchor={registerAnchor}
              />
            )}
          {showEvolutions && (
            <EvolutionView
              evolutions={state.evolutions}
              onContinue={() => setEvoSeen(evoKey)}
            />
          )}
          {state.phase === "reward" && !showEvolutions && (
            <RewardView state={state} dispatch={dispatch} />
          )}
          {state.phase === "victory" && !showEvolutions && (
            <EndScreen
              title="Victory!"
              subtitle="You cleared all three areas."
              onNew={abandon}
              state={state}
            />
          )}
          {state.phase === "defeat" && !fx.busy && (
            <div className="absolute inset-0 z-30 flex items-center justify-center bg-zinc-900/30">
              <EndScreen
                title="Defeat"
                subtitle={`You fell in ${area.name}, fight ${state.fights} of the run.`}
                onNew={abandon}
                state={state}
              />
            </div>
          )}
          {showDeck && (
            <div className="absolute inset-0 z-20 overflow-y-auto bg-zinc-50">
              <DeckView state={state} />
            </div>
          )}
        </div>
        {showLog && (
          <aside className="hidden w-80 min-h-0 shrink-0 border-l border-zinc-200 bg-white lg:flex lg:flex-col">
            <LogView log={state.log} />
          </aside>
        )}
      </div>
    </main>
  );
}

function EscMenu({
  onResume,
  onLibrary,
  onCopyState,
  copied,
  onAbandon,
}: {
  onResume: () => void;
  onLibrary: () => void;
  onCopyState: () => void;
  copied: "ok" | "fail" | null;
  onAbandon: () => void;
}) {
  const btn = "w-48 rounded border border-zinc-300 px-4 py-2 font-semibold hover:bg-zinc-100";
  return (
    <div
      className="absolute inset-0 z-40 flex items-center justify-center bg-zinc-900/40"
      onClick={onResume}
    >
      <div
        className="flex flex-col items-center gap-3 rounded-xl border border-zinc-200 bg-white p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="mb-1 text-xl font-bold">Paused</h2>
        <button className={btn} onClick={onResume}>
          Resume
        </button>
        <button className={btn} onClick={onLibrary}>
          Library
        </button>
        <button className={btn} onClick={onCopyState}>
          {copied === "ok"
            ? "Copied!"
            : copied === "fail"
              ? "Copy failed"
              : "Copy State"}
        </button>
        <button
          className={`${btn} border-red-300 text-red-700 hover:bg-red-50`}
          onClick={onAbandon}
        >
          Abandon Run
        </button>
      </div>
    </div>
  );
}

function EndScreen({
  title,
  subtitle,
  onNew,
  state,
}: {
  title: string;
  subtitle: string;
  onNew: () => void;
  state: GameState;
}) {
  return (
    <div className="flex flex-col items-center gap-4 rounded-xl border border-zinc-200 bg-white p-8 shadow-2xl">
      <h2 className="text-4xl font-bold">{title}</h2>
      <p className="text-zinc-600">{subtitle}</p>
      <p className="text-sm text-zinc-500">
        Final deck: {state.deck.length} cards. {state.trinkets.length} trinkets. Seed {state.seed}.
      </p>
      <button
        className="rounded bg-amber-500 px-5 py-2 font-semibold text-white hover:bg-amber-600"
        onClick={onNew}
      >
        New Run
      </button>
    </div>
  );
}
