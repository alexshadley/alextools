// Tiny external store for the current run, persisted to localStorage.
// Used with useSyncExternalStore so server render and hydration agree.

import { SAVE_VERSION, type GameState } from "../game";

const SAVE_KEY = "arborcade-save";
export const LOADING = "loading" as const;
type Snapshot = GameState | null | typeof LOADING;

let cached: Snapshot = LOADING;
const listeners = new Set<() => void>();

function load(): GameState | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GameState;
    // Saves from older rule sets have a different shape; start fresh.
    if (parsed.version !== SAVE_VERSION) {
      localStorage.removeItem(SAVE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function getSnapshot(): Snapshot {
  if (cached === LOADING) cached = load();
  return cached;
}

export function getServerSnapshot(): Snapshot {
  return LOADING;
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setGame(next: GameState | null) {
  cached = next;
  try {
    if (next) localStorage.setItem(SAVE_KEY, JSON.stringify(next));
    else localStorage.removeItem(SAVE_KEY);
  } catch {
    // ignore storage failures
  }
  for (const l of listeners) l();
}
