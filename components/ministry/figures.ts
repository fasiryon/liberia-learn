export type District = { districtId: string; districtName: string; region: string | null; schoolCount: number; studentCount: number; scheduledWorkTotal: number; scheduledWorkDelivered: number; compliancePct: number | null };
export type Taught = { national: { scheduledWorkTotal: number; scheduledWorkDelivered: number; compliancePct: number | null }; byDistrict: District[] };
export const readableTaught = (body: any) => Array.isArray(body?.byDistrict) && !!body.national;

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
export const count = (number: number, one: string, many = `${one}s`) => `${number.toLocaleString("en-GB")} ${number === 1 ? one : many}`;
/** A missing number is said in words, never as 0. */
export const percent = (value: number | null | undefined, unknown = "No data yet") => (isNumber(value) ? `${Math.round(value * 10) / 10}%` : unknown);
export const plain = (value: number | null | undefined, unknown = "Not known") => (isNumber(value) ? value.toLocaleString("en-GB") : unknown);

/** How a district stands with the lessons that were due. Nothing planned is its own state and never a low one. */
export type Standing = "NOTHING_PLANNED" | "LOOK" | "SOME_MISSED" | "ON_TRACK";
export function standing(row: Pick<District, "scheduledWorkTotal" | "compliancePct">): Standing {
  if (!row.scheduledWorkTotal || row.compliancePct === null) return "NOTHING_PLANNED";
  return row.compliancePct < 60 ? "LOOK" : row.compliancePct < 85 ? "SOME_MISSED" : "ON_TRACK";
}
export const STANDING_WORDS: Record<Standing, string> = { NOTHING_PLANNED: "Nothing planned yet", LOOK: "Needs a look", SOME_MISSED: "Some lessons missed", ON_TRACK: "On track" };

const cell = (value: string | number | null | undefined) => {
  const text = value === null || value === undefined ? "" : String(value);
  // A name that starts like a formula must stay a name in a spreadsheet.
  return `"${(/^[=+\-@\t\r]/.test(text) && typeof value === "string" ? `'${text}` : text).replace(/"/g, '""')}"`;
};
export function taughtCsv(rows: readonly District[]): string {
  return [["District", "Region", "Schools", "Lessons planned", "Lessons taught", "Taught as planned %"], ...rows.map((row) => [row.districtName, row.region, row.schoolCount, row.scheduledWorkTotal, row.scheduledWorkDelivered, row.compliancePct === null ? "No data yet" : row.compliancePct.toFixed(2)])].map((row) => row.map(cell).join(",")).join("\n");
}
