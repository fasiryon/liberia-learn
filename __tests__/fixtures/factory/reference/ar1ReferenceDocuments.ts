/**
 * AR1 SAMPLE DOCUMENTS: the teacher guide, answer key and rubric DOCUMENT payloads for
 * order v11, built from the sample items (ar1ReferenceAuthored.ts) and the sample guide
 * (ar1TeacherGuide.ts). Every entry carries the answer, why it is right, the accepted forms,
 * and for rubrics each criterion's levels and a model answer. FIXTURE: not teaching content, not reviewed.
 *
 * References cite only each document's hash dependencies in the frozen order (quality.ts requires that). Finding
 * for T2/Atlas: the order's answer key depends only on the quiz, and the rubric on quiz + follow-up, while
 * packageCheck requires entries for classwork, homework, retention and transfer items too. Those entries are
 * therefore not hash-bound to the resources they answer.
 */
import type { UnitBlueprint } from "@/lib/content-factory/v2/blueprint";
import type { Authored } from "../contractCompletePackage";
import { AR1_REFERENCE_AUTHORED } from "./ar1ReferenceAuthored";
import { AR1_REVERSAL, ar1ReferenceTeacherGuide } from "./ar1TeacherGuide";

const DOC = { textAlternative: "Text document; every diagram is described in words.", keyboardPath: "Read the sections in order, top to bottom.",
  offlineInstructions: "Print the document or copy it into the teacher's planning book; nothing requires electricity." };

function answerOf(a: Authored): string {
  const k = a.key as { kind: string; acceptedAnswers?: string[]; key?: { value: number }; correctOptionId?: string };
  if (k.kind === "SHORT_CONSTRUCTED") return `${k.acceptedAnswers!.join(" or ")}`;
  if (k.kind === "NUMERIC") return String(k.key!.value);
  if (k.kind === "SINGLE_SELECT") return `${a.options!.find((o) => o.optionId === k.correctOptionId)!.text}`;
  throw new Error(`reference_answer_kind_unhandled:${k.kind}`);
}

function entries(blueprint: UnitBlueprint) {
  return blueprint.assessmentPlan.filter((t) => t.itemIds.length > 0).flatMap((t) => {
    const authored = AR1_REFERENCE_AUTHORED[t.id];
    if (!authored || authored.length !== t.itemIds.length) throw new Error(`reference_items_missing:${t.id}`);
    return authored.map((a, i) => ({ taskId: t.id, itemId: t.itemIds[i], a }));
  });
}

