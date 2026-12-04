
import { getTrinketDef } from "../game";
import { GoldIcon, TrinketIcon } from "./RunIcons";
import { Tooltip } from "./Tooltip";

/** Compact pill for the run header; hover for the description. */
export function TrinketBadge({ id }: { id: string }) {
  const def = getTrinketDef(id);
  return (
    <Tooltip
      side="bottom"
      content={
        <div className="max-w-xs rounded-md border border-violet-200 bg-white px-3 py-2 shadow-lg shadow-zinc-300/70">
          <div className="text-sm font-semibold text-violet-700">{def.name}</div>
          <div className="text-xs leading-snug text-zinc-700">{def.description}</div>
        </div>
      }
    >
      <span className="flex cursor-help items-center gap-1 rounded-full border border-violet-300 bg-violet-50 px-2 py-0.5 text-xs font-semibold text-violet-800">
        <TrinketIcon className="h-3.5 w-3.5" />
        {def.name}
      </span>
    </Tooltip>
  );
}

/** Full trinket tile for rewards, chests and shops. */
export function TrinketCard({
  id,
  price,
  onClick,
  disabled,
  actionLabel,
}: {
  id: string;
  price?: number;
  onClick?: () => void;
  disabled?: boolean;
  actionLabel?: string;
}) {
  const def = getTrinketDef(id);
  return (
    <div
      className={`flex w-56 flex-col gap-2 rounded-xl border-2 border-violet-300 bg-violet-50 p-4 text-left ${disabled ? "opacity-50" : ""}`}
    >
      <div className="flex items-center gap-2">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-violet-600 text-white">
          <TrinketIcon className="h-5 w-5" />
        </span>
        <span className="font-semibold text-violet-900">{def.name}</span>
      </div>
      <p className="text-sm leading-snug text-zinc-700">{def.description}</p>
      {onClick && (
        <button
          type="button"
          disabled={disabled}
          onClick={onClick}
          className="mt-auto flex items-center justify-center gap-1 rounded bg-violet-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {actionLabel ?? "Take"}
          {price !== undefined && (
            <span className="ml-1 flex items-center gap-0.5 font-mono">
              <GoldIcon className="h-3.5 w-3.5 text-amber-200" />
              {price}
            </span>
          )}
        </button>
      )}
      {!onClick && price !== undefined && (
        <span className="flex items-center gap-1 font-mono text-sm text-zinc-700">
          <GoldIcon /> {price}
        </span>
      )}
    </div>
  );
}

export function GoldAmount({ amount, className }: { amount: number; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1 font-mono font-semibold text-amber-700 ${className ?? ""}`}>
      <GoldIcon />
      {amount}
    </span>
  );
}
