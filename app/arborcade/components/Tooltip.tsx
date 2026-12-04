
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Keyword } from "./glossary";

type Side = "top" | "bottom" | "left" | "right";

/**
 * Hover tooltip rendered through a portal so it is never clipped by
 * scrolling or overflow-hidden ancestors. Positioned with fixed coordinates
 * next to the wrapped element and clamped to the viewport.
 */
export function Tooltip({
  content,
  side = "top",
  children,
  className,
  disabled,
}: {
  content: ReactNode;
  side?: Side;
  children: ReactNode;
  className?: string;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);

  return (
    <span
      ref={ref}
      className={className ?? "contents"}
      onMouseEnter={() => {
        if (!disabled && ref.current) setAnchor(measure(ref.current));
      }}
      onMouseLeave={() => setAnchor(null)}
    >
      {children}
      {anchor &&
        !disabled &&
        createPortal(<TooltipBox anchor={anchor} side={side}>{content}</TooltipBox>, document.body)}
    </span>
  );
}

/** Bounding box of a wrapper that may be `display: contents`. */
function measure(el: HTMLElement): DOMRect {
  const own = el.getBoundingClientRect();
  if (own.width > 0 || own.height > 0) return own;
  const first = el.firstElementChild as HTMLElement | null;
  return first ? first.getBoundingClientRect() : own;
}

const GAP = 14;

function TooltipBox({ anchor, side, children }: { anchor: DOMRect; side: Side; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let x: number;
    let y: number;
    let s = side;
    // Flip if there is no room on the requested side.
    if (s === "right" && anchor.right + GAP + width > vw) s = "left";
    if (s === "left" && anchor.left - GAP - width < 0) s = "right";
    if (s === "top" && anchor.top - GAP - height < 0) s = "bottom";
    if (s === "bottom" && anchor.bottom + GAP + height > vh) s = "top";
    switch (s) {
      case "top":
        x = anchor.left + anchor.width / 2 - width / 2;
        y = anchor.top - GAP - height;
        break;
      case "bottom":
        x = anchor.left + anchor.width / 2 - width / 2;
        y = anchor.bottom + GAP;
        break;
      case "left":
        x = anchor.left - GAP - width;
        y = anchor.top;
        break;
      default:
        x = anchor.right + GAP;
        y = anchor.top;
    }
    x = Math.max(4, Math.min(vw - width - 4, x));
    y = Math.max(4, Math.min(vh - height - 4, y));
    setPos({ x, y });
  }, [anchor, side]);

  return (
    <div
      ref={ref}
      className="pointer-events-none fixed z-50 w-max max-w-64"
      style={{ left: pos?.x ?? 0, top: pos?.y ?? 0, visibility: pos ? "visible" : "hidden" }}
    >
      {children}
    </div>
  );
}

/** Slay-the-Spire style stack of keyword boxes. */
export function KeywordList({ keywords }: { keywords: Keyword[] }) {
  return (
    <div className="flex flex-col gap-1.5">
      {keywords.map((k) => (
        <KeywordBox key={k.name} keyword={k} />
      ))}
    </div>
  );
}

export function KeywordBox({ keyword, value }: { keyword: Keyword; value?: ReactNode }) {
  return (
    <div className="rounded-md border border-amber-200 bg-white px-3 py-2 shadow-lg shadow-zinc-300/70">
      <div className="text-sm font-semibold text-amber-700">
        {keyword.name}
        {value !== undefined && <span className="ml-1 font-mono text-zinc-500">{value}</span>}
      </div>
      <div className="text-xs leading-snug text-zinc-700">{keyword.description}</div>
    </div>
  );
}
