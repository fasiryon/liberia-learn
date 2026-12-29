import { describe, expect, it } from "vitest";
import { assertShapesHold, shapeFaults, shapeFaultsInText } from "@/lib/curriculum/mutations/shapeFacts";

const codes = (text: string) => shapeFaultsInText(text).map((fault) => fault.code);

describe("shape problems in lesson text", () => {
  it("finds the triangle with sides 6, 8 and 10 and an impossible height, and gives the right one", () => {
    for (const text of ["A triangular garden has a base of 10 meters, a height of 6 meters, and sides of 10 meters, 8 meters, and 6 meters. Find its area.",
      "Triangle 6, 8, 10 with height 6 on base 10. Find the area.", "Find the area of a 6-8-10 triangle. Its base is 10 cm and its height is 6 cm."]) {
      expect(codes(text)).toEqual(["triangle_height_wrong"]); expect(shapeFaultsInText(text)[0].why).toContain("4.8");
    }
  });
  it("accepts the right height, a rounded one that says so, and a base that is a short side", () => {
    expect(codes("A triangle has sides of 6 m, 8 m and 10 m. The height on the base of 10 m has a height of 4.8 m.")).toEqual([]);
    expect(codes("A triangle has a base of 10 m, a height of about 5 m, and sides of 6 m, 8 m and 10 m.")).toEqual([]);
    expect(codes("A triangle has a base of 8 m, a height of 6 m, and sides of 6 m, 8 m and 10 m.")).toEqual([]);
    expect(codes("A triangle has a base of 12 cm and a height of 5 cm. Find its area.")).toEqual([]);
  });
  it("finds sides that never meet and a base that is no side", () => {
    expect(codes("A triangle has sides of 3 cm, 4 cm and 9 cm. Find its perimeter.")).toEqual(["triangle_cannot_exist"]);
    expect(codes("A triangle has a base of 7 cm, a height of 4 cm and sides of 5 cm, 6 cm and 8 cm.")).toEqual(["triangle_base_not_a_side"]);
  });
  it("finds a trapezoid question that leaves a measure out", () => {
    expect(codes("Calculate the area of a trapezoid with parallel sides of 8 cm and 12 cm.")).toEqual(["trapezoid_height_missing"]);
    expect(codes("Find the area of a trapezoid with a height of 5 cm.")).toEqual(["trapezoid_parallel_sides_missing"]);
    expect(codes("Find the perimeter of a trapezoid with sides of 5 cm, 6 cm and 7 cm.")).toEqual(["trapezoid_side_missing"]);
    expect(codes("Calculate the area of a trapezoid with parallel sides of 8 cm and 12 cm and a height of 5 cm.")).toEqual([]);
    expect(codes("A trapezoid has a top base of 6 m, a bottom base of 10 m and a height of 4 m. Find the area.")).toEqual([]);
    expect(codes("How do you find the area of a trapezoid?")).toEqual([]);
  });
  it("finds the trapezoid of the Grade 7 lesson, which no order of its sides can close", () => {
    expect(codes("A trapezoid plot has sides of 12 meters, 14 meters, 10 meters, and 16 meters and a height of 10 meters. Calculate the area and perimeter.")).toEqual(["trapezoid_parallel_sides_missing", "trapezoid_cannot_exist"]);
    expect(codes("A trapezoid has parallel sides of 6 cm and 12 cm. It has sides of 6 cm, 5 cm, 12 cm and 5 cm and a height of 4 cm. Find the area.")).toEqual([]);
  });
  it("finds a rhombus that cannot exist and accepts a real one", () => {
    expect(codes("A rhombus has a side of 5 cm and a diagonal of 11 cm.")).toEqual(["rhombus_cannot_exist"]);
    expect(codes("A rhombus has a side of 5 cm and diagonals of 6 cm and 8 cm.")).toEqual([]);
    expect(codes("With side 6 m and one diagonal 8 m, the other diagonal of the rhombus is 2√20 m.")).toEqual([]);
  });
  it("leaves a shown mistake, a question about possibility, a picture and mixed units to the reviewer", () => {
    expect(codes("Kou says a triangle with sides of 6 m, 8 m and 10 m and a base of 10 m has a height of 6 m. Find the mistake.")).toEqual([]);
    expect(codes("Can these sides make a triangle? The triangle has sides of 3 cm, 4 cm and 9 cm.")).toEqual([]);
    expect(codes("Find the area of the trapezoid in the diagram. Its height is 5 cm.")).toEqual([]);
    expect(codes("A triangle has a base of 1 m, a height of 48 cm and sides of 60 cm, 80 cm and 100 cm.")).toEqual([]);
  });
  it("keeps two shapes in one text apart", () => {
    expect(codes("A triangle has sides of 3 m, 4 m and 5 m. A rectangle has a height of 9 m and a base of 5 m.")).toEqual([]);
    expect(codes("1. A triangle has sides of 3 m, 4 m and 5 m. 2. A triangle has a base of 5 m and a height of 9 m.")).toEqual([]);
  });
  it("asks only for what the question leaves open: a given area is not the question", () => {
    expect(codes("A trapezoid has parallel sides 6 cm and 10 cm. Its area is 32 square cm. Find the height.")).toEqual([]);
    expect(codes("Find the height of a trapezoid with parallel sides of 6 cm and 10 cm and an area of 32 square cm.")).toEqual([]);
    expect(codes("The area of a trapezoid is 32 square cm. Its bases are 6 cm and 10 cm. What is its height?")).toEqual([]);
    expect(codes("A trapezoid has bases of 6 cm and 10 cm. Its perimeter is 26 cm. Find the area.")).toEqual(["trapezoid_height_missing"]);
  });
  it("checks every quantity that is asked for", () => {
    for (const ask of ["Find the area and perimeter.", "Find the perimeter and the area.", "Find the area. Find the perimeter.", "Find its area and then its perimeter."])
      expect(codes(`A trapezoid has bases 6 cm and 10 cm and height 4 cm. ${ask}`), ask).toEqual(["trapezoid_side_missing"]);
    expect(codes("A trapezoid has bases 6 cm and 10 cm. Find the area and perimeter.")).toEqual(["trapezoid_height_missing", "trapezoid_side_missing"]);
    expect(codes("Find the area of the trapezoid and its perimeter. The bases are 6 cm and 10 cm and the height is 4 cm.")).toEqual(["trapezoid_side_missing"]);
  });
  it("accepts a quantity that follows from the measures given", () => {
    expect(codes("An isosceles trapezoid has bases 6 cm and 12 cm and height 4 cm. Find the area and perimeter.")).toEqual([]);
    expect(codes("A trapezoid has bases 6 cm and 12 cm, legs 5 cm and 5 cm, and height 4 cm. Find the area and perimeter.")).toEqual([]);
    expect(codes("A trapezoid has a top of 6 cm, a bottom of 12 cm, a left side of 5 cm and a right side of 5 cm. Find the perimeter.")).toEqual([]);
    expect(codes("A trapezoid has parallel sides 6 cm and 12 cm and slanted sides 5 cm and 5 cm. Find the area.")).toEqual([]);
  });
  it("checks each of two shapes of the same kind", () => {
    const first = "A triangle has sides 3 cm, 4 cm and 5 cm.";
    for (const second of ["A second triangle has sides 1 cm, 2 cm and 4 cm.", "Another triangle has sides 1 cm, 2 cm and 4 cm.", "A triangle has sides 1 cm, 2 cm and 4 cm.", "The other triangle has sides 1 cm, 2 cm and 4 cm.",
      "Triangle DEF has sides 1 cm, 2 cm and 4 cm.", "Find the perimeter of a triangle with sides 1 cm, 2 cm and 4 cm."]) expect(codes(`${first} ${second}`), second).toEqual(["triangle_cannot_exist"]);
    expect(codes("One triangle has sides 3 cm, 4 cm and 5 cm, and another triangle has sides 1 cm, 2 cm and 4 cm.")).toEqual(["triangle_cannot_exist"]);
    expect(codes("Triangle ABC has sides 1 cm, 2 cm and 4 cm. Triangle DEF has sides 3 cm, 4 cm and 5 cm.")).toEqual(["triangle_cannot_exist"]);
    expect(codes("A trapezoid has bases 6 cm and 10 cm and height 4 cm. A second trapezoid has bases 5 cm and 7 cm. Find the area of each trapezoid.")).toEqual(["trapezoid_height_missing"]);
  });
  it("keeps several sentences about one shape together", () => {
    expect(codes("A triangle has sides 6 m, 8 m and 10 m. The triangle has a base of 10 m. The triangle has a height of 6 m.")).toEqual(["triangle_height_wrong"]);
    expect(codes("A trapezoid has bases 6 cm and 10 cm. The trapezoid has a height of 4 cm. What is the area of the trapezoid?")).toEqual([]);
    expect(codes("A garden is a trapezoid with bases 6 m and 10 m. The height of the trapezoid is 4 m. Find its area.")).toEqual([]);
    expect(codes("A triangle has sides 6 m, 8 m and 10 m. Call it triangle ABC. Triangle ABC has a base of 10 m and a height of 6 m.")).toEqual(["triangle_height_wrong"]);
    // A later sentence goes back to the first one by its name or its number.
    expect(codes("A triangle has sides 6 m, 8 m and 10 m. A second triangle has sides 3 m, 4 m and 5 m. The first triangle has a base of 10 m and a height of 6 m.")).toEqual(["triangle_height_wrong"]);
    expect(codes("Triangle ABC has sides 6 m, 8 m and 10 m. Triangle DEF has sides 3 m, 4 m and 5 m. In triangle ABC the base is 10 m and the height is 4.8 m.")).toEqual([]);
  });
  it("still leaves a question about two shapes to the reviewer when it asks which can exist", () => {
    expect(codes("A triangle has sides 1 cm, 2 cm and 4 cm. A second triangle has sides 3 cm, 4 cm and 5 cm. Which one is impossible?")).toEqual([]);
  });
  it("reads a whole lesson, names each fault once, and refuses the approval in plain words", () => {
    const bad = "A triangle has a base of 10 m, a height of 6 m, and sides of 6 m, 8 m and 10 m.";
    const payload = { title: "Area", assessment: { problemSets: [{ id: "gp2", studentPrompt: bad }] }, delivery: { body: `Intro.\n\n${bad}` } };
    expect(shapeFaults(payload)).toHaveLength(1);
    expect(() => assertShapesHold({ payload })).toThrow(/height on the base 10 is 4.8, not 6/);
    try { assertShapesHold({ payload }); } catch (error) { expect(error).toMatchObject({ status: 422, code: "lesson_shape_faults" }); }
    expect(() => assertShapesHold({ payload: null })).not.toThrow();
  });
});
describe("the legs of a trapezoid", () => {
  it("counts only measures that are named as sides", () => {
    expect(codes("A trapezoid has bases 6 cm and 10 cm. A pupil has a 15 cm ruler and a 20 cm ruler. Find the area and perimeter.")).toEqual(["trapezoid_height_missing", "trapezoid_side_missing"]);
    expect(codes("A trapezoid has bases 6 cm and 10 cm. A fence is 5 cm from a 5 cm post. Find the area.")).toEqual(["trapezoid_height_missing"]);
    expect(codes("A trapezoid has bases 6 cm and 10 cm and one leg of 5 cm. Find the area and perimeter.")).toEqual(["trapezoid_height_missing", "trapezoid_side_missing"]);
    expect(codes("A trapezoid has bases 6 cm and 10 cm and height 4 cm. A rope is 15 cm and a stick is 20 cm. Find the perimeter.")).toEqual(["trapezoid_side_missing"]);
  });
  it.each([
    ["too far apart in length", "A trapezoid has bases 6 cm and 10 cm and legs 3 cm and 9 cm. Find the area."],
    ["too short to reach", "A trapezoid has bases 6 cm and 20 cm and legs 5 cm and 5 cm. Find the area."],
    ["just touching", "A trapezoid has bases 6 cm and 10 cm and legs 2 cm and 2 cm. Find the area."],
    ["shorter than the height", "A trapezoid has bases 6 cm and 10 cm, legs of 3 cm each and a height of 5 cm. Find the area."],
    ["one shorter than the height", "A trapezoid has bases 6 cm and 10 cm, one leg of 3 cm and a height of 5 cm. Find the area."],
    ["not closing at this height", "A trapezoid has bases 6 cm and 12 cm, legs 5 cm and 5 cm and a height of 3 cm. Find the area."],
    ["different on equal bases", "A trapezoid has bases 6 cm and 6 cm and legs 4 cm and 5 cm. Find the perimeter."],
    ["left over from four named sides", "A trapezoid has parallel sides 6 cm and 10 cm. Its sides are 6 cm, 3 cm, 10 cm and 9 cm. Find the area."],
  ])("refuses legs that are %s", (_why, text) => expect(codes(text)).toEqual(["trapezoid_cannot_exist"]));
  it.each([
    "A trapezoid has bases 6 cm and 10 cm and legs 5 cm and 5 cm. Find the area and perimeter.",
    "A trapezoid has bases 6 cm and 10 cm. Each leg is 5 cm. Find the area and perimeter.",
    "A trapezoid has bases 6 cm and 10 cm. Both slanted sides are 5 cm. Find the area.",
    "An isosceles trapezoid has bases 6 cm and 10 cm and legs of 5 cm. Find the area.",
    "A trapezoid has parallel sides 6 cm and 10 cm. The other two sides are 3 cm and 5 cm. Find the area.",
    "A trapezoid has parallel sides 6 cm and 10 cm. Its sides are 6 cm, 5 cm, 10 cm and 5 cm. Find the area.",
    "A trapezoid has bases 6 cm and 10 cm, one leg of 5 cm and another leg of 5 cm. Find the area and perimeter.",
    "A right trapezoid has bases 6 cm and 9 cm, legs 4 cm and 5 cm and a height of 4 cm. Find the area and perimeter.",
    "A trapezoid has bases 6 cm and 10 cm, legs 5.4 cm and 5.4 cm and a height of 5 cm. Find the area and perimeter.",
  ])("accepts %s", (text) => expect(codes(text)).toEqual([]));
  it("does not take a height from two equal bases, which any height fits", () => {
    expect(codes("A trapezoid has bases 6 cm and 6 cm and legs 5 cm and 5 cm. Find the area.")).toEqual(["trapezoid_height_missing"]);
  });
});

