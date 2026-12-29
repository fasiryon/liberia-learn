// Physics of the lifting lever (Grade 9 Engineering, unit 3: design a lifting system with measured efficiency).
// Pure and deterministic. The picture is drawn from the same tilt that gives the distances, so they always agree.
import type { ExplanationLine, SimulationModel, SimulationOutput } from "../fidelity/types";

/** Model numbers, in metres, newtons and kilograms. */
export const GRAVITY = 9.8;
export const BEAM_LENGTH = 3;
/** Height of the turning point, and of the beam's short end while the ring rests on the ground. */
export const PIVOT_HEIGHT = 1.1;
export const REST_END_HEIGHT = 1;
/** The handle stops here: lower than this a person cannot push safely. */
export const LOWEST_HANDLE = 0.5;
/** Rubbing at the turning point, as the distance (m) it adds to the ring's side of the beam. */
export const RUB = { log: 0.05, pin: 0.01 } as const;
/** One person cannot push down with more than about their own weight. */
export const MAX_PUSH = 700;
/** A concrete ring 0.80 m across, wall 7 cm: its height follows from its mass (2,400 kg per cubic metre). */
export const RING = { outer: 0.4, inner: 0.33 } as const;
export const ringHeight = (kg: number) => kg / (2400 * Math.PI * (RING.outer ** 2 - RING.inner ** 2));

export const DESIGN = { lift: 0.2, push: 420, efficiency: 0.9, kg: 160 } as const;
const round = (value: number) => Math.round(value * 1e4) / 1e4;

/** The smallest steady push that raises the ring, from turning effects about the pivot. */
export function pushNeeded(kg: number, loadArm: number, pin: boolean): number {
  const rub = pin ? RUB.pin : RUB.log;
  return kg * GRAVITY * (loadArm + rub) / (BEAM_LENGTH - loadArm - rub);
}
/** Beam angle (radians; positive when the handle is up) with the ring on the ground, and with the handle fully down. */
export const restTilt = (loadArm: number) => Math.asin((PIVOT_HEIGHT - REST_END_HEIGHT) / loadArm);
export const raisedTilt = (loadArm: number) => -Math.asin((PIVOT_HEIGHT - LOWEST_HANDLE) / (BEAM_LENGTH - loadArm));

const cm = (metres: number) => `${Math.round(metres * 100)} cm`;
const newtons = (value: number) => `${Math.round(value).toLocaleString("en-US")} N`;

function explain(q: Record<string, number>, pin: boolean): ExplanationLine[] {
  const lines: ExplanationLine[] = [q.raised === 1
    ? { id: "raised", text: `The ring is up ${cm(q.lift)}. Your ${newtons(q.push)} push raised a weight of ${newtons(q.weight)}.` }
    : { id: "not-raised", text: q.push === 0 ? "Nobody is pushing, so the ring rests on the ground." : `The ring has not moved. Your push holds up ${newtons(q.ringPull)} of its ${newtons(q.weight)}, and the ground holds the rest.` }];
  if (q.raised === 1) lines.push(
    { id: "distance-trade", text: `Your hand moved ${cm(q.handMove)} to raise the ring ${cm(q.lift)}. For the same rise of the ring, a longer effort arm compared with the load arm means your hand travels farther.` },
    { id: "efficiency", text: `Work you put in: ${newtons(q.push)} × ${q.handMove.toFixed(4)} m ≈ ${Math.round(q.workIn)} J. Useful work: ${newtons(q.weight)} × ${q.lift.toFixed(4)} m ≈ ${Math.round(q.workOut)} J. Efficiency = useful work ÷ work you put in ≈ ${Math.round(q.efficiency * 100)}%. The distances are straight up and down, and the results are rounded.` },
    { id: "lost-work", text: "The rest of the work warms the pivot by rubbing, or only makes the beam swing faster when you push harder than you need to." });
  lines.push(
    { id: "arms", text: `The ring is ${q.loadArm.toFixed(1)} m from the pivot and your hands are ${q.pushArm.toFixed(1)} m from it. That makes your hands ${q.armRatio.toFixed(1)} times as far away.` },
    { id: "turning-effect", text: "Turning effect is the force times the perpendicular distance from the pivot to the line of the force. For a straight downward push, use the horizontal distance. The ring rises when your turning effect is bigger than the ring's and the rubbing together." },
    { id: "pivot-kind", text: pin ? "The greased steel pin turns easily, so little work is lost at the pivot." : "The rough log rubs against the beam, so some of your push is lost at the pivot." },
    { id: "model-limits", text: "In this model the beam is light and does not bend, and you push straight down." });
  return lines;
}

export function evaluateLever(variables: Readonly<Record<string, number>>): SimulationOutput {
  const kg = variables.load ?? 160, loadArm = variables.pivot ?? 1.2, push = variables.push ?? 0, pin = variables.pin === 1;
  const pushArm = BEAM_LENGTH - loadArm, weight = kg * GRAVITY, rub = pin ? RUB.pin : RUB.log;
  const raised = push > 0 && push >= pushNeeded(kg, loadArm, pin);
  const rest = restTilt(loadArm), tilt = raised ? raisedTilt(loadArm) : rest;
  const travel = Math.sin(rest) - Math.sin(tilt);
  const lift = round(loadArm * travel), handMove = round(pushArm * travel);
  const workIn = push * handMove, workOut = weight * lift, efficiency = raised ? round(workOut / workIn) : 0;
  const quantities: Record<string, number> = {
    loadKg: kg, weight: round(weight), push, loadArm: round(loadArm), pushArm: round(pushArm), armRatio: round(pushArm / loadArm), pin: pin ? 1 : 0,
    raised: raised ? 1 : 0, lift, liftCm: round(lift * 100), handMove, handMoveCm: round(handMove * 100), workIn: round(workIn), workOut: round(workOut), efficiency, efficiencyPercent: round(efficiency * 100),
    tilt, ringPull: round(raised ? weight : Math.min(weight, push * (pushArm - rub) / (loadArm + rub))),
    heavyMet: raised && kg >= 240 && push <= 400 ? 1 : 0,
    highMet: raised && lift >= 0.4 ? 1 : 0,
    designMet: raised && kg === DESIGN.kg && lift >= DESIGN.lift && push <= DESIGN.push && efficiency >= DESIGN.efficiency ? 1 : 0,
  };
  return { quantities, flows: {}, componentStates: { "pivot-log": { alpha: pin ? 0 : 1 }, "pivot-pin": { alpha: pin ? 1 : 0 } }, explanation: explain(quantities, pin) };
}

export const liftingLeverModel: SimulationModel = { id: "lifting-lever-moments", version: "1.0.0", kind: "equation", evaluate: ({ variables }) => evaluateLever(variables) };
