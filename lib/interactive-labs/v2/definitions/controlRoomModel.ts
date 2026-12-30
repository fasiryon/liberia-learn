// Mount Coffee Control Room: one year at the station, in six turns of two months. Pure and deterministic.
// Real: four Francis units of 22 MW, about 107.5 m³/s each at full load, 23.1 m of head, and no storage between seasons.
// Made up for the lab, and the lab says so: what the city needs, the fuel, the worn machine and the price of an urgent repair.
import type { SimulationModel, StoppedTurn } from "../fidelity/types";
import { DESIGN_FLOW_PER_UNIT, HOMES_BLOCK_MW, HOSPITAL_MW, SHOPS_BLOCK_MW, UNIT_COUNT, UNIT_RATING_MW } from "./hydropowerModel";

export const PERIODS = Object.freeze([
  { months: "May and June", flow: 303, weather: "The rains are starting." },
  { months: "July and August", flow: 557, weather: "Heavy rain. The river is in flood." },
  { months: "September and October", flow: 430, weather: "The river is still full." },
  { months: "November and December", flow: 176, weather: "The rains have stopped. The river is falling." },
  { months: "January and February", flow: 49, weather: "Dry season. The river is very low." },
  { months: "March and April", flow: 49, weather: "Still dry. The rains come back in May." },
]);
export const FACTORY_MW = 12, FUEL_TANKS = 8, TANK_MW = 4, MAX_TANKS_PER_TURN = 4, URGENT_REPAIR_TANKS = 4;
/** The worn machine fails at the start of this turn unless it was repaired, and runs again from the start of the other. */
const BREAKS_AT = 2, RUNS_AGAIN_AT = 4;

export type Plan = Readonly<{ hospital: number; homes: number; markets: number; factory: number; fuel: number; repair: number; estimate?: number }>;
/** Tells a real shortage from the last digits of a sum. Every place that says "too much" uses this, never the rounded numbers. */
export const asksTooMuch = (neededMW: number, availableMW: number) => neededMW > availableMW + 1e-9;
export type Machine3 = "worn" | "good" | "broken";
type Variables = Readonly<Record<string, number>>;
export const round1 = (value: number) => Math.round(value * 10) / 10;

/** What earlier turns left behind for turn `turn` (0 to 5; 6 is after the year). */
export function stationAt(played: readonly Variables[], turn = played.length): { fuel: number; machine3: Machine3; fuelLost: number } {
  let fuel = FUEL_TANKS, machine3: Machine3 = "worn", fuelLost = 0;
  for (let t = 0; t <= turn; t++) {
    if (t === BREAKS_AT && machine3 === "worn") { machine3 = "broken"; fuelLost = Math.min(URGENT_REPAIR_TANKS, fuel); fuel -= fuelLost; }
    if (t === RUNS_AGAIN_AT && machine3 === "broken") machine3 = "good";
    if (t === turn) break;
    fuel -= played[t].fuel; if (played[t].repair === 1) machine3 = "good";
  }
  return { fuel, machine3, fuelLost };
}

export function powerFor(turn: number, plan: Variables, machine3: Machine3) {
  const period = PERIODS[Math.min(turn, PERIODS.length - 1)], units = plan.repair === 1 || machine3 === "broken" ? UNIT_COUNT - 1 : UNIT_COUNT;
  const usedFlow = Math.min(period.flow, units * DESIGN_FLOW_PER_UNIT), river = UNIT_RATING_MW * usedFlow / DESIGN_FLOW_PER_UNIT;
  const needed = HOSPITAL_MW * plan.hospital + HOMES_BLOCK_MW * plan.homes + SHOPS_BLOCK_MW * plan.markets + FACTORY_MW * plan.factory;
  return { period, units, usedFlow, river, available: river + TANK_MW * plan.fuel, needed };
}

