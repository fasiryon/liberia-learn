/**
 * TEST-ONLY structural fixture for M1 C2b section dispatch: answers one teacher-guide section request as a model would
 * (one section JSON object), built from the canonical plan in the brief. Every text is marked FIXTURE: this proves the
 * dispatch, assembly and receipts path, never academic quality, and is never presented as AI output. CoS's reference
 * package supplies real teaching content.
 */
import { TEACHER_SUPPORT_ID, type TeacherGuidePlan } from "@/lib/content-factory/v2/teacherGuide";

const F = (s: string) => `FIXTURE ${s}`;

export function fixtureTeacherGuideSection(plan: TeacherGuidePlan, sectionId: string): Record<string, unknown> {
  const base = { sectionId, planDigest: plan.planDigest, lessonPin: plan.lessonPin };
  if (sectionId === TEACHER_SUPPORT_ID) {
    return { ...base,
      preface: {
        objectives: plan.objectiveIds.map((objectiveId) => ({ objectiveId, explanation: F("learners find a fraction of a set by making equal groups.") })),
        priorKnowledge: [F("learners can count objects to 20 and share them equally.")],
        materials: [{ item: "counters", quantity: "about 12 per pair", use: F("learners build and group sets of objects."), offlineSubstitute: "bottle caps or stones" }],
        substitutions: [F("bottle caps or small stones replace counters when none are available.")],
        preparation: [F("count out the counters for each pair before the lesson begins.")],
        printables: [{ printableId: "fraction-sets-sheet", title: "Fraction sets sheet", purpose: F("pictured sets for paper practice."), content: F("a page of pictured sets with spaces for answers.") }],
      },
      appendix: {
        administration: plan.tasks.map((t) => ({ taskResourceId: t.taskResourceId, window: t.window, deliveryWindow: t.deliveryWindow, scoring: t.scoring, protectedReference: t.protectedReference,
          // One shared budget per timed window: its tasks split the window's minutes; untimed windows schedule nothing.
          scheduledMinutes: t.windowMinutes === null ? null : Math.floor(t.windowMinutes / plan.tasks.filter((x) => x.deliveryWindow === t.deliveryWindow).length),
          advisoryDuration: t.windowMinutes === null && t.window === "NEXT_SCHOOL_DAY" ? "10-15 minutes" : null,
          instructions: F(`give ${t.taskResourceId} under its planned conditions.`), accommodations: [F("allow 50% extra time and read the questions aloud.")] })),
        marking: [F("mark keyed items against the protected references named in the administration list.")],
        differentiation: { support: [F("give fewer counters and a sentence frame.")], language: [F("say the words numerator and denominator with gestures.")], stretch: [F("ask for a fraction of a larger set.")] },
        accessibility: [{ need: "low vision", adaptation: F("use large print sheets and tactile counters.") }, { need: "hearing", adaptation: F("write every spoken instruction on the board.") }],
        intervention: [{ misconceptionId: plan.misconceptionIds[0] ?? null, trigger: F("a learner names the total as the numerator,"), action: F("recount the selected counters together."), recheck: { ask: F("how many counters are selected?"), expectedResponse: "3" } }],
        offlineSteps: [F("use the printed sheet and counters; no device is needed.")],
        followUp: [F("the next school day, start with the follow-up window before new teaching.")],
      } };
  }
  const s = plan.sections.find((x) => x.sectionId === sectionId)!;
  const last = plan.sections.filter((x) => x.minutes !== null).at(-1)!.sectionId;
  const learnerMinutes = Math.max(1, (s.minutes ?? 2) - 2);
  const independent = s.role === "INDEPENDENT_WORK" || s.role === "ASSESSMENT";
  return { ...base,
    minutes: s.minutes, purpose: F(`teach the ${sectionId} phase as planned.`), objectiveIds: [...plan.objectiveIds],
    script: independent ? [
      { kind: "SAY", text: F("Work alone and check the directions.") },
      { kind: "TEACHER_DO", text: F("Cover the examples and collect individual responses.") },
      { kind: "LEARNERS_DO", text: F("Answer independently."), minutes: learnerMinutes, successLooksLike: F("Each learner attempts the task.") },
    ] : [
      { kind: "SAY", text: F("look at these counters; we will make equal groups."), ...(sectionId === "explicit-teaching" ? { demonstrationRef: "d1" } : {}) },
      { kind: "TEACHER_DO", text: F("hold up twelve counters and make four equal groups."), ...(sectionId === "explicit-teaching" ? { demonstrationRef: "d2" } : {}) },
      { kind: "LEARNERS_DO", text: F("in pairs, build the same groups."), minutes: learnerMinutes, successLooksLike: F("every pair shows four equal groups.") },
    ],
    demonstrations: sectionId === "explicit-teaching" ? (["d1", "d2"] as const).map((exampleId) => ({ exampleId, methodId: exampleId === "d1" ? "D1" : "D2",
      picture: exampleId === "d1" ? { description: F("eight counters in a row, two of them turned over."), total: 8, selected: 2, groups: null, takeGroups: null }
        : { description: F("twelve counters in four circled groups of three, three groups shaded."), total: 12, selected: null, groups: 4, takeGroups: 3 },
      materials: ["counters"],
      steps: [F("count all the counters."), F("count the selected counters.")], learnersShouldNotice: F("the total is the denominator."),
      verifiedSolution: exampleId === "d1" ? { working: F("8 counters, 2 selected. Result: 2/8."), result: "2/8" } : { working: F("12 ÷ 4 = 3. Take 3 groups. 3 × 3 = 9."), result: "9" },
      modelExplanation: F("I made 4 equal groups because the bottom number tells how many groups.") })) : [],
    questions: [{ ask: F("how many groups did you make?"), acceptableResponses: ["4"], likelyError: "3", correction: F("count the groups again, touching each one."), ...(sectionId === "guided-practice" ? { methodId: "D2" } : {}) },
      ...(sectionId === "guided-practice" ? [{ ask: F("how many of the counters are turned over?"), acceptableResponses: ["2"], likelyError: "8", correction: F("count only the turned counters, then all of them."), methodId: "D1" }] : [])],
    errors: [{ errorId: `${sectionId}-reversal`, misconceptionId: plan.misconceptionIds[0] ?? null, likelyResponse: "8/2",
      trigger: F("a learner writes the total on top."), correction: F(independent ? "read your response again." : "the bottom number counts all the equal parts."),
      recheck: { ask: F("which number counts all the counters?"), expectedResponse: "8" } },
      ...(sectionId === "guided-practice" ? [{ errorId: "unequal-grouping", misconceptionId: null, likelyResponse: "groups of 3, 4 and 5",
        trigger: F("a pair makes groups of different sizes."), correction: F("every group must have the same number of counters."),
        recheck: { ask: F("do all your groups have the same number?"), expectedResponse: "yes" } }] : [])],
    checkForUnderstanding: { how: F("ask three pairs to explain their groups."), successLooksLike: F("each pair names both numbers correctly.") },
    transitions: [{ what: F("collect the counters."), minutes: 1 }],
    ...(sectionId === last ? { closure: { summary: F("a fraction of a set counts equal groups."), assignment: F("homework sheet, due next school day."), nextDayReminder: F("bring the homework sheet to mathematics.") } } : {}),
  };
}
