/**
 * AR1 SAMPLE LESSON as a full CandidateLessonV2 (candidate-lesson-v2/1.1.0, V4 instruction 1.0.0) for the C7 run. The
 * shared scene text is ar1ReferenceLessonScenes() unchanged; this file adds the V4 phases, registry blocks, accessibility,
 * offline, evidence and the two scenes the V4 Mathematics pattern requires (ANALYZE_MISTAKE, APPLY). No quantity repeats a
 * sample question. FIXTURE: made-up text, not lesson content, not reviewed, never delivered. Registry limit: the AR1
 * blueprint admits teaching-blocks 1.2.0/1.3.0 only, so equal groups are shown with ARRAY_MODEL (GROUPS view).
 */
import { ar1ReferenceLessonScenes } from "./ar1LessonScenes";

export const AR1_OBJECTIVE = "moe-math-g4-s1-p3-number-theory-and-fraction-obj4";
export const AR1_SIGNAL = "g4-fractions-numerator-denominator-reversal";
export const AR1_QUIZ_REQUEST = "quiz-a";

const O = [AR1_OBJECTIVE];
const access = (textAlternative: string, reducedMotion: "NOT_APPLICABLE" | "STATIC_EQUIVALENT" = "STATIC_EQUIVALENT") => ({
  textAlternative, keyboardPath: "Tab to each labelled control or answer field. Press Enter to check an attempt. Answers may be spoken and scribed.", reducedMotion });
const offline = { mode: "FULL_OFFLINE" as const, note: "Use tokens or paper squares with the printed text. Answers may be spoken." };
const none = { kind: "NONE" as const };
const tools = { requested: [] as string[], prohibited: [] as string[] };
const reversal = (value: number, feedback: string) => ({ value, feedback, misconceptionId: AR1_SIGNAL });

type Scene = ReturnType<typeof ar1ReferenceLessonScenes>[number];
const byId = Object.fromEntries(ar1ReferenceLessonScenes().map((s) => [s.id, s])) as Record<string, Scene>;
const strategy = "CONCRETE_PICTORIAL_ABSTRACT" as const;

/** Shared scene text + V4 structure. `extra` overrides or adds fields. */
const from = (id: string, extra: Record<string, unknown>) => {
  const s = byId[id];
  return { id: s.id, title: s.title, purpose: s.purpose, objectiveIds: O, learnerAction: s.learnerAction, content: s.content,
    interaction: s.interaction, tools, hints: s.hints, ...(("feedback" in s && s.feedback) ? { feedback: s.feedback } : {}),
    misconceptionIds: [] as string[], evidence: none, offline, ...extra };
};