describe("enough measures for the area and for the perimeter, each on its own", () => {
  const BASES = "bases 6 cm and 10 cm", H = "trapezoid_height_missing", P = "trapezoid_side_missing";
  // Bases 6 and 10 with one 60 degree angle: offsets of 1 and 2 give areas of 8√3 and 16√3, and perimeters of 21.46 and 24.
  it.each([
    ["one base angle", `A trapezoid has ${BASES}. One base angle is 60 degrees. Find the area and perimeter.`, [H, P]],
    ["one angle, area only", `A trapezoid has ${BASES}. An angle measures 60 degrees. Find the area.`, [H]],
    ["one angle, perimeter only", `A trapezoid has ${BASES} and an angle of 60°. Find the perimeter.`, [P]],
    ["one angle and the height", `A trapezoid has ${BASES} and a height of 3 cm. One angle is 60 degrees. Find the area and perimeter.`, [P]],
    ["one leg and an angle that is not joined to it", `A trapezoid has ${BASES} and one leg of 5 cm. One angle is 60 degrees. Find the area.`, [H]],
    ["an isosceles trapezoid with bases only", `An isosceles trapezoid has ${BASES}. Find the area and perimeter.`, [H, P]],
    ["a right trapezoid with bases only", `A right trapezoid has ${BASES}. Find the area and perimeter.`, [H, P]],
    ["a right angle only", `A trapezoid has ${BASES}. One angle is 90 degrees. Find the area and perimeter.`, [H, P]],
    ["two angles at one leg, which always make 180", `A trapezoid has ${BASES}. The base angles are 60 and 120 degrees. Find the area.`, [H]],
    ["two angles without their places", `A trapezoid has ${BASES}. Two angles are 60 degrees and 100 degrees. Find the area.`, [H]],
    ["the sum of all angles", `An isosceles trapezoid has ${BASES}. Its angles add up to 360 degrees. Find the area.`, [H]],
    ["a trapezoid that is not isosceles", `A trapezoid that is not isosceles has ${BASES} and an angle of 60 degrees. Find the area.`, [H]],
    ["equal bases and an angle", "An isosceles trapezoid has bases 6 cm and 6 cm and an angle of 60 degrees. Find the area.", [H]],
    ["both legs but no bases", "A trapezoid has legs 5 cm and 5 cm. Find the perimeter.", [P]],
  ])("refuses %s", (_why, text, faults) => expect(codes(text)).toEqual(faults));
  it.each([
    `An isosceles trapezoid has ${BASES}. One base angle is 60 degrees. Find the area and perimeter.`,
    `A trapezoid has ${BASES}. Both base angles are 60 degrees. Find the area and perimeter.`,
    `A trapezoid has ${BASES}. The base angles are 45 and 60 degrees. Find the area and perimeter.`,
    `A trapezoid has ${BASES}. Its legs are equal and one angle is 60°. Find the perimeter.`,
    `A right trapezoid has ${BASES} and an angle of 60 degrees. Find the area and perimeter.`,
    `A trapezoid has ${BASES} and one right angle. Its height is 3 cm. Find the area and perimeter.`,
    `A right trapezoid has ${BASES} and a slanted side of 5 cm. Find the area and perimeter.`,
    `A trapezoid has ${BASES}. One leg of 4 cm makes an angle of 30 degrees with the longer base. Find the area.`,
    `A trapezoid has ${BASES} and a height of 3 cm. One angle is 60 degrees. Find the area.`,
    `An isosceles trapezoid has ${BASES} and a height of 3 cm. Find the area and perimeter.`,
    `An isosceles trapezoid has ${BASES} and an area of 24 square cm. Find the perimeter.`,
    `An isosceles trapezoid has ${BASES} and a perimeter of 26 cm. Find the area.`,
  ])("accepts %s", (text) => expect(codes(text)).toEqual([]));
});
