import type { InteractiveLabDefinition, LabAction, LabSessionCheckpoint } from "./types";
import { isFidelityAction, isValidFidelityState } from "./fidelity/engine";

export function initializeLab<S>(definition: InteractiveLabDefinition<S>): S { return structuredClone(definition.initialState); }

export function acceptLabAction<S>(definition: InteractiveLabDefinition<S>, state: S, action: LabAction): { ok: true; state: S } | { ok: false; reason: string } {
  if (!action || typeof action !== "object" || typeof action.type !== "string") return { ok: false, reason: "Action is malformed." };
  if (isFidelityAction(action) && !definition.fidelity) return { ok: false, reason: "This lab has no high-fidelity layer." };
  const result = definition.validateAction(state, action);
  if (!result.ok) return { ok: false, reason: result.reason ?? "Action is not allowed." };
  return { ok: true, state: definition.transition(state, action) };
}

/** `updatedAt` is also the revision the next save must name, so it always moves on from the save before it, even when the clock does not. */
export function checkpointSession(input: Omit<LabSessionCheckpoint, "updatedAt">, previous: string | null = null): LabSessionCheckpoint {
  const before = previous === null ? NaN : Date.parse(previous), now = Date.now();
  return { ...input, updatedAt: new Date(before >= now ? before + 1 : now).toISOString() };
}

export function restoreSession(raw: unknown, definition: InteractiveLabDefinition): LabSessionCheckpoint | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Partial<LabSessionCheckpoint>;
  if (value.labId !== definition.id || value.labVersion !== definition.version || !value.state || !Array.isArray(value.completedChecks)) return null;
  if (definition.fidelity && !isValidFidelityState(definition.fidelity, value.state.fidelity)) return null;
  return value as LabSessionCheckpoint;
}

/** The saved work of one session row. It names its own pupil, school and session, and is not read when any of them differs from the row. */
export function restoreOwnSession(row: Readonly<{ id: string; studentId: string; schoolId: string; observations: unknown }>, definition: InteractiveLabDefinition): LabSessionCheckpoint | null {
  const saved = restoreSession(row.observations, definition);
  return saved && saved.sessionId === row.id && saved.learnerId === row.studentId && saved.tenantId === row.schoolId ? saved : null;
}
