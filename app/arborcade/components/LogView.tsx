
import { useEffect, useRef } from "react";

export function LogView({ log }: { log: string[] }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.scrollTo({ top: ref.current.scrollHeight });
  }, [log]);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 border-b border-zinc-200 px-3 py-2 text-sm font-semibold">Log</div>
      <div
        ref={ref}
        className="min-h-0 flex-1 overflow-y-auto px-3 py-2 font-mono text-[11px] leading-relaxed text-zinc-500"
      >
        {log.slice(-200).map((l, i) => (
          <div key={i} className={l.startsWith("---") || l.startsWith("Turn") ? "mt-1 font-semibold text-zinc-800" : ""}>
            {l}
          </div>
        ))}
      </div>
    </div>
  );
}
