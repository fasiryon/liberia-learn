import { expect, it } from "vitest";
import { INSTRUCTIONAL_PURPOSES } from "@/lib/curriculum/v2/contract";
import { stepAllowsTutor } from "@/lib/learner-experience/assistancePolicy";

type Step = Parameters<typeof stepAllowsTutor>[0];
const step = (type: string, phase: string | null) =>
  ({ type, tools: { requested: [], prohibited: [] }, interaction: { kind: "NONE" }, ...(phase ? { teaching: { phase, blocks: [] } } : {}) }) as unknown as Step;

// The lesson format refuses these before a pupil sees them. The rule must not depend on that.
it.each(["EXPLANATION", "GUIDED_EXAMPLE"])("help on a %s needs a purpose that we know, with or without a phase", (type) => {
  for (const purpose of ["A_PURPOSE_NOBODY_KNOWS", "explain_concept", " EXPLAIN_CONCEPT", "", "toString", undefined, null, 7, ["EXPLAIN_CONCEPT"], {}])
    for (const phase of ["VISUALIZE", null]) expect(stepAllowsTutor(step(type, phase), purpose as string), `${String(purpose)} ${phase}`).toBe(false);
});

it("every known purpose has one clear answer", () => {
  const open = (phase: string | null) => INSTRUCTIONAL_PURPOSES.filter((purpose) => stepAllowsTutor(step("EXPLANATION", phase), purpose));
  const explains = ["HOOK_PHENOMENON", "STATE_OBJECTIVE", "ACTIVATE_PRIOR_KNOWLEDGE", "EXPLAIN_CONCEPT", "MODEL_WORKED_EXAMPLE", "GUIDED_PRACTICE", "ADDRESS_MISCONCEPTION"];
  expect(open(null)).toEqual(explains);
  expect(open("VISUALIZE")).toEqual([...explains, "PREDICT", "INVESTIGATE", "REFLECT", "REVIEW"]);
});
