"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Flag, MessageCircleQuestion } from "lucide-react";

import { LessonQuizPanel } from "@/components/student/LessonQuizPanel";
import { ProblemReveal } from "@/components/student/ProblemRevealSection";
import { UnitSequenceSidebar } from "@/components/student/UnitSequenceSidebar";
import { StudentLessonHelpPanel } from "@/components/student/StudentLessonHelpPanel";
import LessonLabPanel from "@/components/labs/LessonLabPanel";
import { PencilButtonFloat } from "@/components/ui/PencilButton";
import { gradeToTutorBand } from "@/lib/ai/studentLessonSupport";
import { tutorActionForQuestion, type TutorIdentity } from "@/lib/ai/tutor/contextContract";
import { lessonDurationLabel, renderSimpleMarkdown, selectLessonBody } from "@/lib/lessons";
import { LessonHero, LessonInlineImage, type HeroImageMetaLike, type InlineIllustrationLike } from "@/components/lesson/LessonImage";
import { LessonFullscreenButton } from "@/components/lesson/LessonFullscreenButton";
import { exitLessonFullscreen } from "@/lib/lesson/fullscreen";
import { getLessonLabLinks } from "@/lib/lessons/labLinks";
import { enqueueOfflineRequest } from "@/lib/offline-queue";
import { RECOVERY_COPY } from "@/lib/offline/recoveryCopy";
import { loadLessonProgress, removeLessonProgress, saveLessonProgress } from "@/lib/offline/lessonProgress";
import { cacheLessonSession, loadCachedLessonSession } from "@/lib/offline/lessonSession";
import { loadCachedLesson, removeCachedLesson } from "@/lib/lesson-offline-cache";
import { projectStudentLessonPayload } from "@/lib/curriculum/studentLessonProjection";
import { LessonUnavailable, NativeLessonRuntimeView } from "@/components/learner-experience/LessonRuntimeV2";
import { loadCachedNativeLesson, loadLessonDelivery } from "@/lib/learner-experience/lessonRuntimeClient";
import type { LessonRouteTarget, LessonRuntimeResolution } from "@/lib/learner-experience/lessonRuntime";
import { SaveForOfflineButton } from "@/components/SaveForOfflineButton";
import { LessonAudioPlayer, type LessonAudioPart } from "@/components/student/LessonAudioPlayer";
import { StuckHelper } from "@/components/adaptive/StuckHelper";
import { CodeSubmit } from "@/components/grading/CodeSubmit";
import { AILiteracySubmit } from "@/components/grading/AILiteracySubmit";
import type { LabId } from "@/lib/labs/types";
import type { PseudoLab, SimulationDefinition } from "@/lib/schemas/labSimulation";
import { looksLikeHtml } from "@/lib/lessons";
import { lessonMoments, markPictures, stagedMoments, takePictures } from "@/lib/learner-experience/lessonMoments";
import { isAnswered } from "@/lib/student/exitTicket";
import { FocusedHeader } from "@/components/experience/FocusedLearning";
import { SubjectPicture } from "@/components/student/SubjectPicture";
import { LessonSteps, useLessonPosition, type LessonStep } from "@/components/experience/LessonSteps";
import { LessonNotes, MomentText, MomentView, SlideScreen } from "@/components/experience/LessonMoment";
import { StateNotice } from "@/components/experience/StateNotice";
import { Chip } from "@/components/experience/Frame";

type ExitTicketQuestion = {
  /** Its place in the stored list. Absent only in a copy saved by an older version. */
  index?: number;
  question: string;
  type: "mcq" | "short_answer";
  choices?: string[];
  standardCode?: string;
};

type LessonResponse = {
  id: string;
  curriculumContentId?: string;
  contentId: string;
  contentVersion?: string | null;
  contentHash?: string | null;
  title: string;
  subject: string;
  grade: number;
  teacherName: string;
  classFormat: string;
  schoolName: string;
  bodyStandard: string | null;
  bodyBlock: string | null;
  body: string | null;
  deliveryProfile: {
    exitTicket?: {
      questions?: ExitTicketQuestion[];
    };
  } | null;
  objectives: string[];
  heroImage?: { url: string; meta: HeroImageMetaLike } | null;
  inlineIllustrations?: InlineIllustrationLike[] | null;
  imageCategory?: string | null;
  pseudoLabs: PseudoLab[];
  simulationDefinitions: SimulationDefinition[];
  status: "not_started" | "in_progress" | "completed";
  completedAt: string | null;
  audio?: {
    id?: string;
    storageUrl?: string | null;
    voice?: string;
    durationSeconds?: number | null;
    contentVersion?: string;
    status: "NOT_GENERATED" | "PENDING" | "PROCESSING" | "GENERATED" | "STALE" | "FAILED";
    estimatedCostUsd?: number;
    audioParts?: LessonAudioPart[] | null;
  };
  activeVideo?: {
    id: string;
    title: string;
    description: string | null;
    storageUrl: string;
    thumbnailUrl: string | null;
    durationSeconds: number;
    fileSize: number;
    viewCount: number;
    uploadedAt: string;
    teacherName: string;
  } | null;
  codeExercises?: Array<{
    id: string;
    promptId: string;
    title: string;
    description: string;
    starterCode: string;
    languageId: number;
    testCases: Array<{ stdin: string }>;
    difficulty: string;
  }>;
  aiLiteracyExercises?: Array<{
    id: string;
    promptId: string;
    title: string;
    type: string;
    scenario: string;
    studentPromptInstruction: string | null;
    rubricCriteria: Array<{ key: string; label: string; weight: number }>;
  }>;
  takeawaySummary: string | null;
  problemSets: Array<{
    id: string;
    sectionId: string;
    label: string | null;
    studentPrompt: string;
    workingSpace: string | null;
  }>;
};

type TutorMessage = {
  role: "student" | "assistant";
  text: string;
  sources?: Array<{ id: string; title: string; sourceLabel: string | null }>;
  context?: TutorIdentity;
  generatedPractice?: boolean;
};

type SimulationValue = number | string | boolean | string[];
type LessonMode = "read" | "slides" | "listen" | "video";
const LOOK_LABEL = { read: "Read", slides: "Slides", listen: "Listen" } as const;

export type LessonProgressState = {
  scrollPosition: number;
  lastReadSection: string;
};

export function parseLessonProgressState(raw: string): LessonProgressState | null {
  try {
    const parsed = JSON.parse(raw) as Partial<LessonProgressState>;
    return {
      scrollPosition:
        typeof parsed.scrollPosition === "number" ? parsed.scrollPosition : 0,
      lastReadSection:
        typeof parsed.lastReadSection === "string"
          ? parsed.lastReadSection
          : "overview",
    };
  } catch {
    return null;
  }
}

export function persistLessonProgressState(
  storage: Pick<Storage, "setItem">,
  key: string,
  progress: LessonProgressState
) {
  storage.setItem(key, JSON.stringify(progress));
}

export function clearLessonProgressState(
  storage: Pick<Storage, "removeItem">,
  key: string
) {
  storage.removeItem(key);
}

export function persistLessonMode(storage: Pick<Storage, "setItem">, mode: LessonMode) {
  storage.setItem("lesson_mode", mode);
}

