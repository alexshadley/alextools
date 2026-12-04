
// Presentation layer between the pure engine and the React UI.
//
// The real game state lives in the save store and advances instantly when the
// player acts. This hook keeps a *display* state that lags behind: the events
// returned by `advanceGameWithEvents` are replayed one at a time, each one
// patching the display copy and triggering a visual effect, so the player can
// follow what happened. Once a batch of events is done the display snaps to
// the exact real state, so any divergence is self-correcting.

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  advanceGameWithEvents,
  createGame,
  getCardDef,
  IllegalActionError,
  isDebuff,
  TRAINER_ID,
  type CombatState,
  type Combatant,
  type GameEvent,
  type GameState,
  type PlayerAction,
  type StatusId,
} from "../game";
import { MAX_LOG } from "../game/types";
import { getSnapshot, LOADING, setGame, subscribe, getServerSnapshot } from "./saveStore";
import { STATUS_INFO } from "./glossary";

export type FloaterKind =
  | "damage"
  | "blocked"
  | "block"
  | "heal"
  | "buff"
  | "debuff"
  | "energy"
  | "super"
  | "resist";

export interface Floater {
  id: number;
  who: string;
  text: string;
  kind: FloaterKind;
}

export type AnimKind = "shake" | "lungeLeft" | "lungeRight" | "buff" | "death" | "cast" | "enter";

export interface FlyingCard {
  id: number;
  defId: string;
  from: { x: number; y: number; w: number; h: number };
  to: { x: number; y: number };
}

export interface Fx {
  floaters: Floater[];
  /** Per-combatant CSS animation; `nonce` forces a restart on repeat. */
  anims: Record<string, { kind: AnimKind; nonce: number }>;
  flying: FlyingCard[];
  banner: string | null;
  /** True while events are still being replayed. */
  busy: boolean;
}

const EMPTY_FX: Fx = { floaters: [], anims: {}, flying: [], banner: null, busy: false };

/** Global speed multiplier for all delays. */
const SPEED = 1;
const ms = (n: number) => n * SPEED;

let nextId = 1;

interface Batch {
  events: GameEvent[];
  final: GameState;
}

function findUnit(c: CombatState | null, id: string): Combatant | undefined {
  if (!c) return undefined;
  return c.pets.find((p) => p.id === id) ?? c.monsters.find((m) => m.id === id);
}