/** Fuel that is not there and a repair that cannot be done are not plans. */
export function planAllowed(plan: Variables, played: readonly Variables[] = []): { ok: true } | { ok: false; reason: string } {
  if (played.length >= PERIODS.length) return plan.fuel === 0 && plan.repair === 0 ? { ok: true } : { ok: false, reason: "year_finished" };
  const { fuel, machine3 } = stationAt(played);
  if (plan.fuel > fuel) return { ok: false, reason: "fuel_not_left" };
  if (plan.repair === 1 && machine3 !== "worn") return { ok: false, reason: "machine_not_worn" };
  return { ok: true };
}

/** What a tap on a place in the picture changes: a lit block goes off with those after it, a dark one lights up to there. */
export function tapPlace(place: "hospital" | "homes" | "markets" | "factory", index: number, plan: Variables): { variableId: string; value: number } {
  const now = plan[place]; return { variableId: place, value: place === "hospital" || place === "factory" ? 1 - now : index < now ? index : index + 1 };
}

export const NEXT_TURN = Object.freeze({ fuel: 0, repair: 0 });

export const controlRoomModel: SimulationModel = {
  id: "mount-coffee-control-room", version: "1.0.0", kind: "deterministic-rules",
  evaluate: ({ variables, turns = [] }) => {
    const turn = turns.length, { fuel, machine3, fuelLost } = stationAt(turns), p = powerFor(turn, variables, machine3), over = asksTooMuch(p.needed, p.available) ? 1 : 0;
    return {
      quantities: {
        turn, finished: turn >= PERIODS.length ? 1 : 0, riverFlow: p.period.flow, usedFlow: p.usedFlow, unitsReady: p.units, unitsRunning: Math.min(p.units, Math.ceil(p.usedFlow / DESIGN_FLOW_PER_UNIT - 1e-9)),
        riverMW: round1(p.river), availableMW: round1(p.available), neededMW: p.needed, spareMW: round1(Math.max(0, p.available - p.needed)), spilledFlow: p.period.flow - p.usedFlow,
        overload: turn >= PERIODS.length ? 0 : over, fuelLeft: fuel, fuelLost, machine3Broken: machine3 === "broken" ? 1 : 0, machine3Worn: machine3 === "worn" ? 1 : 0,
      },
      flows: {}, componentStates: {}, explanation: [{ id: "weather", text: `${p.period.months}. ${p.period.weather}` }],
    };
  },
};

/** Everything in the city, switched on. */
const WHOLE_CITY_MW = HOSPITAL_MW + 4 * (HOMES_BLOCK_MW + SHOPS_BLOCK_MW) + FACTORY_MW;
/** What was asked for, what was delivered, and what was left off, as three separate things. A stop delivers nothing to anybody. */
function rowFor(played: readonly Variables[], turn: number, plan: Variables) {
  const { machine3 } = stationAt(played, turn), p = powerFor(turn, plan, machine3), tripped = asksTooMuch(p.needed, p.available);
  const asked = { hospital: plan.hospital === 1, homes: plan.homes, markets: plan.markets, factory: plan.factory === 1 };
  return {
    turn, months: p.period.months, riverMW: round1(p.river), availableMW: round1(p.available), neededMW: p.needed, asked, tripped,
    served: tripped ? { hospital: false, homes: 0, markets: 0, factory: false } : asked, deliveredMW: tripped ? 0 : p.needed, notServedMW: tripped ? p.needed : 0, leftOffMW: WHOLE_CITY_MW - p.needed,
    // What the plan asked of the station, and what happened. Months that never ran burn nothing and repair nothing.
    planned: { fuel: plan.fuel, repair: plan.repair === 1 }, fuelBurned: tripped ? 0 : plan.fuel, repairMade: !tripped && plan.repair === 1, machine3Broken: machine3 === "broken", prediction: plan.prediction ?? 0, estimate: plan.estimate ?? null,
  };
}
export type YearRow = ReturnType<typeof rowFor>;
/** The finished months, worked out again from the plans and never stored. */
export const yearReport = (played: readonly Variables[]): YearRow[] => played.map((plan, turn) => rowFor(played, turn, plan));
/** The plans that stopped the station, each beside the months it was meant for. */
export const stopReport = (played: readonly Variables[], stopped: readonly StoppedTurn[]): YearRow[] => stopped.map((stop) => rowFor(played, stop.turn, stop.plan));
