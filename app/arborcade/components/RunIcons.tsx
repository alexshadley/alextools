
import type { NodeKind } from "../game";

const NODE_PATHS: Record<NodeKind, string> = {
  // crossed swords
  combat: "M4 4l16 16M20 4L4 20M4 4h3M4 4v3M20 4h-3M20 4v3",
  // skull
  elite: "M12 3a7 7 0 00-7 7c0 2.6 1.4 4.6 3 6v3h8v-3c1.6-1.4 3-3.4 3-6a7 7 0 00-7-7zM9.5 10.5h.01M14.5 10.5h.01",
  // price tag
  shop: "M3 12l9-9h9v9l-9 9-9-9zM16.5 7.5h.01",
  // tent
  rest: "M12 4l9 16H3L12 4zM12 20v-6",
  // chest with a domed lid and a clasp
  chest: "M4 11h16v8H4zM4 11c0-3 3-5 8-5s8 2 8 5M4 14h16M10.5 12.5h3v3h-3z",
  // crown
  boss: "M3 18h18l-2-10-5 4-2-7-2 7-5-4-2 10z",
};

export function NodeIcon({ kind, className }: { kind: NodeKind; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden
      className={`inline-block h-5 w-5 shrink-0 ${className ?? ""}`}
      fill="none"
      stroke="currentColor"
      strokeWidth={kind === "elite" ? 2 : kind === "shop" ? 2.4 : 2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={NODE_PATHS[kind]} />
    </svg>
  );
}

/** Coin: the game-wide symbol for gold. */
export function GoldIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden
      className={`inline-block h-4 w-4 shrink-0 text-amber-500 ${className ?? ""}`}
      fill="currentColor"
      stroke="currentColor"
      strokeWidth={1.5}
    >
      <circle cx="12" cy="12" r="9" fill="currentColor" opacity={0.3} />
      <circle cx="12" cy="12" r="9" fill="none" />
      <circle cx="12" cy="12" r="5" fill="none" />
    </svg>
  );
}

/** Gem: the symbol for trinkets. */
export function TrinketIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden
      className={`inline-block h-4 w-4 shrink-0 ${className ?? ""}`}
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinejoin="round"
    >
      <path d="M7 4h10l4 5-9 11L3 9l4-5zM3 9h18M9 9l3 11 3-11M7 4l2 5M17 4l-2 5" />
    </svg>
  );
}
