
import { useEffect, useRef } from "react";
import {
  AREAS,
  currentMap,
  NODE_INFO,
  NUM_AREAS,
  reachableNodes,
  type GameState,
  type MapNode,
  type NodeKind,
  type PlayerAction,
} from "../game";
import { NodeIcon } from "./RunIcons";
import { KeywordBox, Tooltip } from "./Tooltip";

const COL_W = 96;
const ROW_H = 84;
const PAD_X = 56;
const PAD_Y = 56;

const KIND_STYLE: Record<NodeKind, { bg: string; ring: string; text: string }> = {
  combat: { bg: "bg-zinc-100", ring: "border-zinc-400", text: "text-zinc-700" },
  elite: { bg: "bg-red-50", ring: "border-red-400", text: "text-red-700" },
  shop: { bg: "bg-amber-50", ring: "border-amber-400", text: "text-amber-700" },
  rest: { bg: "bg-emerald-50", ring: "border-emerald-400", text: "text-emerald-700" },
  chest: { bg: "bg-yellow-50", ring: "border-yellow-500", text: "text-yellow-700" },
  boss: { bg: "bg-violet-100", ring: "border-violet-500", text: "text-violet-800" },
};

const LEGEND: NodeKind[] = ["combat", "elite", "shop", "rest", "chest", "boss"];

/**
 * The area map: rows climb from the bottom to the boss on top. Reachable
 * nodes pulse and can be clicked; the path walked so far is drawn in amber.
 */
export function MapView({
  state,
  dispatch,
  readOnly,
}: {
  state: GameState;
  dispatch: (a: PlayerAction) => void;
  readOnly?: boolean;
}) {
  const map = currentMap(state);
  const area = AREAS[Math.min(state.area, AREAS.length - 1)];
  const reachable = new Set(reachableNodes(map, state.position).map((n) => n.id));
  const visited = new Set(state.visited);
  const byId = new Map(map.nodes.map((n) => [n.id, n]));
  const width = PAD_X * 2 + (map.cols - 1) * COL_W;
  const height = PAD_Y * 2 + (map.rows - 1) * ROW_H;
  const pos = (n: MapNode) => ({
    x: PAD_X + (n.col + n.dx) * COL_W,
    y: PAD_Y + (map.rows - 1 - n.row - n.dy) * ROW_H,
  });

  // Edges walked, as "from>to".
  const walked = new Set<string>();
  for (let i = 1; i < state.visited.length; i++) walked.add(`${state.visited[i - 1]}>${state.visited[i]}`);

  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const here = state.position ? byId.get(state.position) : null;
    const y = here ? pos(here).y : height;
    el.scrollTop = Math.max(0, y - el.clientHeight * 0.6);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.position, state.area]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 px-6 pt-4 text-center">
        <h2 className="text-2xl font-bold">
          Area {state.area + 1}/{NUM_AREAS}: {area.name}
        </h2>
      </div>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto">
        <div className="relative mx-auto my-2" style={{ width, height }}>
          <svg className="absolute inset-0" width={width} height={height} aria-hidden>
            {map.nodes.flatMap((n) =>
              n.next.map((id) => {
                const m = byId.get(id);
                if (!m) return null;
                const a = pos(n);
                const b = pos(m);
                const done = walked.has(`${n.id}>${m.id}`);
                const live = n.id === state.position && reachable.has(m.id);
                return (
                  <line
                    key={`${n.id}>${m.id}`}
                    x1={a.x}
                    y1={a.y}
                    x2={b.x}
                    y2={b.y}
                    stroke={done ? "#d97706" : live ? "#f59e0b" : "#d4d4d8"}
                    strokeWidth={done || live ? 3 : 2}
                    strokeDasharray={done ? undefined : "4 6"}
                    strokeLinecap="round"
                  />
                );
              }),
            )}
          </svg>
          {map.nodes.map((n) => {
            const { x, y } = pos(n);
            const style = KIND_STYLE[n.kind];
            const isHere = n.id === state.position;
            const canGo = !readOnly && reachable.has(n.id);
            const was = visited.has(n.id);
            const size = n.kind === "boss" ? 60 : 42;
            const info = NODE_INFO[n.kind];
            return (
              <Tooltip key={n.id} side="right" content={<KeywordBox keyword={info} />}>
                <button
                  type="button"
                  aria-label={info.name}
                  disabled={!canGo}
                  onClick={() => canGo && dispatch({ type: "chooseNode", nodeId: n.id })}
                  style={{ left: x, top: y, width: size, height: size }}
                  className={`absolute flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 transition
                    ${style.bg} ${style.ring} ${style.text}
                    ${canGo ? "cursor-pointer !border-amber-500 shadow-lg shadow-amber-300/60 ring-4 ring-amber-400/80 hover:scale-110 fx-pulse" : ""}
                    ${isHere ? "scale-110 border-zinc-900 ring-4 ring-zinc-900/20" : ""}
                    ${was && !isHere ? "opacity-80 saturate-50" : ""}
                    ${!canGo && !was && !isHere ? "opacity-70" : ""}`}
                >
                  <NodeIcon kind={n.kind} className={n.kind === "boss" ? "h-8 w-8" : "h-5 w-5"} />
                </button>
              </Tooltip>
            );
          })}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-center gap-4 border-t border-zinc-200 bg-white px-4 py-2 text-xs text-zinc-600">
        {LEGEND.map((k) => (
          <span key={k} className="flex items-center gap-1">
            <span className={`flex h-5 w-5 items-center justify-center rounded-full border ${KIND_STYLE[k].bg} ${KIND_STYLE[k].ring} ${KIND_STYLE[k].text}`}>
              <NodeIcon kind={k} className="h-3 w-3" />
            </span>
            {NODE_INFO[k].name}
          </span>
        ))}
      </div>
    </div>
  );
}
