// Parts that beat (a heart, a pump): the simulation gives the rate, and each part squeezes in its own window of a beat.
import { extensions, type EngineExtensions } from "./extensions";
import { addVec3, multiply, transformPoint } from "./math";

/** The squeeze centre travels with the part when the object is taken apart. */
const pulseOf: EngineExtensions["pulseOf"] = (spec, componentId, quantities, root, shift) => {
  const pulse = spec.pulses?.find((candidate) => candidate.componentIds.includes(componentId)), perMinute = pulse ? quantities[pulse.perMinuteQuantityId] ?? 0 : 0;
  return pulse && perMinute > 0 ? { centre: transformPoint(root, addVec3(pulse.centre, shift)), amount: pulse.amount, window: pulse.window, hz: perMinute / 60 } : undefined;
};

/** Scale about the squeeze centre: nothing outside the beat's window, a smooth in and out inside it. */
const pulseMatrix: EngineExtensions["pulseMatrix"] = (pulse, base, timeSeconds) => {
  const [start, end] = pulse.window, phase = (Math.max(0, timeSeconds) * pulse.hz) % 1;
  if (phase <= start || phase >= end) return base;
  const s = 1 + pulse.amount * Math.sin(Math.PI * (phase - start) / (end - start)), [x, y, z] = pulse.centre;
  return multiply([s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, x * (1 - s), y * (1 - s), z * (1 - s), 1], base);
};

export const withPulses = () => { Object.assign(extensions, { pulseOf, pulseMatrix }); };