export function readPersistedLessonMode(storage: Pick<Storage, "getItem">): LessonMode {
  const value = storage.getItem("lesson_mode");
  return value === "slides" || value === "listen" || value === "read" ? value : "read";
}

export async function trackLessonModeChanged(
  fetcher: typeof fetch,
  input: { contentId: string | null; lessonId: string; mode: LessonMode }
) {
  await fetcher("/api/track", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      eventType: "LESSON_MODE_CHANGED",
      contentId: input.contentId,
      metadata: {
        lessonId: input.lessonId,
        mode: input.mode,
      },
    }),
  });
}

function simulationDefaultState(definition: SimulationDefinition): Record<string, SimulationValue> {
  return Object.fromEntries(
    definition.inputs.map((input) => [
      input.key,
      input.defaultValue ?? (input.type === "toggle" ? false : input.type === "order" ? input.options ?? [] : input.min ?? 0),
    ])
  );
}

function renderFractionBar(numerator: number, denominator: number) {
  const safeNumerator = Math.max(0, Math.min(numerator, denominator));
  return (
    <div className="grid grid-cols-8 gap-1">
      {Array.from({ length: denominator }, (_, index) => (
        <div
          key={`${numerator}-${denominator}-${index}`}
          className={`h-5 rounded ${index < safeNumerator ? "bg-[var(--ll-yellow-soft)]" : "bg-[var(--ll-surface)]"}`}
        />
      ))}
    </div>
  );
}

function simulationFeedback(
  definition: SimulationDefinition,
  state: Record<string, SimulationValue>
): { summary: string; detail: string; visual?: ReactNode } {
  if (definition.rendererKey === "fraction_bar_visualizer") {
    const numeratorA = Number(state.numeratorA ?? 0);
    const denominatorA = Math.max(1, Number(state.denominatorA ?? 1));
    const numeratorB = Number(state.numeratorB ?? 0);
    const denominatorB = Math.max(1, Number(state.denominatorB ?? 1));
    const valueA = numeratorA / denominatorA;
    const valueB = numeratorB / denominatorB;
    const summary =
      Math.abs(valueA - valueB) < 0.0001
        ? "The fractions are equal."
        : valueA > valueB
          ? `Fraction A (${numeratorA}/${denominatorA}) is greater.`
          : `Fraction B (${numeratorB}/${denominatorB}) is greater.`;
    const detail = `Benchmark check: ${valueA >= 0.5 ? "Fraction A is at or above one-half" : "Fraction A is below one-half"}, and ${valueB >= 0.5 ? "Fraction B is at or above one-half." : "Fraction B is below one-half."}`;

    return {
      summary,
      detail,
      visual: (
        <div className="space-y-3">
          <div>
            <p className="mb-1 text-xs font-semibold uppercase tracking-[0.2em] text-[var(--ll-text-muted)]">Fraction A</p>
            {renderFractionBar(numeratorA, denominatorA)}
          </div>
          <div>
            <p className="mb-1 text-xs font-semibold uppercase tracking-[0.2em] text-[var(--ll-text-muted)]">Fraction B</p>
            {renderFractionBar(numeratorB, denominatorB)}
          </div>
        </div>
      ),
    };
  }

  if (definition.rendererKey === "plant_growth_slider") {
    const light = Number(state.light ?? 0);
    const water = Number(state.water ?? 0);
    const average = (light + water) / 2;
    const summary = average >= 7 ? "Strong growth conditions" : average >= 4 ? "Fair growth conditions" : "Weak growth conditions";
    const detail =
      light < 4 || water < 4
        ? "At least one condition is too low, so the plant struggles to make enough food."
        : "Both light and water are high enough to support healthier growth.";
    return { summary, detail };
  }

  if (definition.rendererKey === "water_cycle_sequence") {
    const stages = Array.isArray(state.stages) ? state.stages.map(String) : [];
    const expected = ["evaporation", "condensation", "collection"];
    const correct = stages.join("|") === expected.join("|");
    return {
      summary: correct ? "The sequence is correct." : "The sequence needs adjustment.",
      detail: correct
        ? "Water evaporates, condenses into droplets, and then collects."
        : "Try placing evaporation before condensation, then end with collection.",
    };
  }

  return {
    summary: definition.fallbackStaticVisual,
    detail: definition.explanation,
  };
}

