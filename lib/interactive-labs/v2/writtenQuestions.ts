import { fromInteractiveLab, isCertifiedStudentLab } from "@/lib/learner-experience/labExperience";
import { getInteractiveLabDefinition } from "./registry";
import type { InteractiveLabDefinition, LabState } from "./types";

/** Written questions a teacher marks. The lab never marks them. Change a prompt only with a new version number. */
type WrittenQuestion = Readonly<{ id: string; version: number; grades: readonly number[]; prompt: string }>;
export type LabQuestion = Readonly<{ prompt: string; lab: { labId: string; labVersion: string; questionId: string; questionVersion: number } }>;

const WRITTEN_QUESTIONS: Readonly<Record<string, readonly WrittenQuestion[]>> = Object.freeze({
  "mount-coffee-hydropower": [
    { id: "low-river", version: 1, grades: [4], prompt: "In which months was it hardest to keep the lights on? Why?" },
    { id: "same-height-less-power", version: 1, grades: [4], prompt: "In the dry months the water behind the dam looks just as high. Why does the station make less electricity?" },
    { id: "fair-choice", version: 1, grades: [4], prompt: "Who did you switch off first? Was that fair? Say why." },
    { id: "river-and-machines", version: 3, grades: [9], prompt: "In July and August the river brings 557 m³ of water a second, and one machine can use 107.5 m³ a second. Why can the station not use all the water? Say how many machines were ready in your year, and use units." },
    { id: "who-keeps-power", version: 2, grades: [9], prompt: "Which places did you keep on in January and February, and why?" },
    { id: "repair-choice", version: 1, grades: [9], prompt: "When did you repair machine 3, or why did you not? What did that choice change in your year?" },
    { id: "better-mix", version: 2, grades: [9], prompt: "Which mix of power would you recommend for the model city, and why? Use one number from the rainy months and one from the dry months. Name one limit and one trade-off. For this exercise, imagine that solar panels give more power on clear dry-season days, cost money to install, use no fuel, and need stored energy or another source at night." },
  ],
});

/** A teacher's link to a 3D lab, kept on the scheduled lesson. Automatic suggestions never carry `runtime`. */
export type LinkedLab = { labId: string; labVersion: string; title: string; runtime: "INTERACTIVE_V2" };

/** The lab, only when pupils may really open this version. */
export function openableLab(labId: unknown): InteractiveLabDefinition<LabState> | null {
  const definition = typeof labId === "string" ? getInteractiveLabDefinition(labId) : null;
  return definition && isCertifiedStudentLab(fromInteractiveLab(definition)) ? definition : null;
}

export const linkedLabEntry = (lab: InteractiveLabDefinition<LabState>): LinkedLab =>
  ({ labId: lab.id, labVersion: lab.version, title: lab.title ?? lab.id, runtime: "INTERACTIVE_V2" });

/** Labs on this lesson that have a newer version than the teacher linked. They give no questions and do not open until the link is renewed. */
export function outdatedLinkedLabs(suggestedLabs: unknown): { labId: string; title: string }[] {
  if (!Array.isArray(suggestedLabs)) return [];
  return suggestedLabs.flatMap((entry: Partial<LinkedLab> | null) => {
    const lab = entry?.runtime === "INTERACTIVE_V2" ? openableLab(entry.labId) : null;
    return lab && lab.version !== entry?.labVersion ? [{ labId: lab.id, title: lab.title ?? lab.id }] : [];
  });
}

/** Questions from the 3D labs a teacher linked to this lesson. A lab whose version has changed since then gives none. */
export function linkedLabQuestions(suggestedLabs: unknown, grade: number | null | undefined): LabQuestion[] {
  if (!Array.isArray(suggestedLabs) || typeof grade !== "number") return [];
  return suggestedLabs.flatMap((entry: Partial<LinkedLab> | null) => {
    const lab = entry?.runtime === "INTERACTIVE_V2" ? openableLab(entry.labId) : null;
    if (!lab || lab.version !== entry?.labVersion) return [];
    return (WRITTEN_QUESTIONS[lab.id] ?? []).filter((question) => question.grades.includes(grade))
      .map((question) => ({ prompt: question.prompt, lab: { labId: lab.id, labVersion: lab.version, questionId: question.id, questionVersion: question.version } }));
  });
}
