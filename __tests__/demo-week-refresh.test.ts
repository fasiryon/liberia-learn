// The nightly demo job keeps one lesson per class, day and period in the current week.
// It never deletes, never touches older lessons, and never pulls a future lesson back.
import { describe, expect, it } from "vitest";
import { demoWeekMoves, type DemoWork } from "@/lib/demo/demoWeek";

const NOW = new Date("2026-12-23T00:05:00Z"); // Wednesday; the week is Mon 21 Dec to Sun 27 Dec
const row = (id: string, date: string, extra: Partial<DemoWork> = {}): DemoWork => ({
  id, classId: "class-a", contentId: `lesson-${id}`, scheduledDate: new Date(`${date}T00:00:00Z`),
  periodNumber: 1, startTime: "08:00", status: "confirmed", createdAt: new Date("2026-01-01T00:00:00Z"), ...extra });
const moves = (rows: DemoWork[], now = NOW) => demoWeekMoves(rows, now, "pinned").map((m) => [m.id, m.scheduledDate.toISOString().slice(0, 10)]);

describe("the nightly demo week", () => {
  it("moves only the newest lesson of a class, day and period, onto the same weekday of this week", () => {
    expect(moves([row("old", "2026-12-07"), row("newest", "2026-12-14"), row("older", "2026-11-30")])).toEqual([["newest", "2026-12-21"]]);
  });
  it("keeps different periods, days and classes apart", () => {
    expect(moves([row("p1", "2026-12-14"), row("p2", "2026-12-14", { periodNumber: 2 }), row("tue", "2026-12-15"), row("other", "2026-12-14", { classId: "class-b" })]))
      .toEqual([["p1", "2026-12-21"], ["p2", "2026-12-21"], ["tue", "2026-12-22"], ["other", "2026-12-21"]]);
  });
  it("moves nothing when this week already has the lesson, so a second run changes nothing", () => {
    expect(moves([row("now", "2026-12-21"), row("before", "2026-12-14")])).toEqual([]);
  });
  it("carries one lesson of an existing pile into the next week and leaves the rest", () => {
    const pile = ["a", "b", "c"].map((id, i) => row(id, "2026-12-21", { createdAt: new Date(Date.UTC(2026, i, 1)) }));
    expect(moves(pile, new Date("2026-12-28T00:05:00Z"))).toEqual([["c", "2026-12-28"]]);
  });
  it("leaves a lesson planned after this week where it is", () => {
    expect(moves([row("planned", "2027-01-04"), row("last", "2026-12-14")])).toEqual([["last", "2026-12-21"]]);
  });
  it("puts a weekend lesson on Monday, still one per period", () => {
    expect(moves([row("sat", "2026-12-19"), row("mon", "2026-12-14")])).toEqual([["sat", "2026-12-21"]]);
  });
  it("a dismissed or suggested lesson never takes the place of a confirmed one", () => {
    expect(moves([row("dismissed", "2026-12-14", { status: "dismissed" }), row("suggested", "2026-12-14", { status: "suggested" }), row("confirmed", "2026-12-07")]))
      .toEqual([["suggested", "2026-12-21"], ["confirmed", "2026-12-21"]]);
  });
  it("uses the time, then the lesson itself, when there is no period number", () => {
    const loose = { periodNumber: null, startTime: null };
    expect(moves([row("t1", "2026-12-07", { periodNumber: null }), row("t2", "2026-12-14", { periodNumber: null }), row("x", "2026-12-14", loose), row("y", "2026-12-14", loose), row("x-old", "2026-12-07", { ...loose, contentId: "lesson-x" })]))
      .toEqual([["t2", "2026-12-21"], ["x", "2026-12-21"], ["y", "2026-12-21"]]);
  });
  it("leaves the pinned lesson to its own rule", () => expect(moves([row("pinned", "2026-12-14")])).toEqual([]));
});
