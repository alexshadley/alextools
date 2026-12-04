import type { Statuses, StatusId } from "../game";
import { STATUS_INFO } from "./glossary";
import { StatusIcon, STATUS_STYLE } from "./Icons";
import { KeywordBox, Tooltip } from "./Tooltip";

/** A unit's active statuses as `[icon] n` pills with tooltips. */
export function StatusBadges({ statuses }: { statuses: Statuses }) {
  const entries = Object.entries(statuses).filter(([, v]) => v !== undefined && v !== 0);
  if (entries.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1">
      {entries.map(([k, v]) => {
        const id = k as StatusId;
        const info = STATUS_INFO[id];
        const style = STATUS_STYLE[id];
        return (
          <Tooltip key={k} side="top" content={<KeywordBox keyword={info} value={v} />}>
            <span
              aria-label={`${info.name} ${v}`}
              className={`inline-flex cursor-help items-center gap-0.5 rounded px-1 py-0.5 font-mono text-[11px] font-bold ${style.pill}`}
            >
              <StatusIcon status={id} className="h-3.5 w-3.5" />
              {v}
            </span>
          </Tooltip>
        );
      })}
    </div>
  );
}
