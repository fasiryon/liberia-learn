"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useParams } from "next/navigation";
import Link from "next/link";
import { trackEvent, EVENTS } from "@/lib/trackEvent";
import {
  cacheLessonContent,
  loadCachedLesson,
  refreshLessonAvailability,
  removeCachedLesson,
} from "@/lib/lesson-offline-cache";
import { LessonAudioPlayer, type LessonAudioPart } from "@/components/student/LessonAudioPlayer";
import { getLessonLabLinks } from "@/lib/lessons/labLinks";
import { looksLikeHtml, renderSimpleMarkdown } from "@/lib/lessons";
import { projectStudentLessonPayload } from "@/lib/curriculum/studentLessonProjection";
import { UnitSequenceSidebar } from "@/components/student/UnitSequenceSidebar";
import { LessonFullscreenButton } from "@/components/lesson/LessonFullscreenButton";
import { LessonUnavailable, NativeLessonRuntimeView } from "@/components/learner-experience/LessonRuntimeV2";
import { resolveLessonRuntime, unavailableReasonForStatus, type LessonRouteTarget, type LessonRuntimeResolution } from "@/lib/learner-experience/lessonRuntime";
import { loadLessonDelivery } from "@/lib/learner-experience/lessonRuntimeClient";

import { exitLessonFullscreen } from "@/lib/lesson/fullscreen";
import { lessonMoments, stagedMoments } from "@/lib/learner-experience/lessonMoments";
import { FocusedHeader } from "@/components/experience/FocusedLearning";
import { SubjectPicture } from "@/components/student/SubjectPicture";
import { LessonSteps, useLessonPosition, type LessonStep } from "@/components/experience/LessonSteps";
import { LessonNotes, MomentText, MomentView, SlideScreen } from "@/components/experience/LessonMoment";
import { ExitQuestionField } from "@/components/student/ExitQuestionField";
import { isAnswered, LESSON_ANSWERS_MISSING, type ExitAnswer, type ExitQuestion } from "@/lib/student/exitTicket";
import { StateNotice } from "@/components/experience/StateNotice";
import { Chip } from "@/components/experience/Frame";

type LessonMode = "read" | "slides" | "listen";
const LOOK_LABEL = { read: "Read", slides: "Slides", listen: "Listen" } as const;
type CompletionRecord = "RECORDED" | "DEVICE_ONLY" | "SENDING" | "FAILED" | "QUESTIONS" | null;

type LessonMetadata = {
  grade?: number;
  subject?: string;
  moeAlignments?: string[];
  teacherCreated?: boolean;
  finalQuestions?: ExitQuestion[];
  [key: string]: unknown;
};

type AudioScript = {
  mode?: string;
  script?: string;
  fallbackText?: string;
};

type LessonPayload = {
  title?: string;
  objectives?: string[];
  activities?: string[];
  body?: string;
  body_standard?: string;
  body_block?: string;
  content?: string;
  lessonFormat?: string;
  slideDeckSpecs?: Array<{ deckTitle?: string; slides?: Array<{ slideNumber: number; title: string; bullets: string[]; teacherNote?: string }> }>;
  audioScriptSpecs?: AudioScript[];
  [key: string]: unknown;
};

type LessonAudio = {
  id?: string;
  storageUrl?: string | null;
  status: string;
  durationSeconds?: number | null;
  estimatedCostUsd?: number;
  audioParts?: LessonAudioPart[] | null;
};

