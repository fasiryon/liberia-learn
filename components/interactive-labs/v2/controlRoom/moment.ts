import { useSyncExternalStore } from "react";

/**
 * What the pupil is looking at right now, shared by the scene and the panel. It is only for showing: the year itself is in the
 * lab's state and was already saved when the button was pressed. `shown` is a turn that has been played and is still on screen.
 */
export type Moment = Readonly<{ phase: "plan" | "running" | "done" | "dark"; shown: number | null }>;
const PLAN: Moment = Object.freeze({ phase: "plan", shown: null });
let now: Moment = PLAN;
const listeners = new Set<() => void>();
export function setMoment(next: Moment | null) { now = next ?? PLAN; listeners.forEach((listener) => listener()); }
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const useMoment = () => useSyncExternalStore(subscribe, () => now, () => PLAN);
