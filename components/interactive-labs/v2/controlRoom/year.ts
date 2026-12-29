import { asksTooMuch, FACTORY_MW, PERIODS, powerFor, round1, stationAt, stopReport, TANK_MW, yearReport } from "@/lib/interactive-labs/v2/definitions/controlRoomModel";
import { DESIGN_FLOW_PER_UNIT, HOMES_BLOCK_MW, HOSPITAL_MW, SHOPS_BLOCK_MW } from "@/lib/interactive-labs/v2/definitions/hydropowerModel";
import type { FidelityState, StoppedTurn } from "@/lib/interactive-labs/v2/fidelity/types";
import type { Moment } from "./moment";
import type { ValleyState } from "./valley";

export const MONTHS = ["May, Jun", "Jul, Aug", "Sep, Oct", "Nov, Dec", "Jan, Feb", "Mar, Apr"];
export const COST = { hospital: HOSPITAL_MW, homes: HOMES_BLOCK_MW, markets: SHOPS_BLOCK_MW, factory: FACTORY_MW, tank: TANK_MW };
const RAIN = [0.55, 1, 0.6, 0, 0, 0];
type Plan = Readonly<Record<string, number>>;
const several = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The two months on screen: a turn that was just played, or the one being planned. */
export function onScreen(state: FidelityState, moment: Moment) {
  const played = state.turns?.played ?? [], turn = Math.min(moment.shown ?? played.length, PERIODS.length - 1), plan: Plan = (moment.shown === null ? null : played[moment.shown]) ?? played[turn] ?? state.variables;
  const station = stationAt(played, Math.min(turn, played.length)), power = powerFor(turn, plan, station.machine3);
  return { turn, plan, station, power, finished: moment.shown === null && played.length >= PERIODS.length };
}
export type OnScreen = ReturnType<typeof onScreen>;

/** What the valley shows for these months. */
export function valleyPicture({ turn, plan, power }: Pick<OnScreen, "turn" | "plan" | "power">, dark: boolean): { state: ValleyState; on: Record<string, boolean> } {
  const flow = power.period.flow, out = power.units === 3 ? 2 : -1, spill = flow - power.usedFlow;
  const run = [0, 1, 2, 3].map((i) => i !== out && power.usedFlow > (out === 2 && i === 3 ? 2 : i) * DESIGN_FLOW_PER_UNIT + 1 ? 1 : 0);
  return {
    state: { flow, out, run, dark: dark ? 1 : 0, dry: turn > 2 ? 1 : 0, rain: RAIN[turn], spill: dark ? 1 : spill > 1 ? Math.min(1, 0.12 + spill / 260) : 0 },
    on: { hosp: plan.hospital === 1, fact: plan.factory === 1, ...Object.fromEntries([0, 1, 2, 3].flatMap((i) => [[`h${i}`, i < plan.homes], [`s${i}`, i < plan.markets]])) },
  };
}

/** The picture in words, for a pupil who cannot see it. */
export function pictureInWords(shown: OnScreen, dark: boolean): string {
  const { state } = valleyPicture(shown, dark), p = shown.plan;
  if (dark) return "Mount Coffee power station and the city. All lights are out.";
  return `Mount Coffee power station and the city in ${shown.power.period.months}. ${p.homes} of 4 neighbourhoods, ${p.markets} of 4 markets, hospital ${p.hospital ? "on" : "off"}, factory ${p.factory ? "on" : "off"}. ${several(state.run.filter(Boolean).length, "machine")} turning.`;
}

/** What the pupil said would happen, beside what did. Never a mark. */
export function saidAndSeen(prediction: number, tripped: boolean): string {
  const seen = tripped ? "it was too little" : "it was enough";
  return prediction === 1 ? `You said it would be enough, ${tripped ? "but" : "and"} ${seen}.` : prediction === 2 ? `You said it would be too little, ${tripped ? "and" : "but"} ${seen}.` : `You were not sure: ${seen}.`;
}

/** The river's part, worked out in full with units, shown only after the months have run. */
export function worked(row: { river: number; units: number; usedFlow: number; period: { flow: number } }, estimate: number): string {
  const limit = row.usedFlow < row.period.flow - 1e-9 ? `${row.units} machines can use only ${round1(row.usedFlow)} of the river's ${row.period.flow} m³ a second` : `The machines can use all ${row.period.flow} m³ a second`;
  return `${limit}. ${round1(row.usedFlow)} ÷ ${DESIGN_FLOW_PER_UNIT} × 22 = about ${round1(row.river)} MW from the river.${estimate >= 0 ? ` You wrote ${estimate} MW.` : ""}`;
}

/** A plan that asked too much: nothing was delivered. */
export function stopStory(played: readonly Plan[], stop: StoppedTurn): { bad: boolean; title: string; text: string } {
  const row = stopReport(played, [stop])[0], fuel = row.planned.fuel || row.planned.repair ? " No fuel was burned and no repair was made." : "";
  return { bad: true, title: "Everything went dark", text: `The city asked for ${row.neededMW} MW and the station could give ${row.availableMW} MW, so it shut down to protect its machines. Nobody got power${row.asked.hospital ? ", not even the hospital" : ""}.${fuel} Your plan is still here: change it and run these months again.` };
}