export default function LessonViewerClient({ enabledToolIds = [] }: { enabledToolIds?: readonly string[] }) {
  const router = useRouter();
  const params = useParams();
  const contentId = params.contentId as string;

  const [loading, setLoading] = useState(true);
  const [metadata, setMetadata] = useState<LessonMetadata | null>(null);
  const [payload, setPayload] = useState<LessonPayload | null>(null);
  const [audio, setAudio] = useState<LessonAudio | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [completed, setCompleted] = useState(false);
  const [servedFromCache, setServedFromCache] = useState(false);
  // Native Lesson Experience V2: what the server (or a signed offline copy) says this lesson is.
  const [runtime, setRuntime] = useState<LessonRuntimeResolution | null>(null);
  const target = useMemo<LessonRouteTarget>(() => ({ kind: "CONTENT", contentId }), [contentId]);
  // What the completion button actually achieved: recorded by the server, kept on this device, or failed.
  const [completionRecord, setCompletionRecord] = useState<CompletionRecord>(null);

  useEffect(() => {
    if (!contentId) return;

    trackEvent(EVENTS.LESSON_VIEW, { contentId });

    async function loadLesson() {
      // Lesson Experience V2: the server delivery seam decides whether this is a released native lesson.
      // Anything it does not deliver (legacy lessons, other content, offline) keeps the existing path below.
      const delivered = await loadLessonDelivery(target);
      if (delivered.kind === "NATIVE" || delivered.kind === "UNAVAILABLE") {
        // Here and below, the pupil never waits for the device's storage: it can hang, and the answer is already known.
        if (delivered.kind === "UNAVAILABLE" && delivered.reason !== "LOAD_FAILED") void removeCachedLesson(contentId);
        setRuntime(delivered);
        return;
      }
      let res: Response;
      try {
        res = await fetch(`/api/curriculum/${contentId}`);
      } catch {
        const cached = await loadCachedLesson(contentId);
        // A cached native lesson is the server's learner projection: the runtime re-runs the strict learner
        // rebuild on it (re-projecting a projection would fail closed and hide a valid saved lesson).
        const cachedPayload = cached?.payload as Record<string, unknown> | undefined;
        if (cached && cachedPayload && "lessonExperience" in cachedPayload) {
          setMetadata(cached.metadata);
          setRuntime(resolveLessonRuntime({ payload: cachedPayload, source: "CACHE", target, contentVersion: typeof cached.metadata?.version === "string" ? cached.metadata.version : null }));
          setServedFromCache(true);
          return;
        }
        if (cached) {
          setMetadata(cached.metadata);
          setPayload(projectStudentLessonPayload(cached.payload));
          setAudio((cached.audio as LessonAudio | undefined) ?? null);
          setServedFromCache(true);
        } else {
          setError("This lesson isn't available offline yet. Please connect to the internet to load it for the first time.");
          setRuntime({ kind: "UNAVAILABLE", reason: "OFFLINE_NOT_CACHED" });
        }
        return;
      }

      if (res.status === 401 || res.status === 403) {
        void removeCachedLesson(contentId);
        router.push("/login");
        return;
      }
      if (!res.ok) {
        const rejection = await res.json().catch(() => null);
        if (rejection?.offlineManifest) {
          // The refresh also stores the signed withdrawal, so it always runs first.
          void refreshLessonAvailability(rejection.offlineManifest).then((refreshed) => refreshed || removeCachedLesson(contentId));
        } else {
          void removeCachedLesson(contentId);
        }
        setError("This lesson is no longer available.");
        setRuntime({ kind: "UNAVAILABLE", reason: unavailableReasonForStatus(res.status) });
        return;
      }
      const data = await res.json().catch(() => null);
      if (!data) {
        setError("The lesson response was invalid. Please try again.");
        return;
      }
      setMetadata(data.metadata);
      setPayload(data.payload);
      setRuntime(resolveLessonRuntime({ payload: data.payload, source: "NETWORK", target, contentVersion: typeof data.metadata?.version === "string" ? data.metadata.version : null }));
      setAudio(data.audio ?? null);
      cacheLessonContent(
        contentId,
        { metadata: data.metadata, payload: data.payload, audio: data.audio ?? null },
        data.offlineManifest
      );
    }

    loadLesson().finally(() => setLoading(false));
  }, [contentId, router, target]);

  const handleComplete = async (exitTicketAnswers: readonly ExitAnswer[]) => {
    trackEvent(EVENTS.LESSON_COMPLETE, { contentId });
    setCompleted(true);
    // Teacher-created lessons aren't on the timetable, so completion must be
    // recorded explicitly — feeds StudentProgress → certificate/digest/league.
    // Library lessons have no completion writer here: say so instead of implying a record.
    if (!metadata?.teacherCreated) { setCompletionRecord("DEVICE_ONLY"); return; }
    setCompletionRecord("SENDING");
    try {
      const response = await fetch(`/api/student/teacher-lessons/${contentId}/complete`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ exitTicketAnswers }) });
      // A saved copy from before the questions were shown: trying again without them can never succeed.
      const refused = response.ok ? null : await response.json().catch(() => null);
      setCompletionRecord(response.ok ? "RECORDED" : refused?.code === LESSON_ANSWERS_MISSING ? "QUESTIONS" : "FAILED");
    } catch {
      setCompletionRecord("FAILED");
    }
  };

  if (loading) {
    return (
      <div className="ll3-scope ll3-focus grid place-items-center px-4">
        <div className="w-full max-w-xl"><StateNotice kind="loading" title="Opening your lesson…">Checking which version of this lesson you can use.</StateNotice></div>
      </div>
    );
  }

  if (runtime?.kind === "NATIVE") {
    return <NativeLessonRuntimeView lesson={runtime} target={target} exitHref="/student/learn" enabledToolIds={enabledToolIds} />;
  }
  if (runtime?.kind === "UNAVAILABLE") {
    return <LessonUnavailable reason={runtime.reason} />;
  }

  if (error) {
    return (
      <div className="ll3-scope ll3-focus grid place-items-center px-4">
        <div className="w-full max-w-xl"><StateNotice kind="error" title="This lesson did not open" action={<Link href="/student/learn" className="ll3-btn" data-primary="">Back to Learn</Link>}>{error}</StateNotice></div>
      </div>
    );
  }

  return <LibraryLesson contentId={contentId} metadata={metadata} payload={payload} audio={audio} servedFromCache={servedFromCache} completed={completed} completionRecord={completionRecord} onComplete={(answers) => void handleComplete(answers)} />;
}

