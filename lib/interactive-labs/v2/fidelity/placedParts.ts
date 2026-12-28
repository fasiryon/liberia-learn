// RX-007: parts the model places (a beam on a pivot the pupil can move). The named quantities ease on screen and the
// lab turns them into transforms, so a rigid part stays rigid in every frame. Display only: checks read the model.
import { extensions, type EngineExtensions } from "./extensions";
import { approach } from "./presentation";
import type { FidelityState, HighFidelitySpec } from "./types";

/** The model quantities the placed parts are drawn from, once everything has come to rest. */
function restingValues(spec: HighFidelitySpec, state: FidelityState): Record<string, number> {
  const quantities = spec.simulation?.evaluate({ variables: state.variables, placements: state.placements }).quantities ?? {};
  return Object.fromEntries((spec.stateMotion?.quantityIds ?? []).map((id) => [id, quantities[id]]));
}

const easeShown: EngineExtensions["easeShown"] = (spec, displayed, target, dt, reducedMotion) => {
  const goal = restingValues(spec, target), from = displayed.shown?.values ?? restingValues(spec, displayed);
  const values = Object.fromEntries(Object.entries(goal).map(([id, value]) => [id, approach(from[id] ?? value, value, dt, 5, reducedMotion)]));
  return { values, settled: Object.entries(goal).every(([id, value]) => values[id] === value) };
};

const placeParts: EngineExtensions["placeParts"] = (motion, display, quantities) => {
  const placed = motion.place(display.shown?.values ?? quantities);
  for (const part of Object.values(placed)) for (const vector of [part.position, part.rotation, part.scale]) if (vector?.some((v) => !Number.isFinite(v) || Math.abs(v) > 1000)) throw new Error("state_motion_invalid");
  return placed;
};

export const withPlacedParts = () => { Object.assign(extensions, { easeShown, placeParts }); };