/** What two months led to. */
export function whatHappened(played: readonly Plan[], turn: number): { bad: boolean; title: string; text: string } {
  const row = yearReport(played)[turn], notes: string[] = [], spare = round1(row.availableMW - row.neededMW);
  const { hospital, homes, markets, factory } = row.served;
  if (!hospital) notes.push("The hospital had no power for two months.");
  const dark = [homes < 4 && several(4 - homes, "neighbourhood"), markets < 4 && several(4 - markets, "market")].filter(Boolean).join(" and ");
  if (dark) notes.push(`${dark} stayed dark${factory ? "" : ", and the factory was shut"}.`); else if (!factory) notes.push("Every home and market had light. The factory was shut."); else if (hospital) notes.push("Everyone had light.");
  if (spare >= 4) notes.push(`${spare} MW of power went unused. It cannot be kept for later.`);
  if (row.repairMade) notes.push("Machine 3 is repaired.");
  if (row.fuelBurned && turn < 3) notes.push(`You burned ${several(row.fuelBurned, "tank")} of fuel while the river was high.`);
  return { bad: !hospital, title: row.months, text: notes.join(" ") };
}

/** News at the start of a turn: the worn machine breaks, or runs again. */
export function newsAt(played: readonly Plan[], turn: number): { bad: boolean; title: string; text: string } | null {
  if (turn === 0 || turn >= PERIODS.length) return null;
  const now = stationAt(played, turn).machine3, before = stationAt(played, turn - 1).machine3, lost = stationAt(played, turn).fuelLost;
  if (now === "broken" && before !== "broken") return { bad: true, title: "Machine 3 has broken down", text: `It was worn, and it ran through the flood without a repair. It will be out for four months. The urgent parts used up the money for ${several(lost, "tank")} of fuel.` };
  if (before === "broken" && now === "good") return { bad: false, title: "Machine 3 works again", text: "But the river is now so low that it feeds less than one machine." };
  return null;
}

/** Invented for this lab, and it says so. The simulation never measures solar power. */
export const SOLAR_CARD = "For this model city, imagine that solar panels give more power on clear dry-season days. They cost money to install and use no fuel. At night the city needs stored energy or another source. These are assumptions for this exercise.";

/** The flood months in numbers, kept in the report so that a written answer needs no memory of an earlier screen. */
export function floodNumbers(played: readonly Plan[]): string | null {
  const plan = played[1]; if (!plan) return null;
  const { period, units, usedFlow } = powerFor(1, plan, stationAt(played, 1).machine3), left = round1(period.flow - usedFlow);
  return `In ${period.months} the river brought ${period.flow} m³ of water a second. ${units} machines were ready. One machine can use ${DESIGN_FLOW_PER_UNIT} m³ a second, so together they used ${round1(usedFlow)}. ${left} m³ a second went past them.`;
}

/** The year in a few plain sentences. No score. */
export function yearFacts(played: readonly Plan[], stops: number): string[] {
  const rows = yearReport(played), darkMonths = rows.filter((row) => !row.served.hospital).length * 2, repaired = rows.findIndex((row) => row.repairMade), fuel = (from: number, to: number) => rows.slice(from, to).reduce((sum, row) => sum + row.fuelBurned, 0);
  return [
    darkMonths ? `You left the hospital off for ${darkMonths} months.` : "In every pair of months you finished, the hospital had power.",
    stops ? `The station shut down ${stops === 1 ? "once" : `${stops} times`} because the city asked for too much. Each time nobody got power, the hospital too.` : "The station never shut down.",
    repaired >= 0 ? `Machine 3 was repaired in ${rows[repaired].months}${repaired === 0 ? ", when the river had water for only three machines anyway" : ""}.` : rows.some((row) => row.machine3Broken) ? "Machine 3 broke down in September because it was not repaired in time." : "Machine 3 was never repaired.",
    `Fuel used in the dry season: ${several(fuel(4, 6), "tank")}. Used before that: ${fuel(0, 4)}.`,
  ];
}

/** What the pupil is asked to think about before each run. Two of the six turns ask for written working; it is never required. */
export function guide(turn: number, units: number): { title: string; text: string; working: boolean } {
  if (turn === 0) return { title: "How the station makes power", working: false, text: `Each machine takes up to ${DESIGN_FLOW_PER_UNIT} m³ of water a second and then makes 22 MW. Example: 303 ÷ ${DESIGN_FLOW_PER_UNIT} × 22 = about 62 MW from the river. One tank of fuel adds 4 MW, so the total is about 66 MW.` };
  if (turn === 1) return { title: "Your turn to work it out", working: true, text: `How much can the river give now? Power is 22 MW × (river flow ÷ ${DESIGN_FLOW_PER_UNIT}), but never more than 22 MW × the machines that can run. ${units} can run.` };
  if (turn === 2) return { title: "Think first", working: false, text: "What limits your power now: the river, or the machines? What has changed since July?" };
  if (turn === 3) return { title: "Think first", working: false, text: "What limits your power now: the river, or the machines? Look at the river below the picture." };
  if (turn === 4) return { title: "Work it out alone", working: true, text: "The river is at its lowest. How much power can it give before you burn any fuel?" };
  return { title: "The same river as last time", working: false, text: "Would you share the power differently now? Compare with January and February, and think about another source." };
}