/** An older library or teacher-made lesson, on the same steps as an assigned one. Only a teacher's copy can have final questions. */
function LibraryLesson({ contentId, metadata, payload, audio, servedFromCache, completed, completionRecord, onComplete }: {
  contentId: string; metadata: LessonMetadata | null; payload: LessonPayload | null; audio: LessonAudio | null; servedFromCache: boolean;
  completed: boolean; completionRecord: CompletionRecord; onComplete: (answers: readonly ExitAnswer[]) => void;
}) {
  const [mode, setMode] = useState<LessonMode>("read");
  const [bodyFormat, setBodyFormat] = useState<"standard" | "block">("standard");
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const questions = Array.isArray(metadata?.finalQuestions) ? metadata.finalQuestions : [];
  const answeredCount = questions.filter(({ index }) => isAnswered(answers[index])).length;
  const slideFullscreenRef = useRef<HTMLDivElement | null>(null);

  const title = payload?.title ?? contentId;
  const objectives: string[] = Array.isArray(payload?.objectives) ? payload.objectives : [];
  const activities: string[] = Array.isArray(payload?.activities) ? payload.activities : [];
  const subjectUpper = (metadata?.subject ?? "").toString().toUpperCase();
  const relatedLab = ["SCIENCE", "BIOLOGY", "CHEMISTRY", "PHYSICS"].some((name) => subjectUpper.includes(name))
    ? getLessonLabLinks({ subject: subjectUpper.toLowerCase(), grade: Number(metadata?.grade ?? 8) })[0] ?? null
    : null;
  const isBlockOnly = Boolean(payload?.lessonFormat === "block" && payload?.body_block && !payload?.body_standard);
  const standardBodyText: string = isBlockOnly ? "" : payload?.body_standard ?? payload?.body ?? payload?.content ?? "";
  const blockBodyText: string = payload?.body_block ?? "";
  const hasBothFormats = Boolean(payload?.body_standard && payload?.body_block);
  // Both period formats stay reachable; the standard period is shown first.
  const bodyText = isBlockOnly || (hasBothFormats && bodyFormat === "block") ? blockBodyText : standardBodyText || blockBodyText;
  const isHtml = looksLikeHtml(bodyText);
  const deck = Array.isArray(payload?.slideDeckSpecs) ? payload.slideDeckSpecs[0] : null;
  // The lesson text is the lesson, whichever way it is used. A deck made by the author stands in only when there is no text.
  const source = bodyText.trim() || isHtml ? bodyText : (deck?.slides ?? []).map((slide) => `## ${slide.title}\n\n${(slide.bullets ?? []).map((bullet) => `- ${bullet}`).join("\n")}`).join("\n\n");
  const sequence = useMemo(() => (source.trim() && !isHtml ? stagedMoments(lessonMoments(source, title)) : { steps: [], notes: [] }), [source, isHtml, title]);
  // A lesson of a few words is read on its opening page, as an assigned one is.
  const short = sequence.steps.length === 1 && sequence.steps[0].blocks.length <= 3 ? sequence.steps[0] : null;
  const moments = short ? [] : sequence.steps;
  const ids = ["overview", ...(isHtml ? ["lesson-text"] : moments.map((moment) => moment.id)), ...(activities.length ? ["activities"] : []), ...questions.map((question) => `question-${question.index + 1}`), "finish"];
  const position = useLessonPosition(ids, `${contentId}:${bodyFormat}`);

  const audioScripts = Array.isArray(payload?.audioScriptSpecs) ? payload.audioScriptSpecs : [];
  const audioReady = audio?.status === "GENERATED" && (audio?.storageUrl || audio?.audioParts?.length);
  const looks = moments.length ? (["read", "slides", "listen"] as const) : (["read", "listen"] as const);
  const look = mode === "slides" && !moments.length ? "read" : mode;
  const grade = metadata?.grade;
  const subjectLabel = (metadata?.subject ?? "").toString().replace(/_/g, " ").toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
  const alignments: string[] = Array.isArray(metadata?.moeAlignments) ? metadata.moeAlignments : [];
  const authorName = (metadata as { teacherAuthorName?: unknown } | null)?.teacherAuthorName;
  const words = source.replace(/<[^>]+>/g, " ").split(/\s+/).filter(Boolean).length;
  const minutes = Math.ceil(words / 200);

  const support = <>
    <section aria-labelledby="support-help"><h2 id="support-help">Get help</h2>
      <div className="mt-2 grid gap-2">
        {relatedLab && <a href={`/student/labs/${relatedLab.labId}`} className="ll3-btn w-full">{relatedLab.label}</a>}
        <a href="/student/discussion" className="ll3-btn w-full">Talk about it with your class</a>
      </div>
    </section>
    {objectives.length > 0 && <details className="ll6-notes"><summary>Lesson goals</summary><ul>{objectives.map((objective, index) => <li key={index}>{objective}</li>)}</ul></details>}
    <LessonNotes notes={sequence.notes} />
  </>;

  const tools = <>
    <div className="ll3-modes" role="group" aria-label="How to use this lesson">
      {looks.map((entry) => <button key={entry} type="button" aria-pressed={look === entry}
        onClick={() => { setMode(entry); trackEvent("lesson_mode_changed", { contentId, mode: entry, source: "library_lesson" }); }}>{LOOK_LABEL[entry]}</button>)}
    </div>
    {look === "listen" && <div className="ll6-listen">
      {audioReady ? <LessonAudioPlayer audio={audio} contentId={contentId} /> : <p className="ll3-muted">There is no recording for this lesson yet. You can read it here.</p>}
      {audioScripts.length > 0 && <details className="ll6-notes"><summary>Narration script</summary>{audioScripts.map((script, index) => (
        <p key={index} className="ll3-reading mt-2 whitespace-pre-wrap">{script.script ?? script.fallbackText ?? "No narration script available."}</p>))}</details>}
    </div>}
  </>;

  const steps: LessonStep[] = [
    { id: "overview", stage: "DISCOVER", title: "Start", ownHeading: true, content: <div className="ll6-start">
      <div className="lesson-head"><SubjectPicture subject={metadata?.subject} /><h1 id="overview-h" tabIndex={-1} className="ll3-title">{title}</h1></div>
      <p className="ll3-muted">{[subjectLabel, grade != null ? `Grade ${grade}` : ""].filter(Boolean).join(", ")}{minutes > 1 ? `. About ${minutes} minutes of reading` : ""}.{authorName ? ` From ${String(authorName)}.` : ""}{alignments.length ? ` ${alignments.join(", ")}.` : ""}</p>
      {objectives.length > 0 && <section aria-labelledby="lesson-goals"><h2 id="lesson-goals" className="ll6-sub">In this lesson you will</h2><ul className="ll6-goals">{objectives.map((objective, index) => <li key={index}>{objective}</li>)}</ul></section>}
      {short && <MomentText blocks={short.blocks} />}
      {!source.trim() && <StateNotice kind="empty" title="No reading text yet">This lesson has no reading text. Ask your teacher what to do.</StateNotice>}
      {hasBothFormats && <div className="ll3-modes" role="group" aria-label="Lesson length">
        <button type="button" aria-pressed={bodyFormat === "standard"} onClick={() => setBodyFormat("standard")}>45 min</button>
        <button type="button" aria-pressed={bodyFormat === "block"} onClick={() => setBodyFormat("block")}>90 min block</button>
      </div>}
      <div className="ll6-start-foot"><UnitSequenceSidebar contentId={contentId} /></div>
      <p className="ll3-muted">After it opens once online, this lesson can be read on this device without a connection.</p>
    </div> },
    ...(isHtml ? [{ id: "lesson-text", stage: "LEARN" as const, title, content: <div className="ll3-reading ll6-text" dangerouslySetInnerHTML={{ __html: renderSimpleMarkdown(bodyText) }} /> }] : moments.map((moment): LessonStep => {
      const view = <MomentView moment={moment} headingId={`${moment.id}-h`} look={look === "slides" ? "slides" : "read"} subject={metadata?.subject} />;
      return { id: moment.id, stage: moment.stage, title: moment.title, ownHeading: true, ...(look === "slides" ? { group: "slides" } : {}),
        content: look === "slides"
          ? <SlideScreen rootRef={slideFullscreenRef} moments={moments} position={position} topActions={<LessonFullscreenButton targetRef={slideFullscreenRef} />}
              lastAction={<button type="button" className="ll3-btn" data-primary="" onClick={async () => { await exitLessonFullscreen().catch(() => {}); position.go(activities.length ? "activities" : questions.length ? `question-${questions[0].index + 1}` : "finish"); }}>{activities.length ? "Go to activities" : questions.length ? "Go to the questions" : "Finish"}</button>}>{view}</SlideScreen>
          : view };
    })),
    ...(activities.length ? [{ id: "activities", stage: "PRACTICE" as const, title: activities.length > 1 ? "Activities" : "Activity", content: <ol className="ll6-goals list-decimal">{activities.map((activity, index) => <li key={index}>{activity}</li>)}</ol> }] : []),
    ...questions.map((question, at): LessonStep => ({ id: `question-${question.index + 1}`, stage: "SHOW", title: `Question ${at + 1}`,
      content: <ExitQuestionField question={question} answer={answers[question.index]} disabled={completed && completionRecord !== "FAILED" && completionRecord !== "QUESTIONS"}
        onAnswer={(answer) => setAnswers((current) => ({ ...current, [question.index]: answer }))} /> })),
    { id: "finish", stage: "SHOW", title: completionRecord === "QUESTIONS" ? "Finish the lesson" : completed ? "You reached the end" : questions.length ? "Check and hand in" : "Finish the lesson", content: <div className="ll6-hand-in" data-completion-record={completionRecord ?? undefined}>
      {completed ? <p role="status">
        {completionRecord === "SENDING" ? (questions.length ? "Sending your answers…" : "Recording that you finished…")
          : completionRecord === "RECORDED" ? (questions.length ? "Your answers are with your teacher." : "Recorded. Your teacher can see that you finished this lesson.")
          : completionRecord === "QUESTIONS" ? "This lesson has questions to answer first. Open it again with a connection to see them."
          : completionRecord === "FAILED" ? (questions.length ? "Your answers are not sent yet. They stay on this page. Try again when you are online." : "You finished, but it could not be recorded right now. Try again when you are online.")
          : "Marked as finished on this device. Library lessons do not send a completion record; assigned lessons and checks do."}
      </p> : questions.length ? <>
        <p>You answered {answeredCount} of {questions.length}. {answeredCount < questions.length ? "Questions you leave out count as wrong." : "You can still change an answer."}</p>
        <ul className="ll6-check">{questions.map((question, at) => <li key={question.index}><button type="button" onClick={() => position.go(`question-${question.index + 1}`)} data-answered={isAnswered(answers[question.index]) ? "" : undefined}>
          <span>Question {at + 1}</span><span>{isAnswered(answers[question.index]) ? "Answered" : "Not answered"}</span></button></li>)}</ul>
      </> : <p>{metadata?.teacherCreated ? "Let your teacher know you finished this lesson." : "Marking it finished helps you keep your place. It does not change your marks or mastery."}</p>}
      <div className="flex flex-wrap gap-3">
        {(!completed || completionRecord === "FAILED") && <button type="button" disabled={questions.length > 0 && !answeredCount} onClick={() => onComplete(questions.map(({ index }) => ({ questionIndex: index, answer: answers[index] ?? null })))} className="ll3-btn" data-primary="">{completionRecord === "FAILED" ? "Try again" : questions.length ? "Hand in my answers" : "Mark as finished"}</button>}
        {completed && <Link href="/student/learn" className="ll3-btn">Back to Learn</Link>}
      </div>
    </div> },
  ];

  return (
    <div className="ll3-scope ll3-focus" data-age-band={typeof grade === "number" && grade >= 1 && grade <= 3 ? "young" : "middle"} data-legacy-lesson data-lesson-mode={look}>
      <FocusedHeader backHref="/student/learn" backLabel="Back to Learn" title={title} context={subjectLabel}
        extra={servedFromCache ? <Chip tone="accent">Saved copy, offline</Chip> : undefined}
        progress={{ value: ((position.index + 1) / steps.length) * 100, label: "Position in this lesson" }} />
      <LessonSteps steps={steps} position={position} support={support} tools={tools} stageLabels={questions.length ? undefined : { SHOW: "Finish" }} finished={completionRecord === "RECORDED"} />
    </div>
  );
}
