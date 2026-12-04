
import { getCardDef, type EvolutionRecord } from "../game";
import { CardView } from "./CardView";

/**
 * End-of-fight evolution reveal: each evolved pet's old card beside its new
 * form. With `onContinue` it is a full screen with a button; without, a
 * compact read-only summary (used by the playtest viewer).
 */
export function EvolutionView({
  evolutions,
  onContinue,
}: {
  evolutions: EvolutionRecord[];
  onContinue?: () => void;
}) {
  const compact = !onContinue;
  return (
    <div
      className={`flex flex-col ${compact ? "shrink-0 border-b border-violet-200 bg-violet-50/60 px-6 py-4" : "min-h-0 flex-1 overflow-y-auto p-8"}`}
    >
      <div
        className={`flex flex-col items-center gap-5 ${compact ? "" : "m-auto"}`}
      >
        <div className="text-center">
          <h2
            className={`font-bold text-violet-700 ${compact ? "text-lg" : "text-3xl"}`}
          >
            {evolutions.length === 1 ? "Evolution!" : "Evolutions!"}
          </h2>
          {!compact && (
            <p className="mt-1 text-zinc-600">
              {evolutions.length === 1
                ? "One of your pets"
                : `${evolutions.length} of your pets`}{" "}
              grew stronger after that fight.
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-center gap-8">
          {evolutions.map((e) => (
            <div key={e.cardUid} className="flex flex-col items-center gap-2">
              <div className="flex items-center gap-3">
                <div className="opacity-60 grayscale-[30%]">
                  <CardView
                    defId={e.fromDefId}
                    small={compact}
                    tooltipSide="top"
                  />
                </div>
                <span
                  className="text-3xl font-black text-violet-500"
                  aria-hidden
                >
                  →
                </span>
                <div className="fx-evolve">
                  <CardView
                    defId={e.toDefId}
                    small={compact}
                    tooltipSide="top"
                  />
                </div>
              </div>
              <p className={`text-zinc-700 ${compact ? "text-xs" : "text-sm"}`}>
                <span className="font-semibold">
                  {getCardDef(e.fromDefId).name}
                </span>{" "}
                evolved into{" "}
                <span className="font-semibold text-violet-700">
                  {getCardDef(e.toDefId).name}
                </span>
              </p>
            </div>
          ))}
        </div>
        {onContinue && (
          <button
            autoFocus
            className="rounded bg-violet-600 px-5 py-2 font-semibold text-white hover:bg-violet-700"
            onClick={onContinue}
          >
            Continue
          </button>
        )}
      </div>
    </div>
  );
}