function SimulationCard({ definition }: { definition: SimulationDefinition }) {
  const [state, setState] = useState<Record<string, SimulationValue>>(() => simulationDefaultState(definition));
  const feedback = simulationFeedback(definition, state);

  function updateValue(key: string, value: SimulationValue) {
    setState((current) => ({ ...current, [key]: value }));
  }

  function moveOrderItem(key: string, index: number, direction: -1 | 1) {
    const current = Array.isArray(state[key]) ? [...(state[key] as string[])] : [];
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= current.length) return;
    [current[index], current[targetIndex]] = [current[targetIndex], current[index]];
    updateValue(key, current);
  }

  return (
    <article className="rounded-xl border border-emerald-500/20 bg-[var(--ll-bg)]/60 p-5">
      <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ll-yellow)]">
        <span className="rounded-full bg-[var(--ll-yellow)]/15 px-3 py-1 font-semibold">{definition.simulationType.replace(/_/g, " ")}</span>
        <span>Interactive support</span>
      </div>
      <h3 className="mt-3 text-lg font-semibold text-[var(--ll-text)]">{definition.title}</h3>
      <p className="mt-2 text-sm text-[var(--ll-text)]">{definition.objective}</p>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
        <div className="space-y-3">
          {definition.inputs.map((input) => {
            const value = state[input.key];
            if (input.type === "range") {
              return (
                <label key={input.key} className="block rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)]/70 p-3">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm font-medium text-[var(--ll-text)]">{input.label}</span>
                    <span className="text-xs text-[var(--ll-text)]">{String(value)}</span>
                  </div>
                  <input
                    type="range"
                    min={input.min}
                    max={input.max}
                    step={input.step ?? 1}
                    value={typeof value === "number" ? value : Number(value ?? input.min ?? 0)}
                    onChange={(event) => updateValue(input.key, Number(event.target.value))}
                    className="mt-3 min-h-11 w-full accent-emerald-400"
                  />
                </label>
              );
            }

            if (input.type === "toggle") {
              return (
                <label key={input.key} className="flex min-h-11 items-center justify-between rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)]/70 p-3 text-sm text-[var(--ll-text)]">
                  <span>{input.label}</span>
                  <input
                    type="checkbox"
                    checked={Boolean(value)}
                    onChange={(event) => updateValue(input.key, event.target.checked)}
                    className="h-5 w-5"
                  />
                </label>
              );
            }

            if (input.type === "choice" || input.type === "step") {
              return (
                <label key={input.key} className="block rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)]/70 p-3">
                  <span className="text-sm font-medium text-[var(--ll-text)]">{input.label}</span>
                  <select
                    value={String(value ?? input.options?.[0] ?? "")}
                    onChange={(event) => updateValue(input.key, event.target.value)}
                    className="mt-3 min-h-11 w-full rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)]/80 px-3 py-2 text-sm text-[var(--ll-text)]"
                  >
                    {(input.options ?? []).map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </label>
              );
            }

            if (input.type === "order") {
              const items = Array.isArray(value) ? (value as string[]) : [];
              return (
                <div key={input.key} className="rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)]/70 p-3">
                  <p className="text-sm font-medium text-[var(--ll-text)]">{input.label}</p>
                  <div className="mt-3 space-y-2">
                    {items.map((item, index) => (
                      <div key={`${item}-${index}`} className="flex items-center justify-between rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)]/80 px-3 py-2 text-sm text-[var(--ll-text)]">
                        <span>{item}</span>
                        <div className="flex gap-2">
                          <button type="button" onClick={() => moveOrderItem(input.key, index, -1)} className="min-h-11 min-w-11 rounded-full border border-[var(--ll-border)] px-3 py-1 text-xs text-[var(--ll-text)]">
                            Up
                          </button>
                          <button type="button" onClick={() => moveOrderItem(input.key, index, 1)} className="min-h-11 min-w-11 rounded-full border border-[var(--ll-border)] px-3 py-1 text-xs text-[var(--ll-text)]">
                            Down
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            }

            return null;
          })}
        </div>

        <div className="rounded-xl border border-emerald-500/20 bg-[var(--ll-yellow)]/10 p-4">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--ll-yellow)]">What the simulation shows</p>
          <p className="mt-3 text-base font-semibold text-[var(--ll-text)]">{feedback.summary}</p>
          <p className="mt-2 text-sm text-[var(--ll-text)]">{feedback.detail}</p>
          {feedback.visual ? <div className="mt-4">{feedback.visual}</div> : null}
          <div className="mt-4 space-y-2 text-sm text-[var(--ll-text)]">
            <p><span className="font-semibold text-[var(--ll-text)]">Student guide:</span> Try one change at a time, then explain what changed.</p>
            <p><span className="font-semibold text-[var(--ll-text)]">Guardian guide:</span> {definition.guardianGuide ?? "Use the fallback explanation if no shared device is available."}</p>
            <p><span className="font-semibold text-[var(--ll-text)]">Fallback:</span> {definition.fallbackStaticVisual}</p>
          </div>
        </div>
      </div>
    </article>
  );
}


type ActiveVideo = NonNullable<LessonResponse["activeVideo"]>;

function VideoSection({
  video,
  contentId,
  lessonId,
}: {
  video: ActiveVideo;
  contentId: string;
  lessonId: string;
}) {
  const isOnline = typeof navigator !== "undefined" ? navigator.onLine : true;
  const watchIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    void fetch("/api/track", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        eventType: "VIDEO_PLAYBACK_STARTED",
        contentId,
        metadata: { lessonId, videoId: video.id },
      }),
    }).catch(() => {});
  }, [contentId, lessonId, video.id]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;

    // Only report real progress: a paused, finished, or offline video sends
    // nothing, which saves data and battery on metered connections.
    let lastSentSecs = -1;
    function sendWatch() {
      if (!el) return;
      const watchedSecs = Math.round(el.currentTime);
      if (watchedSecs === lastSentSecs || (typeof navigator !== "undefined" && !navigator.onLine)) return;
      lastSentSecs = watchedSecs;
      void fetch(`/api/student/video/${video.id}/watch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          watchedSecs,
          totalSecs: Math.round(el.duration || video.durationSeconds || 0),
        }),
      }).catch(() => {});
    }

    watchIntervalRef.current = setInterval(sendWatch, 30000);
    el.addEventListener("ended", sendWatch);
    el.addEventListener("pause", sendWatch);

    return () => {
      if (watchIntervalRef.current) clearInterval(watchIntervalRef.current);
      el.removeEventListener("ended", sendWatch);
      el.removeEventListener("pause", sendWatch);
    };
  }, [video.id, video.durationSeconds]);

  if (!isOnline) {
    return (
      <section className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-5 text-center text-sm text-amber-400">
        Video requires an internet connection. Connect to watch this lesson video.
      </section>
    );
  }

  return (
    <section className="rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)]/80 p-4 sm:p-5">
      <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--ll-pink)]">
        Lesson introduction by {video.teacherName}
      </p>
      <h2 className="mt-2 text-lg font-semibold text-[var(--ll-text)]">{video.title}</h2>
      {video.description ? (
        <p className="mt-1 text-sm text-[var(--ll-text-muted)]">{video.description}</p>
      ) : null}
      <video
        ref={videoRef}
        className="mt-4 w-full rounded-xl border border-[var(--ll-border)] bg-[var(--ll-graphite)]"
        controls
        preload="metadata"
        poster={video.thumbnailUrl ?? undefined}
        src={video.storageUrl}
      />
      <p className="mt-2 text-xs text-[var(--ll-text-faint)]">
        {video.viewCount} student{video.viewCount !== 1 ? "s" : ""} watched this video
      </p>
    </section>
  );
}

/**
 * Assigned lesson route. A native Lesson Experience V2 lesson (server-authorized through the delivery
 * seam) plays in Lesson Player V2; every other lesson keeps the existing delivery below.
 */
export default function LessonDeliveryClient({ lessonId, enabledToolIds = [] }: { lessonId: string; enabledToolIds?: readonly string[] }) {
  const [native, setNative] = useState<LessonRuntimeResolution | null>(null);
  const [contentId, setContentId] = useState<string | null>(null);
  const target = useMemo<LessonRouteTarget | null>(() => (contentId ? { kind: "SCHEDULED_WORK", scheduledWorkId: lessonId, contentId } : null), [lessonId, contentId]);
  const onNative = useCallback((resolved: LessonRuntimeResolution, resolvedContentId: string) => { setContentId(resolvedContentId); setNative(resolved); }, []);
  if (native?.kind === "NATIVE" && target) return <NativeLessonRuntimeView lesson={native} target={target} exitHref="/student/today" enabledToolIds={enabledToolIds} />;
  if (native?.kind === "UNAVAILABLE") return <LessonUnavailable reason={native.reason} exitHref="/student/today" />;
  return (
    <div className="ll3-scope ll3-focus" data-legacy-lesson="assigned">
      <ScheduledLessonDelivery lessonId={lessonId} onNative={onNative} />
    </div>
  );
}

function ScheduledLessonDelivery({ lessonId, onNative }: { lessonId: string; onNative: (resolved: LessonRuntimeResolution, contentId: string) => void }) {
  const [lesson, setLesson] = useState<LessonResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitMessage, setSubmitMessage] = useState<string | null>(null);
  const [helpPanelOpen, setHelpPanelOpen] = useState(false);
  const tutorFocusRef = useRef<{ lessonId: string; question: string } | null>(null);
  const [openLabId, setOpenLabId] = useState<LabId | null>(null);
  const [toolkitOpen, setToolkitOpen] = useState(false);
  const [mode, setMode] = useState<LessonMode>("read");
  const [tutorQuestion, setTutorQuestion] = useState("");
  const [tutorMessages, setTutorMessages] = useState<TutorMessage[]>([]);
  const [tutorLoading, setTutorLoading] = useState(false);
  const [handedIn, setHandedIn] = useState<"online" | "device" | null>(null);
  const [flagPanelOpen, setFlagPanelOpen] = useState(false);
  const [flagNote, setFlagNote] = useState("");
  const [flagSubmitting, setFlagSubmitting] = useState(false);
  const [flagDone, setFlagDone] = useState(false);
  const slideFullscreenRef = useRef<HTMLDivElement | null>(null);
  const hasRestoredProgressRef = useRef(false);
  const restoredRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    async function loadLesson() {
      try {
        // Exact scheduled-work lookup goes directly to the governed seam; the legacy work API cannot gate native reachability.
        const resolved = await loadLessonDelivery({ kind: "SCHEDULED_WORK", scheduledWorkId: lessonId });
        if (resolved.kind === "NATIVE" || resolved.kind === "UNAVAILABLE" || (resolved.kind === "NO_DELIVERY" && resolved.status !== "OFFLINE" && resolved.status !== 404)) {
          if (!cancelled) {
            if (resolved.kind !== "NATIVE" && !(resolved.kind === "UNAVAILABLE" && resolved.reason === "LOAD_FAILED")) {
              // The pupil never waits for the device's storage: it can hang, and the answer is already known.
              void loadCachedLessonSession<{ contentId: string }>(lessonId).then((ref) => ref?.contentId && removeCachedLesson(ref.contentId)).catch(() => {});
            }
            const contentId = resolved.kind === "NATIVE" ? resolved.identity.contentId : "";
            if (resolved.kind === "NATIVE") void cacheLessonSession(lessonId, { contentId, contentVersion: resolved.identity.lessonVersion, contentHash: null }).catch(() => {});
            onNative(resolved.kind === "NO_DELIVERY" ? { kind: "UNAVAILABLE", reason: "NOT_FOUND" } : resolved, contentId);
          }
          return;
        }
        if (resolved.kind === "NO_DELIVERY" && resolved.status === "OFFLINE") throw new Error("Lesson unavailable offline");
        // Today content-id links retain the existing legacy work path only for a plain 404.
        // Explicit native denials/errors are terminal above; the work API still rejects native rows.
        const response = await fetch(`/api/student/work/${lessonId}`);
        const data = await response.json();
        if (!response.ok) {
          if (!cancelled) onNative({ kind: "UNAVAILABLE", reason: "NOT_FOUND" }, "");
          return;
        }
        if (!cancelled) {
          setLesson(data);
          setError(null);
          void cacheLessonSession(lessonId, data).catch(() => {});
        }
      } catch (loadError: any) {
        const cachedReference = await loadCachedLessonSession<{
          contentId: string;
          contentVersion: string | null;
          contentHash: string | null;
        }>(lessonId).catch(() => null);
        if (cachedReference?.contentId) {
          // A saved native lesson opens read-only in the player; a legacy copy keeps the delivery below.
          const cachedNative = await loadCachedNativeLesson({ kind: "SCHEDULED_WORK", scheduledWorkId: lessonId, contentId: cachedReference.contentId });
          if (cachedNative.kind === "NATIVE" || (cachedNative.kind === "UNAVAILABLE" && cachedNative.reason !== "OFFLINE_NOT_CACHED")) {
            if (!cancelled) onNative(cachedNative, cachedReference.contentId);
            return;
          }
          const trusted = await loadCachedLesson(cachedReference.contentId);
          if (trusted && !cancelled) {
            const metadata = trusted.metadata ?? {};
            const payload = projectStudentLessonPayload(trusted.payload);
            const trustedLesson: LessonResponse = {
              id: lessonId,
              contentId: cachedReference.contentId,
              contentVersion: cachedReference.contentVersion,
              contentHash: cachedReference.contentHash,
              title: String(payload.title ?? cachedReference.contentId),
              subject: String(metadata.subject ?? "GENERAL"),
              grade: Number(metadata.grade ?? 0),
              teacherName: "Teacher",
              classFormat: "standard",
              schoolName: "School",
              bodyStandard: typeof payload.body_standard === "string" ? payload.body_standard : typeof payload.body === "string" ? payload.body : null,
              bodyBlock: typeof payload.body_block === "string" ? payload.body_block : typeof payload.body === "string" ? payload.body : null,
              body: typeof payload.body === "string" ? payload.body : typeof payload.lessons === "string" ? payload.lessons : JSON.stringify(payload),
              deliveryProfile: null,
              objectives: Array.isArray(payload.objectives) ? payload.objectives.map(String) : [],
              pseudoLabs: Array.isArray(payload.pseudoLabs) ? payload.pseudoLabs as PseudoLab[] : [],
              simulationDefinitions: Array.isArray(payload.simulationDefinitions) ? payload.simulationDefinitions as SimulationDefinition[] : [],
              status: "not_started",
              completedAt: null,
              audio: (trusted.audio as LessonResponse["audio"]) ?? { status: "NOT_GENERATED" },
              activeVideo: null,
              takeawaySummary: typeof payload.takeawaySummary === "string" ? payload.takeawaySummary : null,
              problemSets: [],
            };
            setLesson(trustedLesson);
            setError(null);
            return;
          }
        }
        if (!cancelled) {
          setError(loadError?.message ?? "Failed to load lesson.");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    loadLesson();
    return () => {
      cancelled = true;
    };
  }, [lessonId, onNative]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    setMode(readPersistedLessonMode(window.localStorage));
  }, []);

  // One body for every way of using the lesson, so Read, Slides and Listen always show the same place.
  const body = useMemo(() => (lesson ? selectLessonBody({ body: lesson.body, body_standard: lesson.bodyStandard, body_block: lesson.bodyBlock }, lesson.classFormat, "read") : ""), [lesson]);
  const isHtml = useMemo(() => looksLikeHtml(body), [body]);
  const sequence = useMemo(() => {
    if (!lesson || !body.trim() || isHtml) return { steps: [], notes: [], pictures: new Map<string, number[]>() };
    const found = takePictures(lessonMoments(markPictures(body, (lesson.inlineIllustrations ?? []).map((item) => item.position)), lesson.title, lesson.takeawaySummary));
    return { ...stagedMoments(found.moments), pictures: found.pictures };
  }, [lesson, body, isHtml]);

  const exitTicketQuestions = useMemo(() => lesson?.deliveryProfile?.exitTicket?.questions ?? [], [lesson]);
  const look = mode === "video" || (mode === "slides" && (isHtml || !sequence.steps.length)) ? "read" : mode;
  const aiTutorEnabled = process.env.NEXT_PUBLIC_ENABLE_AI_TUTOR !== "false";
  const lessonProgressKey = useMemo(() => `lesson_progress_${lessonId}`, [lessonId]);
  const availableLabs = useMemo(() => {
    if (!lesson) return [] as Array<{ labId: LabId; label: string }>;
    return getLessonLabLinks({ subject: lesson.subject, grade: lesson.grade });
  }, [lesson]);

  const questions = useMemo(() => exitTicketQuestions.map((question, index) => ({ ...question, index: question.index ?? index })), [exitTicketQuestions]);
  const answeredCount = questions.filter(({ index }) => isAnswered(answers[index])).length;
  // A lesson of a few words is read on its opening page; it does not need a page of its own.
  const shortLesson = sequence.steps.length === 1 && sequence.steps[0].blocks.length <= 3 && !sequence.pictures.size;
  const moments = shortLesson ? [] : sequence.steps;
  const readingIds = isHtml ? ["lesson-text"] : moments.map((moment) => moment.id);
  const practiceIds = lesson ? [
    ...lesson.problemSets.map((problem) => `problem-${problem.id}`),
    ...((lesson.codeExercises?.length ?? 0) > 0 ? ["code-exercises"] : []),
    ...((lesson.aiLiteracyExercises?.length ?? 0) > 0 ? ["ai-literacy"] : []),
    ...(lesson.pseudoLabs.length > 0 ? ["lab-activity"] : []),
    ...(lesson.simulationDefinitions.length > 0 ? ["simulations"] : []),
  ] : [];
  const questionIds = questions.map(({ index }) => `question-${index + 1}`);
  const ids = lesson ? ["overview", ...(lesson.activeVideo ? ["lesson-video"] : []), ...readingIds, ...practiceIds, ...questionIds, "hand-in", "lesson-quiz"] : [];
  const afterReading = [...practiceIds, ...questionIds, "hand-in"][0];
  const position = useLessonPosition(ids, lesson ? lesson.id : null, { "lesson-content": readingIds[0], "exit-ticket": questionIds[0] ?? "hand-in" });

  const persistLessonProgress = useCallback(() => {
    if (typeof window === "undefined" || !lesson || lesson.status === "completed") return;
    const payload: LessonProgressState = {
      scrollPosition: window.scrollY,
      lastReadSection: position.id,
    };
    persistLessonProgressState(window.sessionStorage, lessonProgressKey, payload);
    // Answers go only to the learner's own part of the device, never to the tab storage that the next learner could read.
    void saveLessonProgress(lessonId, { ...payload, ...(Object.keys(answers).length ? { draft: { version: lesson.contentVersion ?? null, answers } } : {}) }).catch(() => {});
  }, [answers, position.id, lesson, lessonId, lessonProgressKey]);

  const goToAssessmentFromSlides = async () => {
    try {
      await exitLessonFullscreen();
    } catch {
      // Continue to the assessment even if the browser denies fullscreen exit.
    }
    if (afterReading) position.go(afterReading);
  };

  const openLessonLab = useCallback((labId: LabId) => {
    setOpenLabId(labId);
    setToolkitOpen(true);
    void fetch("/api/track", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        eventType: "LAB_OPENED",
        contentId: lesson?.contentId ?? null,
        metadata: {
          labId,
          lessonId,
        },
      }),
    }).catch(() => {});
  }, [lesson?.contentId, lessonId]);

  const changeMode = useCallback((nextMode: LessonMode) => {
    setMode(nextMode);
    if (typeof window !== "undefined") {
      persistLessonMode(window.localStorage, nextMode);
    }
    void trackLessonModeChanged(fetch, {
      contentId: lesson?.contentId ?? null,
      lessonId,
      mode: nextMode,
    }).catch(() => {});
  }, [lesson?.contentId, lessonId]);

  // Opening Listen asks for the recording once. While one is being made it looks again, slowly and for two minutes
  // at most: every request costs the pupil data and the school a place in the queue.
  const audioFor = mode === "listen" && lesson && lesson.audio?.status !== "GENERATED" ? lesson.id : null;
  useEffect(() => {
    if (!audioFor) return;
    let stopped = false, asked = 0, timer: number | undefined;
    const ask = async () => {
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      asked += 1;
      const data = await fetch(`/api/student/lessons/${audioFor}/audio`, { method: "POST" }).then((response) => (response.ok ? response.json() : null)).catch(() => null);
      if (stopped || !data?.audio) return;
      const status = data.status ?? data.audio.status;
      setLesson((current) => (current ? { ...current, audio: { ...data.audio, status } } : current));
      if ((status === "PENDING" || status === "PROCESSING") && asked < 7) timer = window.setTimeout(() => void ask(), 20_000);
    };
    void ask();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [audioFor]);

  useEffect(() => {
    if (!lesson || typeof window === "undefined" || hasRestoredProgressRef.current) return;
    hasRestoredProgressRef.current = true;

    const saved = window.sessionStorage.getItem(lessonProgressKey);
    void loadLessonProgress(lessonId).then((durable) => {
      const parsed = durable ?? (saved ? parseLessonProgressState(saved) : null);
      if (parsed) {
        position.restore(parsed.lastReadSection);
        const draft = durable?.draft;
        if (draft && draft.version === (lesson.contentVersion ?? null)) setAnswers((typed) => ({ ...draft.answers, ...typed }));
      } else if (saved) {
      clearLessonProgressState(window.sessionStorage, lessonProgressKey);
      }
    }).catch(() => {}).finally(() => { restoredRef.current = true; });
  }, [lesson, lessonId, lessonProgressKey, position]);

  // Each new step or answer is saved within a moment, but never before the saved place has been read back.
  useEffect(() => {
    if (!restoredRef.current) return;
    const wait = window.setTimeout(persistLessonProgress, 300);
    return () => window.clearTimeout(wait);
  }, [persistLessonProgress]);

  useEffect(() => {
    if (!lesson || typeof window === "undefined") return;

    const interval = window.setInterval(() => {
      persistLessonProgress();
    }, 30000);
    const handleVisibility = () => {
      if (document.visibilityState === "hidden") persistLessonProgress();
    };
    const handleBeforeUnload = () => persistLessonProgress();

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("beforeunload", handleBeforeUnload);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [lesson, persistLessonProgress]);

  useEffect(() => {
    tutorFocusRef.current = null;
    setTutorMessages([]);
    setTutorQuestion("");
  }, [lesson?.id]);

  async function submitTutorQuestion(questionOverride?: string) {
    if (!lesson || tutorLoading) return;

    const prompt = (questionOverride ?? tutorQuestion).trim();
    if (!prompt) return;

    const action = tutorActionForQuestion(prompt);
    const priorFocus = tutorFocusRef.current?.lessonId === lesson.id ? tutorFocusRef.current.question : undefined;
    if (action === "explain" || !priorFocus) tutorFocusRef.current = { lessonId: lesson.id, question: prompt };
    setTutorMessages((current) => [...current, { role: "student", text: prompt }]);
    setTutorQuestion("");
    setTutorLoading(true);

    try {
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        setTutorMessages((current) => [
          ...current,
          { role: "assistant", text: "Tutor help is unavailable offline. Reconnect to ask this question." },
        ]);
        return;
      }

      const response = await fetch("/api/student/tutor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tutorContext: tutorMessages.filter((message) => message.role === "assistant" && message.context).at(-1)?.context ?? {
            lessonId: lesson.id,
            contentId: lesson.contentId,
            ...(lesson.contentVersion ? { lessonVersion: lesson.contentVersion } : {}),
          },
          tutorAction: action,
          ...(action !== "explain" && priorFocus ? { focusQuestion: priorFocus } : {}),
          question: prompt,
        }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error ?? "Tutor unavailable.");
      setTutorMessages((current) => [...current, { role: "assistant", text: data.explanation ?? "No response available.", sources: data.sources, context: data.tutorContext, generatedPractice: tutorActionForQuestion(prompt) === "practice" && !data.hadFallback }]);
    } catch (tutorError: any) {
      setTutorMessages((current) => [...current, { role: "assistant", text: tutorError?.message ?? "Tutor unavailable right now." }]);
    } finally {
      setTutorLoading(false);
    }
  }

  async function submitLessonFlag() {
    if (!lesson || flagSubmitting) return;
    setFlagSubmitting(true);
    try {
      await fetch(`/api/student/lesson/${lesson.contentId}/flag`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note: flagNote }),
      });
      setFlagDone(true);
      setFlagPanelOpen(false);
      setFlagNote("");
    } catch {
      // best-effort
    } finally {
      setFlagSubmitting(false);
    }
  }

  async function handleSubmitExitTicket() {
    if (!lesson || submitting || (questions.length > 0 && !answeredCount)) return;
    setSubmitting(true);
    setSubmitMessage(null);

    try {
      const exitTicketAnswers = questions.map(({ index }) => ({ questionIndex: index, answer: answers[index] ?? null }));
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        // Offline completion must name the exact release the learner used;
        // the server rejects completions without it, so do not queue one.
        if (!lesson.contentId || !lesson.contentVersion) {
          setSubmitMessage("This lesson can only be completed online. Your answers are kept on this page; reconnect to finish.");
          return;
        }
        await enqueueOfflineRequest({
          type: "lesson-complete",
          endpoint: "/api/student/sync",
          payload: {
            scheduledWorkId: lesson.id,
            exitTicketAnswers,
            clientUpdatedAt: new Date().toISOString(),
          },
          resourceType: "lesson_progress",
          resourceId: lesson.id,
          operationType: "progress.complete",
          contentId: lesson.contentId,
          contentVersion: lesson.contentVersion ?? null,
          contentHash: lesson.contentHash ?? null,
          dedupeKey: `lesson-complete:${lesson.id}`,
        });
        setHandedIn("device");
        return;
      }
      const response = await fetch(`/api/student/lessons/${lesson.id}/complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ exitTicketAnswers }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error ?? "Failed to complete lesson.");
      if (typeof window !== "undefined") {
        clearLessonProgressState(window.sessionStorage, lessonProgressKey);
      }
      void removeLessonProgress(lessonId).catch(() => {});
      setLesson((current) => (current ? { ...current, status: "completed", completedAt: data?.completedAt ?? new Date().toISOString() } : current));
      setHandedIn("online");
    } catch (submitError: any) {
      setSubmitMessage(submitError?.message ?? "Failed to complete lesson.");
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return <div className="grid min-h-dvh place-items-center px-4"><div className="w-full max-w-xl"><StateNotice kind="loading" title="Opening your lesson…">Checking your assigned lesson.</StateNotice></div></div>;
  }
  if (error || !lesson) {
    return <div className="grid min-h-dvh place-items-center px-4"><div className="w-full max-w-xl"><StateNotice kind="error" title="This lesson did not open" action={<a href="/student/today" className="ll3-btn" data-primary="">Back to Today</a>}>{error ?? "Lesson not found."}</StateNotice></div></div>;
  }

  const subjectLabel = lesson.subject.replace(/_/g, " ").toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
  // During the final questions the pupil works alone: the tutor comes back once the answers are in.
  const answering = (position.id === "hand-in" || questionIds.includes(position.id)) && questions.length > 0;
  const finished = lesson.status === "completed";
  const done = finished || handedIn !== null;
  const tutorOpen = aiTutorEnabled && !(answering && !done);
  const minutes = Math.ceil(body.replace(/<[^>]+>/g, " ").split(/\s+/).filter(Boolean).length / 200);
  const flagControl = <>
          <button type="button" aria-expanded={flagPanelOpen} disabled={flagDone} onClick={() => setFlagPanelOpen((open) => !open)} className="ll3-btn w-full">
            <Flag size={18} aria-hidden="true" /> {flagDone ? "Teacher told" : "Tell my teacher I need help"}
          </button>
          {flagPanelOpen && !flagDone && (
            <div className="ll3-panel grid max-w-xl gap-2">
              <p className="font-semibold">Flag for teacher help</p>
              <label htmlFor="flag-note" className="text-sm text-[var(--ll-text-muted)]">Optional: what are you struggling with?</label>
              <textarea
                id="flag-note"
                value={flagNote}
                onChange={(e) => setFlagNote(e.target.value)}
                rows={2}
                className="w-full rounded-xl border border-[var(--ll-border-strong)] bg-[var(--ll-bg)] px-3 py-2 text-base text-[var(--ll-text)]"
              />
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={submitLessonFlag} disabled={flagSubmitting} className="ll3-btn" data-primary="">
                  {flagSubmitting ? "Flagging…" : "Send to my teacher"}
                </button>
                <button type="button" onClick={() => setFlagPanelOpen(false)} className="ll3-btn">Cancel</button>
              </div>
            </div>
          )}
          {flagDone && <p role="status" className="text-sm">Flag sent. Your teacher has been notified.</p>}
  </>;
  const support = <>
    <section aria-labelledby="assigned-help"><h2 id="assigned-help">Get help</h2>
      <div className="mt-2 grid gap-2">
        {tutorOpen ? <button type="button" aria-label="Ask the tutor" aria-expanded={helpPanelOpen} onClick={() => setHelpPanelOpen(true)} className="ll3-btn w-full"><MessageCircleQuestion size={18} aria-hidden="true" /> Ask the tutor</button> : null}
        {availableLabs.map((lab) => (
          <button key={lab.labId} type="button" onClick={() => openLessonLab(lab.labId)} className="ll3-btn w-full">{lab.label}</button>
        ))}
        {flagControl}
      </div>
    </section>
    {lesson.objectives.length > 0 && <details className="ll6-notes"><summary>Lesson goals</summary><ul>{lesson.objectives.map((objective, index) => <li key={index}>{objective}</li>)}</ul></details>}
    <LessonNotes notes={sequence.notes} />
  </>;

  const tools = <>
    <div className="ll3-modes" role="group" aria-label="How to use this lesson">
      {(isHtml || !moments.length ? ["read", "listen"] as const : ["read", "slides", "listen"] as const).map((entry) => (
        <button key={entry} type="button" onClick={() => changeMode(entry)} aria-pressed={look === entry}>{LOOK_LABEL[entry]}</button>
      ))}
    </div>
    {look === "listen" && <div className="ll6-listen">
      <LessonAudioPlayer audio={lesson.audio} contentId={lesson.contentId} lessonId={lesson.id} />
              {lesson.audio?.status === "GENERATED" && (lesson.audio?.storageUrl || lesson.audio?.audioParts?.length) ? (
                <div className="mt-3 flex flex-wrap gap-2 text-xs">
                  {[0.75, 1, 1.25, 1.5].map((speed) => (
                    <button
                      key={speed}
                      type="button"
                      className="rounded-full border border-[var(--ll-border)] px-3 py-1 text-[var(--ll-text-muted)]"
                      onClick={() => {
                        const audio = document.querySelector<HTMLAudioElement>('[data-lesson-audio-player] audio, audio');
                        if (audio) audio.playbackRate = speed;
                      }}
                    >
                      {speed}x
                    </button>
                  ))}
                </div>
              ) : null}
      {lesson.audio?.storageUrl && lesson.audio.status === "GENERATED" ? <a href={lesson.audio.storageUrl} download className="ll3-btn">Download audio</a> : null}
    </div>}
  </>;

  const momentSteps = moments.map((moment): LessonStep => {
    const pictures = (sequence.pictures.get(moment.id) ?? []).map((at) => <LessonInlineImage key={at} illustration={lesson.inlineIllustrations![at]} />);
    const viewOf = <MomentView moment={moment} headingId={`${moment.id}-h`} look={look === "slides" ? "slides" : "read"} subject={lesson.subject} pictures={pictures.length ? pictures : undefined} />;
    return { id: moment.id, stage: moment.stage, title: moment.title, ownHeading: true, ...(look === "slides" ? { group: "slides" } : {}),
      content: look === "slides"
        ? <SlideScreen rootRef={slideFullscreenRef} moments={moments} position={position}
            topActions={<LessonFullscreenButton targetRef={slideFullscreenRef} />}
            lastAction={<button type="button" onClick={goToAssessmentFromSlides} className="ll3-btn" data-primary="">{practiceIds.length ? "Go to practice" : questions.length ? "Go to assessment" : "Finish"}</button>}>{viewOf}</SlideScreen>
        : viewOf };
  });

  const steps: LessonStep[] = [
    { id: "overview", stage: "DISCOVER", title: "Start", ownHeading: true, content: <div className="ll6-start">
      <div className="lesson-head"><SubjectPicture subject={lesson.subject} /><h1 id="overview-h" tabIndex={-1} className="ll3-title">{lesson.title}</h1></div>
      <p className="ll3-muted">{subjectLabel}, Grade {lesson.grade}. {lessonDurationLabel(lesson.classFormat)}{minutes > 1 ? `, about ${minutes} minutes of reading` : ""}. Assigned by {lesson.teacherName}.</p>
      {finished && <StateNotice kind="preview" title="You finished this lesson" compact>You can read it again any time.</StateNotice>}
      {lesson.heroImage?.url ? <LessonHero url={lesson.heroImage.url} meta={lesson.heroImage.meta} /> : null}
      {lesson.objectives.length > 0 && <section aria-labelledby="lesson-goals"><h2 id="lesson-goals" className="ll6-sub">In this lesson you will</h2><ul className="ll6-goals">{lesson.objectives.map((objective, index) => <li key={index}>{objective}</li>)}</ul></section>}
      {shortLesson && <MomentText blocks={sequence.steps[0].blocks} />}
      <div className="ll6-start-foot">
        {lesson.contentId ? <UnitSequenceSidebar contentId={lesson.contentId} scheduledWorkId={lessonId} /> : null}
        <SaveForOfflineButton contentId={lesson.contentId} lessonData={{ metadata: null, payload: { title: lesson.title, body: lesson.body } }} />
      </div>
    </div> },
    ...(lesson.activeVideo ? [{ id: "lesson-video", stage: "DISCOVER" as const, title: "Watch the introduction", content: <VideoSection video={lesson.activeVideo} contentId={lesson.contentId} lessonId={lesson.id} /> }] : []),
    ...(isHtml ? [{ id: "lesson-text", stage: "LEARN" as const, title: lesson.title, content: <div className="ll3-reading ll6-text" dangerouslySetInnerHTML={{ __html: renderSimpleMarkdown(body) }} /> }] : momentSteps),
    ...lesson.problemSets.map((problem, index): LessonStep => ({ id: `problem-${problem.id}`, stage: "PRACTICE", keep: true, title: lesson.problemSets.length > 1 ? `Practice problem ${index + 1}` : "Practice problem",
      content: <><p className="ll3-muted mb-3">Try it on paper first. Practice does not count towards your mark.</p><ProblemReveal lessonId={lesson.id} problemSet={problem} /></> })),
    ...(practiceIds.includes("code-exercises") ? [{ id: "code-exercises", stage: "PRACTICE" as const, keep: true, title: "Coding exercise", content: <><p className="ll3-muted">Write Python code and run it against test cases. Your submission is graded automatically.</p>
          <div className="mt-4 space-y-6">
            {lesson.codeExercises!.map((ex) => (
              <CodeSubmit
                key={ex.id}
                lessonId={lesson.curriculumContentId ?? lesson.id}
                promptId={ex.promptId}
                prompt={`${ex.title}\n\n${ex.description}`}
                language="python"
                testCases={ex.testCases.map((tc, i) => ({
                  stdin: tc.stdin,
                  label: `Sample ${i + 1}`,
                }))}
              />
            ))}
          </div>
</> }] : []),
    ...(practiceIds.includes("ai-literacy") ? [{ id: "ai-literacy", stage: "PRACTICE" as const, keep: true, title: "Think about AI", content: <><p className="ll3-muted">There is no single right answer for most of these.</p>
          <div className="mt-4 space-y-6">
            {lesson.aiLiteracyExercises!.map((ex) => (
              <AILiteracySubmit
                key={ex.id}
                lessonId={lesson.id}
                exerciseId={ex.id}
                promptId={ex.promptId}
                title={ex.title}
                type={ex.type as "prompt_engineering" | "bias_detection" | "ethics_scenario" | "output_critique"}
                scenario={ex.scenario}
                studentPromptInstruction={ex.studentPromptInstruction}
                rubricCriteria={ex.rubricCriteria}
              />
            ))}
          </div>
</> }] : []),
    ...(practiceIds.includes("lab-activity") ? [{ id: "lab-activity", stage: "PRACTICE" as const, title: "Lab activity", content: 
          <div className="mt-4 space-y-4">
            {lesson.pseudoLabs.map((lab) => (
              <article key={lab.id} className="rounded-xl border border-[var(--ll-silver)]/20 bg-[var(--ll-bg)]/60 p-5">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ll-silver)]">
                  <span className="rounded-full bg-[var(--ll-silver-soft)] px-3 py-1 font-semibold">{lab.labType.replace(/_/g, " ")}</span>
                  <span>{lab.resourceLevel} resource</span>
                  <span>{lab.offlineCapable ? "Offline capable" : "Needs connectivity"}</span>
                </div>
                <h3 className="mt-3 text-lg font-semibold text-[var(--ll-text)]">{lab.title}</h3>
                <p className="mt-2 text-sm text-[var(--ll-text)]">{lab.objective}</p>
                <div className="mt-4 grid gap-4 lg:grid-cols-2">
                  <div className="rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)]/70 p-4">
                    <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--ll-text-muted)]">Student steps</p>
                    <ol className="mt-3 space-y-2 text-sm text-[var(--ll-text)]">
                      {lab.procedureSteps.map((step, index) => (
                        <li key={`${lab.id}-step-${index}`} className="rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)]/70 px-3 py-3">
                          {index + 1}. {step}
                        </li>
                      ))}
                    </ol>
                  </div>
                  <div className="space-y-3">
                    <div className="rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)]/70 p-4 text-sm text-[var(--ll-text)]">
                      <p className="font-semibold text-[var(--ll-text)]">Materials</p>
                      <p className="mt-2">{lab.requiredMaterials.join(", ")}</p>
                    </div>
                    <div className="rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)]/70 p-4 text-sm text-[var(--ll-text)]">
                      <p className="font-semibold text-[var(--ll-text)]">Timing</p>
                      <p className="mt-2">Setup {lab.setupTimeMinutes} min, run {lab.runTimeMinutes} min, cleanup {lab.cleanupTimeMinutes} min.</p>
                    </div>
                    <div className="rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)]/70 p-4 text-sm text-[var(--ll-text)]">
                      <p className="font-semibold text-[var(--ll-text)]">What to notice</p>
                      <p className="mt-2">{lab.expectedObservation}</p>
                    </div>
                    <div className="rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)]/70 p-4 text-sm text-[var(--ll-text)]">
                      <p className="font-semibold text-[var(--ll-text)]">If materials are limited</p>
                      <p className="mt-2">{lab.fallbackIfNoMaterials}</p>
                    </div>
                    {lab.guardianHomeVariant ? (
                      <div className="rounded-xl border border-amber-500/20 bg-[var(--ll-yellow-soft)] p-4 text-sm text-[var(--ll-yellow)]">
                        <p className="font-semibold text-[var(--ll-text)]">Home variant for a guardian</p>
                        <p className="mt-2">{lab.guardianHomeVariant}</p>
                      </div>
                    ) : null}
                  </div>
                </div>
              </article>
            ))}
          </div>
 }] : []),
    ...(practiceIds.includes("simulations") ? [{ id: "simulations", stage: "PRACTICE" as const, keep: true, title: "Interactive simulation", content: 
          <div className="mt-4 space-y-4">
            {lesson.simulationDefinitions.map((definition) => (
              <SimulationCard key={definition.id} definition={definition} />
            ))}
          </div>
 }] : []),
    ...questions.map((question, at): LessonStep => ({ id: `question-${question.index + 1}`, stage: "SHOW", title: `Question ${at + 1}`,
      content: <fieldset className="ll6-question" disabled={done}>
        <legend>{question.question}</legend>
        {question.type === "mcq" ? <div className="ll6-choices">{(question.choices ?? []).map((choice, choiceIndex) => (
          <label key={choiceIndex}><input type="radio" name={`exit-ticket-${question.index}`} checked={answers[question.index] === String(choiceIndex)}
            onChange={() => setAnswers((current) => ({ ...current, [question.index]: String(choiceIndex) }))} /><span>{choice}</span></label>))}</div>
          : <textarea aria-label="Your answer" rows={6} value={answers[question.index] ?? ""} placeholder="Write your answer here"
              onChange={(event) => setAnswers((current) => ({ ...current, [question.index]: event.target.value }))} />}
      </fieldset> })),
    { id: "hand-in", stage: "SHOW", title: done ? (handedIn === "device" ? "Saved on this device" : "Lesson finished") : questions.length ? "Check and hand in" : "Finish the lesson",
      content: <div className="ll6-hand-in">
        {done ? <>
          <p role="status">{handedIn === "device" ? RECOVERY_COPY.saved : questions.length ? "Your answers are with your teacher." : "Your teacher can see that you finished it."}</p>
          <div className="flex flex-wrap gap-3"><a href="/student/today" className="ll3-btn" data-primary="">Back to Today</a><button type="button" className="ll3-btn" onClick={() => position.go("lesson-quiz")}>Extra practice (optional)</button></div>
        </> : <>
          {questions.length > 0 ? <>
            <p>You answered {answeredCount} of {questions.length}. {answeredCount < questions.length ? "Questions you leave out count as wrong." : "You can still change an answer."}</p>
            <ul className="ll6-check">{questions.map((question, at) => <li key={question.index}><button type="button" onClick={() => position.go(`question-${question.index + 1}`)} data-answered={isAnswered(answers[question.index]) ? "" : undefined}>
              <span>Question {at + 1}</span><span>{isAnswered(answers[question.index]) ? "Answered" : "Not answered"}</span></button></li>)}</ul>
          </> : <p>This lesson has no questions. Finishing it tells your teacher that you worked through it. It is not a mark.</p>}
          <div><button type="button" onClick={handleSubmitExitTicket} disabled={submitting || (questions.length > 0 && !answeredCount)} className="ll3-btn" data-primary="">
            {submitting ? "Sending…" : questions.length ? "Hand in my answers" : "Finish lesson"}</button></div>
          {submitMessage ? <p role="alert">{submitMessage}</p> : null}
        </>}
      </div> },
    { id: "lesson-quiz", stage: "PRACTICE", extra: true, keep: true, title: "Extra practice", content: <div className="grid gap-4"><p className="ll3-muted">Optional. It helps you see what to go over again.</p>
          <LessonQuizPanel
            lessonId={lesson.id}
            lessonStatus={lesson.status}
            contentId={lesson.contentId}
            contentVersion={lesson.contentVersion}
            contentHash={lesson.contentHash}
          />
          {/* NR-14B: Adaptive stuck detection — mounts alongside the quiz panel */}
          <StuckHelper
            lessonId={lesson.contentId}
            lessonTitle={lesson.title}
            subject={lesson.subject}
            strandKey={lesson.subject.toLowerCase()}
            grade={lesson.grade}
            gradeBand={gradeToTutorBand(lesson.grade) === "lower" ? "lower" : "upper"}
            lessonBody={lesson.body ?? ""}
            onAiTutor={aiTutorEnabled ? () => setHelpPanelOpen(true) : undefined}
          />
    </div> },
  ];

  return (
    <>
    <FocusedHeader backHref="/student/today" backLabel="Back to Today" title={lesson.title} context={subjectLabel}
      extra={finished ? <Chip tone="success">Completed</Chip> : undefined}
      progress={{ value: (Math.min(position.index + 1, steps.length - 1) / (steps.length - 1)) * 100, label: "Position in this lesson" }} />
    <LessonSteps steps={steps} position={position} support={support} tools={tools} finished={finished} stageLabels={questions.length ? undefined : { SHOW: "Finish" }} />
      <StudentLessonHelpPanel
        open={tutorOpen && helpPanelOpen}
        onClose={() => setHelpPanelOpen(false)}
        lessonTitle={lesson.title}
        subject={lesson.subject}
        grade={lesson.grade}
        question={tutorQuestion}
        onQuestionChange={setTutorQuestion}
        onQuestionSubmit={submitTutorQuestion}
        messages={tutorMessages}
        loading={tutorLoading}
      />
      <LessonLabPanel
        open={openLabId !== null}
        onClose={() => {
          setOpenLabId(null);
          setToolkitOpen(false);
        }}
        labId={openLabId}
        lessonId={lesson.id}
      />
      {availableLabs.length > 0 ? (
        <div className="sm:hidden">
          <PencilButtonFloat
            onClick={() => openLessonLab(availableLabs[0].labId)}
            active={toolkitOpen}
          />
        </div>
      ) : null}
    </>
  );
}