export function useAnimatedGame() {
  const real = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const [displayState, setDisplay] = useState<GameState | null | typeof LOADING>(LOADING);
  const [fx, setFx] = useState<Fx>(EMPTY_FX);
  const [error, setError] = useState<string | null>(null);

  // Until the first action, the display simply mirrors the persisted state.
  const display = displayState === LOADING ? real : displayState;
  /** `undefined` until the display has diverged from the real state once. */
  const displayRef = useRef<GameState | null | undefined>(undefined);
  const queue = useRef<Batch[]>([]);
  const running = useRef(false);
  const timers = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const anchors = useRef(new Map<string, HTMLElement>());

  useEffect(() => {
    const t = timers.current;
    return () => {
      for (const id of t) clearTimeout(id);
    };
  }, []);

  const later = useCallback((fn: () => void, delay: number) => {
    const id = setTimeout(() => {
      timers.current.delete(id);
      fn();
    }, delay);
    timers.current.add(id);
  }, []);

  const patchFx = useCallback((f: (prev: Fx) => Fx) => setFx(f), []);

  /** Register the DOM element for a unit ("trainer", "m0", pet uid), a card ("card:c12") or a zone ("field"). */
  const registerAnchor = useCallback((key: string, el: HTMLElement | null) => {
    if (el) anchors.current.set(key, el);
    else anchors.current.delete(key);
  }, []);

  const addFloater = useCallback(
    (who: string, text: string, kind: FloaterKind) => {
      const id = nextId++;
      patchFx((p) => ({ ...p, floaters: [...p.floaters, { id, who, text, kind }] }));
      later(() => patchFx((p) => ({ ...p, floaters: p.floaters.filter((f) => f.id !== id) })), ms(1100));
    },
    [later, patchFx],
  );

  const animate = useCallback(
    (who: string, kind: AnimKind) => {
      patchFx((p) => ({ ...p, anims: { ...p.anims, [who]: { kind, nonce: nextId++ } } }));
    },
    [patchFx],
  );

  const showBanner = useCallback(
    (text: string, duration: number) => {
      patchFx((p) => ({ ...p, banner: text }));
      later(() => patchFx((p) => (p.banner === text ? { ...p, banner: null } : p)), ms(duration));
    },
    [later, patchFx],
  );

  const commit = useCallback((s: GameState) => {
    displayRef.current = s;
    setDisplay(s);
  }, []);

  /** Apply one event to the display state and fire its effect. Returns delay. */
  const applyEvent = useCallback(
    (ev: GameEvent, batch: Batch): number => {
      const cur = displayRef.current;
      if (!cur) return 0;
      const s = structuredClone(cur);
      const c = s.combat;
      const who = (id: string) => findUnit(c, id);

      switch (ev.type) {
        case "log":
          s.log.push(ev.text);
          if (s.log.length > MAX_LOG) s.log.splice(0, s.log.length - MAX_LOG);
          commit(s);
          return 0;

        case "cardPlayed": {
          if (!c) return 0;
          const def = getCardDef(ev.defId);
          const from = anchors.current.get(`card:${ev.cardUid}`)?.getBoundingClientRect();
          const toKey = ev.targetId ?? (ev.slot !== undefined ? "pets" : "field");
          const toRect = anchors.current.get(toKey)?.getBoundingClientRect();
          if (from) {
            const id = nextId++;
            const to = toRect
              ? { x: toRect.left + toRect.width / 2, y: toRect.top + toRect.height / 2 }
              : { x: window.innerWidth / 2, y: window.innerHeight / 2 };
            patchFx((p) => ({
              ...p,
              flying: [
                ...p.flying,
                { id, defId: ev.defId, from: { x: from.left, y: from.top, w: from.width, h: from.height }, to },
              ],
            }));
            later(() => patchFx((p) => ({ ...p, flying: p.flying.filter((f) => f.id !== id) })), ms(650));
          }
          c.hand = c.hand.filter((h) => h.uid !== ev.cardUid);
          c.energy = ev.energy;
          if (def.kind === "power") c.powers[def.id] = (c.powers[def.id] ?? 0) + 1;
          else if (def.kind !== "pet" && !def.exhaust) c.discardPile.push({ uid: ev.cardUid, defId: ev.defId });
          animate(TRAINER_ID, def.kind === "attack" ? "lungeRight" : "cast");
          commit(s);
          return ms(def.kind === "attack" ? 420 : 320);
        }

        case "petEnter": {
          if (!c) return 0;
          c.pets.splice(ev.slot, 0, structuredClone(ev.pet));
          animate(ev.pet.id, "enter");
          commit(s);
          return ms(380);
        }

        case "petFaint": {
          if (!c) return 0;
          const pet = c.pets.find((p) => p.id === ev.petId);
          if (pet) {
            pet.hp = 0;
            c.faintedPile.push({ uid: pet.cardUid, defId: pet.defId });
          }
          addFloater(ev.petId, "Fainted", "debuff");
          animate(ev.petId, "death");
          commit(s);
          // Remove the pet from the line once the animation has played.
          later(() => {
            const d = displayRef.current;
            if (!d?.combat) return;
            const n = structuredClone(d);
            n.combat!.pets = n.combat!.pets.filter((p) => p.id !== ev.petId);
            commit(n);
          }, ms(450));
          return ms(520);
        }

        case "petAttack": {
          animate(ev.petId, "lungeRight");
          commit(s);
          return ms(260);
        }

        case "hit": {
          const t = who(ev.targetId);
          if (t) {
            t.hp = ev.hp;
            t.block = ev.block;
          }
          if (ev.amount > 0) {
            addFloater(ev.targetId, `-${ev.amount}`, "damage");
            animate(ev.targetId, "shake");
          } else if (ev.blocked > 0) {
            addFloater(ev.targetId, "Blocked", "blocked");
          }
          if (ev.effectiveness === 2) addFloater(ev.targetId, "Super effective!", "super");
          else if (ev.effectiveness === 0.5) addFloater(ev.targetId, "Not very effective", "resist");
          commit(s);
          return ms(ev.indirect ? 260 : 320);
        }

        case "hpLoss": {
          const t = who(ev.who);
          if (t) t.hp = ev.hp;
          addFloater(ev.who, `-${ev.amount} HP`, "damage");
          commit(s);
          return ms(260);
        }

        case "lifeLost": {
          s.lives = ev.lives;
          addFloater(TRAINER_ID, "-1 life", "damage");
          animate(TRAINER_ID, "shake");
          showBanner(ev.reason === "emptyField" ? "Your field is empty: you lose a life!" : "You lose a life!", 800);
          commit(s);
          return ms(500);
        }

        case "heal": {
          const t = who(ev.who);
          if (t) {
            t.hp = ev.hp;
            t.maxHp = ev.maxHp;
          }
          addFloater(ev.who, ev.amount > 0 ? `+${ev.amount}` : "Max HP up", "heal");
          animate(ev.who, "buff");
          commit(s);
          return ms(260);
        }

        case "block": {
          const t = who(ev.who);
          if (t) t.block = ev.block;
          addFloater(ev.who, `+${ev.amount} Block`, "block");
          animate(ev.who, "buff");
          commit(s);
          return ms(260);
        }

        case "status": {
          const t = who(ev.who);
          if (t) setStatus(t, ev.status, ev.value);
          const name = STATUS_INFO[ev.status]?.name ?? ev.status;
          // Poison / burn ticking down is bookkeeping, not worth a floating number.
          const quiet = ev.amount < 0 && isDebuff(ev.status, 1) && ev.status !== "strength";
          if (!quiet) {
            const good = !isDebuff(ev.status, ev.amount);
            addFloater(ev.who, `${ev.amount > 0 ? "+" : ""}${ev.amount} ${name}`, good ? "buff" : "debuff");
            animate(ev.who, good ? "buff" : "shake");
          }
          commit(s);
          return quiet ? ms(80) : ms(300);
        }

        case "death": {
          const t = who(ev.who);
          if (t) t.hp = 0;
          animate(ev.who, "death");
          commit(s);
          return ms(450);
        }

        case "reposition": {
          if (c) {
            const byId = new Map<string, Combatant>();
            const line: Combatant[] = ev.side === "player" ? c.pets : c.monsters;
            for (const u of line) byId.set(u.id, u);
            const next = ev.order.map((id) => byId.get(id)).filter(Boolean) as Combatant[];
            if (ev.side === "player") c.pets = next as CombatState["pets"];
            else c.monsters = next as CombatState["monsters"];
          }
          commit(s);
          return ms(320);
        }

        case "returnToHand": {
          if (c) {
            const pet = c.pets.find((p) => p.id === ev.petId);
            c.pets = c.pets.filter((p) => p.id !== ev.petId);
            if (pet) {
              const inst = batch.final.combat?.hand.find((h) => h.uid === pet.cardUid);
              if (inst) c.hand.push(inst);
              else c.discardPile.push({ uid: pet.cardUid, defId: pet.defId });
            }
          }
          commit(s);
          return ms(320);
        }

        case "summon": {
          if (c) {
            c.monsters.push(structuredClone(ev.monster));
            animate(ev.monster.id, "enter");
          }
          commit(s);
          return ms(400);
        }

        case "evolve": {
          // Resolved after the fight; the reward screen presents it.
          const swap = (card: { uid: string; defId: string; evoProgress?: number }) => {
            if (card.uid === ev.cardUid) {
              card.defId = ev.toDefId;
              delete card.evoProgress;
            }
          };
          s.deck.forEach(swap);
          if (c) {
            for (const pile of [c.hand, c.drawPile, c.discardPile, c.exhaustPile, c.faintedPile])
              pile.forEach(swap);
          }
          commit(s);
          return 0;
        }

        case "evoProgress": {
          const card = s.deck.find((d) => d.uid === ev.cardUid);
          if (card) card.evoProgress = ev.progress;
          commit(s);
          return 0;
        }

        case "monsterMove": {
          const attack = ev.kind.startsWith("attack");
          animate(ev.monsterId, attack ? "lungeLeft" : "buff");
          commit(s);
          return ms(attack ? 420 : 320);
        }

        case "phase": {
          showBanner(ev.phase === "pets" ? "Your pets attack" : "Monsters act", 650);
          commit(s);
          return ms(450);
        }

        case "turnEnd": {
          if (c) {
            c.discardPile.push(...c.hand);
            c.hand = [];
          }
          commit(s);
          return ms(250);
        }

        case "turnStart": {
          if (c) {
            c.turn = ev.turn;
            c.energy = ev.energy;
            for (const p of c.pets) p.block = 0;
          }
          // A new combat reuses monster ids, so drop any lingering per-unit
          // effects (e.g. a death animation from the previous encounter).
          if (ev.turn === 1) patchFx((p) => ({ ...p, anims: {}, floaters: [], banner: null }));
          else showBanner("Your Turn", 900);
          commit(s);
          return ms(ev.turn === 1 ? 100 : 400);
        }

        case "draw": {
          if (c) {
            const finalHand = batch.final.combat?.hand ?? [];
            for (const uid of ev.cardUids) {
              const inst =
                c.drawPile.find((d) => d.uid === uid) ?? finalHand.find((h) => h.uid === uid);
              c.drawPile = c.drawPile.filter((d) => d.uid !== uid);
              if (inst && !c.hand.some((h) => h.uid === uid)) c.hand.push(inst);
            }
          }
          commit(s);
          return ms(260);
        }

        case "revive": {
          if (c) {
            c.faintedPile = c.faintedPile.filter((h) => h.uid !== ev.cardUid);
            // The pet card either lands in hand or walks straight back onto
            // the field, in which case a petEnter event follows.
            if (ev.toHand) {
              const inst = batch.final.combat?.hand.find((h) => h.uid === ev.cardUid);
              c.hand.push(inst ?? { uid: ev.cardUid, defId: ev.defId });
            }
          }
          showBanner(`${getCardDef(ev.defId).name} is back!`, 700);
          commit(s);
          return ms(380);
        }

        case "energy": {
          if (c) c.energy = ev.energy;
          addFloater(TRAINER_ID, `+${ev.amount} Energy`, "energy");
          commit(s);
          return ms(220);
        }

        case "exhaust": {
          if (c) {
            const inHand = c.hand.find((h) => h.uid === ev.cardUid);
            c.hand = c.hand.filter((h) => h.uid !== ev.cardUid);
            c.discardPile = c.discardPile.filter((h) => h.uid !== ev.cardUid);
            const inst = inHand ?? batch.final.combat?.exhaustPile.find((x) => x.uid === ev.cardUid);
            if (inst) c.exhaustPile.push(inst);
          }
          commit(s);
          return ms(160);
        }

        case "shuffle": {
          if (c) {
            c.drawPile = c.discardPile;
            c.discardPile = [];
          }
          commit(s);
          return ms(200);
        }

        default:
          return 0;
      }
    },
    [addFloater, animate, commit, later, patchFx, showBanner],
  );

  const pump = useCallback(function pump() {
    if (running.current) return;
    const batch = queue.current.shift();
    if (!batch) {
      patchFx((p) => (p.busy ? { ...p, busy: false } : p));
      return;
    }
    running.current = true;
    patchFx((p) => (p.busy ? p : { ...p, busy: true }));
    let i = 0;
    const step = () => {
      // Consume zero-delay events (log lines) synchronously.
      while (i < batch.events.length) {
        const delay = applyEvent(batch.events[i++], batch);
        if (delay > 0) {
          later(step, delay);
          return;
        }
      }
      commit(batch.final);
      running.current = false;
      pump();
    };
    step();
  }, [applyEvent, commit, later, patchFx]);

  const dispatch = useCallback(
    (action: PlayerAction) => {
      const prev = getSnapshot();
      if (!prev || prev === LOADING) return;
      if (displayRef.current === undefined) displayRef.current = prev;
      try {
        const { state, events } = advanceGameWithEvents(prev, action);
        setGame(state);
        setError(null);
        queue.current.push({ events, final: state });
        pump();
      } catch (err) {
        setError(err instanceof IllegalActionError ? err.message : String(err));
      }
    },
    [pump],
  );

  const reset = useCallback(
    (next: GameState | null) => {
      queue.current = [];
      running.current = false;
      for (const id of timers.current) clearTimeout(id);
      timers.current.clear();
      setFx(EMPTY_FX);
      setGame(next);
      commit(next as GameState);
      setError(null);
    },
    [commit],
  );

  const newGame = useCallback((seed: number) => reset(createGame(seed)), [reset]);
  const abandon = useCallback(() => reset(null), [reset]);

  return {
    /** Lagging state to render from. */
    display,
    /** Authoritative state. */
    real,
    fx,
    error,
    dispatch,
    newGame,
    abandon,
    registerAnchor,
  };
}

function setStatus(t: Combatant, status: StatusId, value: number) {
  if (value === 0 && status !== "strength") delete t.statuses[status];
  else t.statuses[status] = value;
}

export type { CombatState };
