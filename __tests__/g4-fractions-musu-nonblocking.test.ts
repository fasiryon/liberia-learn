/**
 * Owner decision 3 (2026-11-25): the "finish early" Musu activity must not block lesson progression or completion.
 * RED on AU-3 r4-contract (faf16134…): `independent` is ALL_RESPONSES_WRITTEN over six prompts including `ir-musu`, and the
 * player enforces every prompt (lib/learner-experience/progress.ts isSceneComplete). The fix is a drafter revision that moves
 * Musu to the existing optional, NOT_SCORED package EXTENSION task; this test must turn GREEN on that revision, whose source
 * is selected with G4_FRACTIONS_MUSU_SOURCE (default r4-contract) and its folder with G4_FRACTIONS_MUSU_DIR.
 */
import { describe, expect, it } from "vitest";
import { ageBandForGrade } from "@/lib/curriculum/v2/authoringContext";
import { toLessonExperience } from "@/lib/curriculum/v2/compat";
import { parseCandidateLessonV2 } from "@/lib/curriculum/v2/parse";
import { initialProgress, isSceneComplete, recordResponse } from "@/lib/learner-experience/progress";
import { loadCanonicalMaterials, type G4FractionsSource } from "./fixtures/factory/g4FractionsCanonical";

const DIR = process.env.G4_FRACTIONS_MUSU_DIR ?? process.env.G4_FRACTIONS_R4_DIR;
const SOURCE = (process.env.G4_FRACTIONS_MUSU_SOURCE ?? "r4-contract") as G4FractionsSource;
/** The required independent classwork responses (T2 R4-O-3 mapping: five authored classwork items). */
const REQUIRED = ["cw-q1", "cw-q2", "cw-q3", "cw-q4", "cw-q5"];

describe.skipIf(!DIR)("D3: required work completes the lesson without answering Musu", () => {
  const experience = () => {
    const files = loadCanonicalMaterials(DIR!, SOURCE);
    const c = parseCandidateLessonV2(JSON.stringify(JSON.parse(files.find((f) => f.role === "LESSON_CANDIDATE")!.bytes).candidate));
    return toLessonExperience({ identity: { lessonId: "d3", version: "0.0.0", title: c.title, grade: 4, subject: "MATH", unitId: "d3" }, ageBand: ageBandForGrade(4), scenes: c.scenes, labLinks: [],
      assessmentHandoffs: c.assessmentRequests.map((r) => ({ requestId: r.id, player: "ASSESSMENT_PLAYER_V2", scoring: "SERVER_AUTHORITY", objectiveIds: r.objectiveIds, interaction: r.interaction, evidenceType: r.evidenceType, difficulty: r.difficulty, misconceptionIds: r.misconceptionIds, tools: { allowed: r.tools.requested, prohibited: r.tools.prohibited }, offline: r.offline, governedItems: [] })),
      objectives: [], authoring: { releaseId: null, releaseIdentity: null } } as never);
  };
  it("every required classwork prompt is still present (the fix must not drop required work)", () => {
    const scene = experience().scenes.find((s) => s.id === "independent")!;
    const ids = scene.interaction.kind === "FREE_RESPONSE" ? scene.interaction.prompts.map((p) => p.id) : [];
    expect(ids).toEqual(expect.arrayContaining(REQUIRED));
  });
  it("answering only the required prompts completes the independent scene", () => {
    const exp = experience();
    const scene = exp.scenes.find((s) => s.id === "independent")!;
    let progress = initialProgress(exp, "2026-11-25T00:00:00.000Z");
    for (const key of REQUIRED) progress = recordResponse(progress, scene.id, key, "4/7 because I counted the parts");
    expect(isSceneComplete(scene, progress)).toBe(true);
  });
  it("no lesson scene still requires a Musu response", () => {
    const blocking = experience().scenes.flatMap((s) => s.interaction.kind === "FREE_RESPONSE" ? s.interaction.prompts.filter((p) => /musu/i.test(p.id) || /musu/i.test(p.prompt)).map((p) => `${s.id}:${p.id}`) : []);
    expect(blocking).toEqual([]);
  });
});
