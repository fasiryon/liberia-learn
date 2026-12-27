/**
 * Client for item-scoped keyless formative feedback (T2 M1 ruling 12-18: same-item retry on the learner path).
 * Only a CURRENT, online, server-delivered CONTENT lesson asks; anything else gets no requester, so the player
 * says that the choice is saved and promises nothing. A reply is used only when it answers exactly the item and choice asked; otherwise null.
 */
import type { LessonRuntimeAvailability, LessonRuntimeIdentity } from "@/lib/learner-experience/lessonRuntime";
import type { LessonRouteTarget } from "@/lib/learner-experience/lessonRoute";

type FormativeRuntime = Readonly<{ identity: LessonRuntimeIdentity; availability: LessonRuntimeAvailability; target: LessonRouteTarget }>;
export type FormativeFeedbackReply = Readonly<{ matchesKey: boolean; feedback: string }>;

/** This kind of lesson can give feedback, whether or not it can be asked for now (offline, or an older saved copy). */
export function offersFormativeFeedback(runtime: FormativeRuntime | undefined): boolean {
  return runtime?.target.kind === "CONTENT" && !!runtime.identity.lessonId && typeof runtime.identity.lessonVersion === "string" && !!runtime.identity.lessonVersion;
}

export function formativeFeedbackRequester(runtime: FormativeRuntime | undefined, online: boolean, fetchImpl: typeof fetch = (input, init) => fetch(input, init)):
  ((itemId: string, index: number) => Promise<FormativeFeedbackReply | null>) | undefined {
  if (!runtime || !online || runtime.availability !== "CURRENT" || runtime.target.kind !== "CONTENT") return undefined;
  const lessonId = runtime.identity.lessonId, version = runtime.identity.lessonVersion;
  if (!lessonId || typeof version !== "string" || !version) return undefined;
  return async (itemId, index) => {
    try {
      const response = await fetchImpl(`/api/student/lessons/${encodeURIComponent(lessonId)}/formative-feedback`, {
        method: "POST", credentials: "same-origin", cache: "no-store", headers: { "content-type": "application/json" },
        body: JSON.stringify({ version, itemId, selectedIndex: index }),
      });
      if (!response.ok) return null;
      const body = await response.json() as Record<string, unknown>;
      if (body.itemId !== itemId || body.selectedIndex !== index || typeof body.matchesKey !== "boolean" || typeof body.feedback !== "string" || !body.feedback.trim()) return null;
      return { matchesKey: body.matchesKey, feedback: body.feedback };
    } catch { return null; }
  };
}