export function ar1ReferenceLessonCandidate() {
  const scenes = [
    from("s1-retrieve", { type: "CHECK_UNDERSTANDING", misconceptionIds: [AR1_SIGNAL], completion: "ALL_ANSWERED",
      evidence: { kind: "FORMATIVE_OBSERVATION", evidenceType: "PRACTICE", responses: [
        { responseKey: "r1", objectiveId: AR1_OBJECTIVE, responseType: "SELECTED_OPTION", scaffoldLevel: "FULL" }] },
      accessibility: access("Six tokens in two piles of the same size. Choose the number in one pile: 2, 3 or 6."),
      pedagogy: { strategy, representation: "CONCRETE", scaffoldLevel: "FULL" }, teaching: { phase: "RETRIEVE", blocks: [] } }),
    from("s2-d1", { type: "INTERACTIVE_DIAGRAM", misconceptionIds: [AR1_SIGNAL], completion: "VIEWED",
      accessibility: access("A row of 9 tokens with 2 marked. The total 9 is the denominator and the 2 marked are the numerator: 2/9."),
      pedagogy: { strategy, representation: "CONCRETE", scaffoldLevel: "FULL" },
      teaching: { phase: "VISUALIZE", blocks: [
        { type: "FRACTION_MODEL", id: "sample-nine", representation: "BAR", parts: 9, shaded: 2, interaction: "NONE",
          caption: "One part for each token; 2 of the 9 are marked." }] } }),
    from("s3-d2", { type: "GUIDED_EXAMPLE", misconceptionIds: [AR1_SIGNAL], completion: "ALL_STEPS_REVEALED",
      accessibility: access("8 tokens drawn as 4 equal groups of 2, with 3 groups taken, which is 6."),
      pedagogy: { strategy, representation: "PICTORIAL", scaffoldLevel: "FULL" },
      teaching: { phase: "DEMONSTRATE", blocks: [
        { type: "ARRAY_MODEL", id: "sample-groups", rows: 4, columns: 2, views: ["GROUPS"], adjustable: false,
          context: { group: "group", item: "token" }, caption: "8 tokens in 4 equal groups, one for each part of the denominator." },
        { type: "WORKED_SOLUTION", id: "sample-find", problem: "Find 3/4 of 8 tokens.", steps: [
          { text: "Make 4 equal groups.", tex: "8\\div4=2" },
          { text: "Take 3 of the groups.", tex: "3\\times2=6" },
          { text: "The denominator gave the 4 groups; the numerator gave the 3 groups taken." }] }] } }),
    from("s4-symbols", { type: "EXPLANATION", misconceptionIds: [AR1_SIGNAL], completion: "VIEWED",
      accessibility: access("Two lines of symbols: 2/9, and 3/4 of 8 equals 8 divided by 4 times 3, which is 6."),
      pedagogy: { strategy, representation: "ABSTRACT", scaffoldLevel: "PARTIAL" },
      teaching: { phase: "DEMONSTRATE", blocks: [
        { type: "WORKED_SOLUTION", id: "sample-symbols", problem: "Write both sample examples in symbols.", steps: [
          { text: "Selected over total.", tex: "\\frac{2}{9}" },
          { text: "Equal groups, then the groups taken.", tex: "\\frac{3}{4}\\text{ of }8=8\\div4\\times3=6" }] }] } }),
    from("s5-guided-d1", { type: "PRACTICE", misconceptionIds: [AR1_SIGNAL], completion: "ALL_ANSWERED",
      evidence: { kind: "FORMATIVE_OBSERVATION", evidenceType: "PRACTICE", responses: [
        { responseKey: "g1", objectiveId: AR1_OBJECTIVE, responseType: "SELECTED_OPTION", scaffoldLevel: "PARTIAL", misconceptionId: AR1_SIGNAL }] },
      accessibility: access("A row of 8 tokens with 5 marked. Choose the marked fraction: 5/8, 8/5 or 5/3."),
      pedagogy: { strategy, representation: "PICTORIAL", scaffoldLevel: "PARTIAL" },
      teaching: { phase: "SOLVE_WITH_SUPPORT", blocks: [
        { type: "FRACTION_MODEL", id: "sample-eight", representation: "BAR", parts: 8, shaded: 5, interaction: "NONE",
          caption: "One part for each token; the shaded parts are marked." }] } }),
    from("s6-guided-d2", { type: "PRACTICE", misconceptionIds: [AR1_SIGNAL], completion: "ALL_ANSWERED",
      evidence: { kind: "FORMATIVE_OBSERVATION", evidenceType: "PRACTICE", responses: [
        { responseKey: "g2", objectiveId: AR1_OBJECTIVE, responseType: "SELECTED_OPTION", scaffoldLevel: "PARTIAL" }] },
      accessibility: access("10 tokens drawn as 5 equal groups. Choose 3/5 of 10: 2, 3 or 6."),
      pedagogy: { strategy, representation: "CONCRETE", scaffoldLevel: "PARTIAL" },
      teaching: { phase: "SOLVE_WITH_SUPPORT", blocks: [
        { type: "NUMERIC_RESPONSE", id: "sample-group-size", mode: "GUIDED", prompt: "First: how many tokens are in one of the 5 equal groups?",
          parts: [{ id: "sample-per-group", label: "Tokens in one group", quantity: "OTHER", unit: { kind: "NONE", base: "" }, formativeKey: { value: 2 },
            misconceptions: [reversal(5, "5 counts the groups. Count the tokens inside one group.")] }],
          hints: ["Put one token in each group until all 10 are used."], afterAttempt: ["Tokens in one group: 10 ÷ 5 = 2."] }] } }),
    { id: "s7-independent", type: "PRACTICE", title: "Sample: work alone", purpose: "INDEPENDENT_PRACTICE", objectiveIds: O,
      learnerAction: "Answer both questions without help.",
      content: { body: "Answer both questions without help, then finish the classwork on paper." }, interaction: none, tools, hints: [],
      misconceptionIds: [AR1_SIGNAL], evidence: none, offline, completion: "VIEWED",
      accessibility: access("Choose the marked fraction of 11 tokens when 4 are marked, then find 1/2 of 14 tokens."),
      pedagogy: { strategy, representation: "ABSTRACT", scaffoldLevel: "NONE" },
      teaching: { phase: "PRACTICE_INDEPENDENTLY", blocks: [
        { type: "CHECK", id: "sample-alone-name", items: [{ id: "sample-marked", prompt: "There are 11 tokens and 4 are marked. What fraction of the tokens are marked?",
          options: [{ id: "a", text: "4/11", feedback: "4 marked is the numerator and 11 in total is the denominator." },
            { id: "b", text: "11/4", feedback: "Swapped: the total, 11, is the denominator." },
            { id: "c", text: "4/15", feedback: "15 counts the marked tokens twice; the total is 11." }],
          formativeKey: { expectedOptionId: "a" }, misconceptionId: AR1_SIGNAL }] },
        { type: "NUMERIC_RESPONSE", id: "sample-alone-find", mode: "INDEPENDENT", prompt: "Find 1/2 of 14 tokens.",
          parts: [{ id: "sample-half", label: "Tokens", quantity: "OTHER", unit: { kind: "NONE", base: "" }, formativeKey: { value: 7 },
            misconceptions: [reversal(2, "2 counts the groups. Count the tokens in one of them.")] }],
          hints: [], afterAttempt: ["Tokens: 14 ÷ 2 = 7."] }] } },
    { id: "s7b-mistake", type: "PRACTICE", title: "Sample: spot the mistake", purpose: "ADDRESS_MISCONCEPTION", objectiveIds: O,
      learnerAction: "Choose the right correction.",
      content: { body: "A made-up pupil wrote a wrong fraction. Choose the right correction." }, interaction: none, tools, hints: [],
      misconceptionIds: [AR1_SIGNAL], evidence: none, offline, completion: "VIEWED",
      accessibility: access("12 tokens with 5 marked, written wrongly as 12/5. Choose 5/12, 12/5 or 7/12."),
      pedagogy: { strategy, representation: "ABSTRACT", scaffoldLevel: "NONE" },
      teaching: { phase: "ANALYZE_MISTAKE", blocks: [
        { type: "MISTAKE_ANALYSIS", id: "sample-swap", problem: "There are 12 tokens and 5 are marked. What fraction of the tokens are marked?",
          attempt: { name: "A made-up pupil", steps: ["The marked fraction is 12/5."] }, question: "Which line corrects the pupil?",
          options: [{ id: "swap", text: "5/12: 5 selected, 12 in total.", feedback: "Yes. The denominator is the total." },
            { id: "keep", text: "12/5: the bigger number is first.", feedback: "Size does not decide it. The denominator is the total." },
            { id: "empty", text: "7/12: 7 are plain.", feedback: "That names the plain tokens, not the marked ones." }],
          formativeKey: { expectedOptionId: "swap" }, correction: ["Selected over total is 5/12."], misconceptionId: AR1_SIGNAL }] } },
    { id: "s7c-apply", type: "PRACTICE", title: "Sample: use it", purpose: "APPLY", objectiveIds: O,
      learnerAction: "Answer the new question and explain your groups.",
      content: { body: "A shelf holds 18 boxes and 5/9 of them are moved. Find how many are moved and explain your groups." },
      interaction: { kind: "FREE_RESPONSE", prompts: [{ id: "apply-explain", prompt: "Explain in one sentence how you chose your groups.", minLength: 20 }] },
      tools, hints: [], misconceptionIds: [AR1_SIGNAL], offline, completion: "ALL_RESPONSES_WRITTEN",
      evidence: { kind: "FORMATIVE_OBSERVATION", evidenceType: "PRACTICE", responses: [
        { responseKey: "apply-explain", objectiveId: AR1_OBJECTIVE, responseType: "TEXT", scaffoldLevel: "NONE" }] },
      accessibility: access("18 boxes: find 5/9 of them and write one sentence about the groups."),
      pedagogy: { strategy, representation: "ABSTRACT", scaffoldLevel: "NONE" },
      teaching: { phase: "APPLY", blocks: [
        { type: "NUMERIC_RESPONSE", id: "sample-apply", mode: "INDEPENDENT", prompt: "How many boxes are moved?",
          parts: [{ id: "sample-moved", label: "Boxes", quantity: "OTHER", unit: { kind: "NONE", base: "" }, formativeKey: { value: 10 },
            misconceptions: [reversal(2, "2 is one group. Take 5 of the 9 groups.")] }],
          hints: [], afterAttempt: ["Boxes: 18 ÷ 9 = 2 and 5 × 2 = 10."] }] } },
    from("s8-summary", { type: "REVIEW", completion: "VIEWED",
      accessibility: access("Two lines that repeat the two sample methods in words.", "NOT_APPLICABLE"),
      teaching: { phase: "RETRIEVE", blocks: [] } }),
    from("s9-quiz", { type: "MASTERY_CHECK", completion: "ALL_ANSWERED",
      evidence: { kind: "MASTERY_RESPONSE", evidenceType: "QUIZ", responses: [
        { responseKey: "quiz-a", objectiveId: AR1_OBJECTIVE, responseType: "ASSESSMENT_RESPONSE", scaffoldLevel: "NONE" }] },
      accessibility: { textAlternative: "Hand-off to quiz part A.", keyboardPath: "Use the assessment controls.", reducedMotion: "NOT_APPLICABLE" },
      offline: { mode: "FULL_OFFLINE", note: "Use the printed quiz sheet." }, teaching: { phase: "ASSESS", blocks: [] } }),
  ];
  // A fresh deep copy per call: scenes reuse module-level objects (byId, tools, offline), and a caller that edits its
  // lesson must never edit another caller's (Atlas 12-20: overlapping factory runs shared one edited lesson).
  return structuredClone({
    contractVersion: "candidate-lesson-v2/1.1.0",
    title: "Sample lesson: fractions of a set",
    instruction: { standard: "liberialearn-v4-instruction/1.0.0", retention: { delayDays: 7, prompts: [
      "From memory: say what the numerator and the denominator count in a set.",
      "From memory: say how equal groups find a fraction of a number."] } },
    estimatedMinutes: 45, ageBand: "UPPER_PRIMARY",
    pedagogy: { primaryStrategy: strategy, rationale: "Sample order for the checks: tokens, then pictures, then symbols, for both methods (D1, D2) with both terms named (D3)." },
    prerequisiteAssumptions: ["Can make equal groups and knows basic multiplication and division facts."],
    misconceptions: [{ id: AR1_SIGNAL, objectiveId: AR1_OBJECTIVE,
      description: "The two numbers of the fraction are swapped.",
      response: "Find the total for the denominator first, then the number selected for the numerator." }],
    scenes,
    assessmentRequests: [{ id: AR1_QUIZ_REQUEST, objectiveIds: O, interaction: "SINGLE_CHOICE", evidenceType: "QUIZ", difficulty: "CORE",
      misconceptionIds: [AR1_SIGNAL], tools, offline: "FULL_OFFLINE" }],
    labProposals: [],
  });
}
