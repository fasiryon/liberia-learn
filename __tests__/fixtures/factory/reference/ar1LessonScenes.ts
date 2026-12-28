/**
 * AR1 SAMPLE LESSON SCENES: plain made-up text in AR1 v11's five phases, for the zero-cost full-package rehearsal and
 * the completeness checks. A fixture: not lesson content, not reviewed, never delivered.
 */
import type { LessonScene } from "@/lib/content-factory/v2/completeness";

export type ReferenceScene = LessonScene & { misconceptionIds: string[] };
const base = { hints: [] as string[], misconceptionIds: [] as string[] };
const scene = (s: Omit<ReferenceScene, "hints" | "misconceptionIds"> & Partial<Pick<ReferenceScene, "hints" | "misconceptionIds">>): ReferenceScene => ({ ...base, ...s });

export const AR1_REQUIRED_TERMS = ["selected", "total", "numerator", "denominator", "equal groups"];

export function ar1ReferenceLessonScenes() {
  return [
    scene({ id: "s1-retrieve", purpose: "ACTIVATE_PRIOR_KNOWLEDGE", title: "Sample: sharing", learnerAction: "Split 6 tokens into 2 piles.",
      content: { body: "Split 6 tokens into 2 piles of the same size. Each pile has 3 tokens." },
      interaction: { kind: "SINGLE_CHOICE", items: [{ id: "r1", prompt: "6 tokens in 2 piles of the same size. How many in a pile?", formativeKey: { expectedOptionId: "b" }, options: [
        { id: "a", text: "2", feedback: "2 is the number of piles. Count the tokens in one pile." },
        { id: "b", text: "3", feedback: "Yes. 3 + 3 = 6." },
        { id: "c", text: "6", feedback: "6 is every token. Split them into the 2 piles first." }] }] },
      pedagogy: { representation: "CONCRETE" } }),
    scene({ id: "s2-d1", purpose: "MODEL_WORKED_EXAMPLE", title: "Sample example: name the marked fraction", learnerAction: "Build the same set and check each count.",
      content: { body: "There are 9 tokens. 2 of them are marked. What fraction of the tokens are marked?",
        keyPoints: ["Count every token: the total is 9.", "Count the selected tokens: 2 are marked.",
          "Write selected over total: 2/9. The numerator is 2 and the denominator is 9.", "Result: 2/9 of the tokens are marked."] },
      interaction: { kind: "NONE" }, pedagogy: { representation: "CONCRETE" } }),
    scene({ id: "s3-d2", purpose: "MODEL_WORKED_EXAMPLE", title: "Sample example: find 3/4 of 8", learnerAction: "Read each step and check it with 8 tokens.",
      content: { body: "Find 3/4 of 8 tokens. The denominator 4 means 4 equal groups. The numerator 3 means take 3 groups." },
      interaction: { kind: "DIAGRAM_REVEAL", steps: [
        { id: "a", label: "Group", description: "Make 4 equal groups: 8 ÷ 4 = 2 tokens in each group." },
        { id: "b", label: "Take", description: "Take 3 groups of 2 tokens." },
        { id: "c", label: "Result", description: "3 × 2 = 6. So 3/4 of 8 is 6." },
        { id: "d", label: "Reason", description: "The denominator gave the 4 groups and the numerator gave the 3 groups taken." }] },
      pedagogy: { representation: "PICTORIAL" } }),
    scene({ id: "s4-symbols", purpose: "EXPLAIN_CONCEPT", title: "Sample: the same in symbols", learnerAction: "Copy both lines of symbols.",
      content: { body: "2/9 is 2 selected from a total of 9. 3/4 of 8 = 8 ÷ 4 × 3 = 6. The denominator is the total or the number of equal groups. The numerator is how many are selected." },
      interaction: { kind: "NONE" }, pedagogy: { representation: "ABSTRACT" } }),
    scene({ id: "s5-guided-d1", purpose: "GUIDED_PRACTICE", title: "Sample try: name the fraction", learnerAction: "Choose the marked fraction.",
      content: { body: "There are 8 tokens. 5 are marked. What fraction of the tokens are marked?" },
      hints: ["Find the total before you choose."],
      feedback: { onSuccess: "Yes: 5 selected out of a total of 8.", onStruggle: "Count every token, then the marked ones, and choose again." },
      interaction: { kind: "SINGLE_CHOICE", items: [{ id: "g1", prompt: "What fraction of the tokens are marked?", formativeKey: { expectedOptionId: "a" }, options: [
        { id: "a", text: "5/8", feedback: "Yes. The numerator is the 5 marked tokens and the denominator is all 8." },
        { id: "b", text: "8/5", feedback: "These are swapped. The total, 8, is the denominator." },
        { id: "c", text: "5/3", feedback: "3 counts the plain tokens only. The denominator is the total, 8." }] }] },
      pedagogy: { representation: "PICTORIAL" } }),
    scene({ id: "s6-guided-d2", purpose: "GUIDED_PRACTICE", title: "Sample try: find 3/5 of 10", learnerAction: "Group 10 tokens, then choose.",
      content: { body: "Find 3/5 of 10 tokens. Make 5 equal groups, then take 3 groups." },
      hints: ["Find how many tokens one group has."],
      feedback: { onSuccess: "Yes: 10 ÷ 5 = 2 in each group, and 3 groups make 6.", onStruggle: "Check that all 5 groups match, then count 3 of them." },
      interaction: { kind: "SINGLE_CHOICE", items: [{ id: "g2", prompt: "What is 3/5 of 10?", formativeKey: { expectedOptionId: "c" }, options: [
        { id: "a", text: "2", feedback: "2 is only one group. Take 3 groups." },
        { id: "b", text: "3", feedback: "3 is how many groups to take. Count the tokens in them." },
        { id: "c", text: "6", feedback: "Yes. 3 groups of 2 make 6." }] }] },
      pedagogy: { representation: "CONCRETE" } }),
    scene({ id: "s7-independent", purpose: "INDEPENDENT_PRACTICE", title: "Sample: work alone", learnerAction: "Finish the classwork on paper.",
      content: { body: "Finish the classwork on paper without help. Some questions name a fraction and some find one." },
      interaction: { kind: "NONE" }, pedagogy: { representation: "ABSTRACT" } }),
    scene({ id: "s8-summary", purpose: "REVIEW", title: "Sample: summary", learnerAction: "Repeat both methods aloud.",
      content: { body: "Naming a fraction: selected over total. Finding a fraction of a number: the denominator gives the equal groups and the numerator gives the groups to take." },
      interaction: { kind: "NONE" } }),
    scene({ id: "s9-quiz", purpose: "ASSESS_MASTERY", title: "Sample: quiz", learnerAction: "Do the quiz.", content: { body: "Do quiz part A alone." },
      interaction: { kind: "ASSESSMENT_HANDOFF", assessmentRequestId: "quiz-a" } }),
  ];
}