export function ar1ReferenceDocuments(blueprint: UnitBlueprint): Record<string, unknown> {
  const all = entries(blueprint);
  const keyed = all.filter(({ a }) => a.key.kind !== "RUBRIC");
  const rubric = all.filter(({ a }) => a.key.kind === "RUBRIC");

  const answerKey = { kind: "DOCUMENT", title: "Answer key: fractions of a set (Grade 4, objective 4)", ...DOC, references: ["g4-frac-obj4-quiz"],
    sections: keyed.map(({ itemId, a }) => {
      const wrong = (a.optionFeedback ?? []).map((f) => `If a learner chose "${a.options!.find((o) => o.optionId === f.optionId)!.text}": ${f.text}`);
      const probe = a.misconceptionDetection ? ` Watch this item: an answer with the numbers swapped shows the ${AR1_REVERSAL} misconception; record it and use the appendix intervention.` : "";
      const optional = itemId.includes("-extension-") ? " Optional enrichment: a worked solution for the teacher; it is never scored and never affects mastery." : "";
      return { heading: itemId, text: [`Correct answer: ${answerOf(a)}.`, `Why: ${a.explanation}`, ...wrong].join(" ") + probe + optional };
    }) };

  const rubricDoc = { kind: "DOCUMENT", title: "Rubric: explaining and applying fractions of a set", ...DOC, references: ["g4-frac-obj4-quiz", "g4-frac-obj4-quiz-followup"],
    sections: rubric.map(({ itemId, a }) => {
      const r = (a.key as unknown as { rubric: { criteria: { title: string; levels: { points: number; descriptor: string }[] }[] } }).rubric;
      const criteria = r.criteria.map((c) => `${c.title}: ${c.levels.map((l) => `${l.points} point${l.points === 1 ? "" : "s"} = ${l.descriptor}`).join("; ")}.`);
      return { heading: itemId, text: [`Task: ${a.prompt}`, "Score each criterion separately, then add the points.", ...criteria, `Model answer: ${a.modelAnswer}`, `Marking note: ${a.explanation}`].join(" ") };
    }) };

  const g = ar1ReferenceTeacherGuide();
  const phase = (p: (typeof g.phases)[number]) => ({ heading: `${p.sectionId} (${p.minutes} minutes)`, text: [
    `Purpose: ${p.purpose}`,
    ...p.script.map((l) => l.kind === "SAY" ? `Say: "${l.text}"` : l.kind === "TEACHER_DO" ? `Do: ${l.text}` : `Learners (${l.minutes} min): ${l.text} Success looks like: ${l.successLooksLike}`),
    ...p.demonstrations.map((d) => `Demonstration ${d.exampleId}: ${d.steps.join(" ")} Worked solution: ${d.verifiedSolution.working} Learners should notice: ${d.learnersShouldNotice}${d.modelExplanation ? ` Model explanation: "${d.modelExplanation}"` : ""}`),
    ...p.questions.map((q) => `Ask: ${q.ask} Accept: ${q.acceptableResponses.join(", ")}. If a learner says ${q.likelyError}: ${q.correction}`),
    ...p.errors.map((e) => `Likely error${e.misconceptionId ? ` (${e.misconceptionId})` : ""}: ${e.trigger} Correct it: ${e.correction} Recheck: ${e.recheck.ask} Expect ${e.recheck.expectedResponse}.`),
    `Check for understanding: ${g.phases.indexOf(p) >= 0 ? p.checkForUnderstanding.how : ""} Success: ${p.checkForUnderstanding.successLooksLike}`,
    ...("closure" in p && p.closure ? [`Closure: ${p.closure.summary} ${p.closure.assignment} ${p.closure.nextDayReminder}`] : []),
  ].join("\n") });
  const teacherGuide = { kind: "DOCUMENT", title: "Teacher guide: fractions of a set (Grade 4, 45 minutes)", ...DOC, references: ["g4-frac-obj4-lesson"],
    sections: [
      { heading: "Objectives and prior knowledge", text: [...g.preface.objectives.map((o) => `${o.objectiveId}: ${o.explanation}`), ...g.preface.priorKnowledge].join("\n") },
      { heading: "Materials and preparation", text: [...g.preface.materials.map((m) => `${m.item} (${m.quantity}): ${m.use} Offline substitute: ${m.offlineSubstitute}.`), ...g.preface.substitutions, ...g.preface.preparation].join("\n") },
      { heading: "Printable resources", text: g.preface.printables.map((p) => `${p.title}: ${p.purpose} ${p.content}`).join("\n") },
      ...g.phases.map(phase),
      { heading: "Administration of tasks", text: g.appendix.administration.map((a) => `${a.taskResourceId} (${a.window}, ${a.scoring}${a.scheduledMinutes ? `, ${a.scheduledMinutes} minutes` : `, ${a.advisoryDuration}`}): ${a.instructions} Accommodations: ${a.accommodations.join(" ")}`).join("\n") },
      { heading: "Marking guide", text: g.appendix.marking.join("\n") },
      { heading: "Misconception support", text: g.appendix.intervention.map((i) => `When: ${i.trigger} Do: ${i.action} Recheck: ${i.recheck.ask} Expect ${i.recheck.expectedResponse}.`).join("\n") + `\nGoverned misconception: ${AR1_REVERSAL}.` },
      { heading: "Differentiation and accessibility", text: [...g.appendix.differentiation.support, ...g.appendix.differentiation.language, ...g.appendix.differentiation.stretch, ...g.appendix.accessibility.map((x) => `${x.need}: ${x.adaptation}`)].join("\n") },
      { heading: "Offline delivery and follow-up", text: [...g.appendix.offlineSteps, ...g.appendix.followUp].join("\n") },
    ] };

  return { "g4-frac-obj4-teacher-guide": teacherGuide, "g4-frac-obj4-answer-key": answerKey, "g4-frac-obj4-rubric": rubricDoc };
}
