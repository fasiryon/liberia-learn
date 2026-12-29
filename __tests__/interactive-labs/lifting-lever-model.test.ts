import { describe, expect, it } from "vitest";
import { BEAM_LENGTH, evaluateLever, GRAVITY, LOWEST_HANDLE, PIVOT_HEIGHT, pushNeeded, REST_END_HEIGHT, ringHeight } from "@/lib/interactive-labs/v2/definitions/liftingLeverModel";

const at = (load: number, pivot: number, push: number, pin = 0) => evaluateLever({ load, pivot, push, pin }).quantities;
const arms = Array.from({ length: 13 }, (_, i) => Number((0.3 + i * 0.1).toFixed(1)));

describe("lifting lever physics", () => {
  it("matches a turning-effect sum worked by hand", () => {
    // 160 kg = 1,568 N, 0.5 m from the pivot; the push acts 2.5 m away. Without rubbing: 1568 × 0.5 ÷ 2.5 = 313.6 N.
    expect(160 * GRAVITY * 0.5 / 2.5).toBeCloseTo(313.6);
    expect(pushNeeded(160, 0.5, true)).toBeCloseTo(1568 * 0.51 / 2.49, 6);
    expect(at(160, 0.5, 320, 1).raised).toBe(0);
    expect(at(160, 0.5, 330, 1).raised).toBe(1);
  });
  it("needs less push, more hand movement and more pushes lost as the pivot nears the ring", () => {
    for (const pin of [true, false]) for (let i = 1; i < arms.length; i++) {
      expect(pushNeeded(160, arms[i], pin)).toBeGreaterThan(pushNeeded(160, arms[i - 1], pin));
      const near = at(80, arms[i - 1], 700, Number(pin)), far = at(80, arms[i], 700, Number(pin));
      if (far.raised && near.raised) { expect(near.armRatio).toBeGreaterThan(far.armRatio); expect(near.lift).toBeLessThan(far.lift); }
    }
  });
  it("never gives out more work than goes in, and rubbing always costs", () => {
    for (const load of [80, 120, 160, 200, 240]) for (const pivot of arms) for (const pin of [0, 1]) for (let push = 10; push <= 700; push += 10) {
      const q = at(load, pivot, push, pin);
      expect(q.efficiency).toBeLessThan(1);
      if (q.raised) expect(q.workOut).toBeLessThan(q.workIn);
      else expect([q.lift, q.handMove, q.efficiency]).toEqual([0, 0, 0]);
      expect(q.ringPull).toBeLessThanOrEqual(q.weight);
    }
  });
  it("draws from the same tilt as the distances", () => {
    for (const pivot of arms) {
      const q = at(80, pivot, 700, 1), rest = at(80, pivot, 0, 1);
      expect(PIVOT_HEIGHT - pivot * Math.sin(rest.tilt)).toBeCloseTo(REST_END_HEIGHT, 6);
      if (!q.raised) continue;
      expect(PIVOT_HEIGHT + (BEAM_LENGTH - pivot) * Math.sin(q.tilt)).toBeCloseTo(LOWEST_HANDLE, 6);
      expect(pivot * (Math.sin(rest.tilt) - Math.sin(q.tilt))).toBeCloseTo(q.lift, 3);
    }
  });
  it("gives each task a real solution that needs the idea", () => {
    const solutions = (key: string) => { const out: string[] = []; for (const load of [80, 120, 160, 200, 240]) for (const pivot of arms) for (const pin of [0, 1]) for (let push = 0; push <= 700; push += 10) if (at(load, pivot, push, pin)[key]) out.push(`${pivot}/${pin}`); return new Set(out); };
    expect([...solutions("designMet")].sort()).toEqual(["0.5/1", "0.6/1"]);
    expect([...solutions("heavyMet")].map((s) => Number(s.split("/")[0])).every((pivot) => pivot <= 0.4)).toBe(true);
    expect([...solutions("highMet")].map((s) => Number(s.split("/")[0])).every((pivot) => pivot >= 1)).toBe(true);
    for (const key of ["designMet", "heavyMet", "highMet"]) expect(solutions(key).size).toBeGreaterThan(0);
  });
  it("says what the ground still holds, and never claims a lift that did not happen", () => {
    const text = (push: number) => evaluateLever({ load: 160, pivot: 1.2, push, pin: 0 }).explanation.map((l) => l.text).join(" ");
    expect(text(300)).toContain("The ring has not moved");
    expect(text(300)).not.toContain("Efficiency");
    expect(text(0)).toContain("Nobody is pushing");
  });
  it("shows sums that a pupil gets again from the numbers on the screen, at every setting", () => {
    let sums = 0; const wrong: string[] = [], number = (text: string) => Number(text.replace(/,/g, ""));
    for (const load of [80, 120, 160, 200, 240]) for (const pivot of arms) for (let push = 50; push <= 700; push += 10) for (const pin of [0, 1]) {
      const text = evaluateLever({ load, pivot, push, pin }).explanation.find((line) => line.id === "efficiency")?.text; if (!text) continue;
      const all = [...text.matchAll(/([\d,]+) N × ([\d.]+) m ≈ ([\d,]+) J/g)], percent = Number(/≈ (\d+)%/.exec(text)![1]); expect(all).toHaveLength(2);
      for (const [, force, distance, work] of all) { sums++; if (Math.abs(number(force) * number(distance) - number(work)) > 0.5001) wrong.push(text); }
      if (Math.abs(100 * number(all[1][3]) / number(all[0][3]) - percent) > 1) wrong.push(text);
    }
    expect(sums).toBeGreaterThan(1000); expect(wrong).toEqual([]);
    expect(evaluateLever({ load: 160, pivot: 0.7, push: 600, pin: 1 }).explanation.map((line) => line.text).join(" ")).toContain("600 N × 0.9286 m ≈ 557 J. Useful work: 1,568 N × 0.2826 m ≈ 443 J.");
  });
  it("sizes the ring from its mass", () => { expect(ringHeight(160)).toBeCloseTo(0.415, 2); expect(ringHeight(240) / ringHeight(80)).toBeCloseTo(3); });
});
