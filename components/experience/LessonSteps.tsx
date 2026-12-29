"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, ChevronRight } from "lucide-react";
import { STAGE_LABEL, type LessonStage } from "@/lib/learner-experience/lessonMoments";
import { resolveSessionPartition } from "@/lib/offline-session";
import { InlineText } from "./LessonText";
import { LearningStage, StageFooter } from "./FocusedLearning";
import "./lesson.css";

/**
 * One lesson, one list of steps, one position. The page shows a single step at a time; the contents list, the
 * progress line and the bar at the bottom all read the same position, and so do Read, Slides and Listen.
 * The position is where the learner is, never evidence, completion or mastery.
 */
export type LessonStep = {
  id: string; stage: LessonStage; title: string; content: ReactNode;
  /** The step draws its own heading (it must carry the id `${id}-h`). */
  ownHeading?: boolean;
  /** Stays in the page, hidden, once opened: for steps where the learner types or builds something. */
  keep?: boolean;
  /** Steps of one group share one element on the page, so full screen stays open from slide to slide. */
  group?: string;
  /** Outside the lesson's count (optional practice). Back returns to the lesson. */
  extra?: boolean;
  /** Replaces Next on this step. */
  next?: ReactNode;
  hint?: ReactNode;
};

/** Where the step is kept in the address, so a refresh, a shared link and Back/Forward reopen it. */
export const STEP_PARAM = "section";
const fromUrl = () => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get(STEP_PARAM));
// The place is kept for each pupil: on a shared tablet the next one starts at the beginning, not at the last one's step.
const own = (key: string) => `${key}:${resolveSessionPartition().key}`;
const memory = {
  read: (key: string) => { try { return window.sessionStorage.getItem(own(key)); } catch { return null; } },
  write: (key: string, value: string) => { try { window.sessionStorage.setItem(own(key), value); } catch { /* storage unavailable */ } },
};

/** `seen` are the steps opened in this tab. It only marks the outline: it is never evidence or completion. */
export type LessonPosition = { id: string; index: number; seen: ReadonlySet<string>; go: (id: string) => void; restore: (id: string) => void;
  /** Shows a step without touching the address: for full-screen slides, which keep their own history. */
  show: (id: string) => void };

/** `ids` are the lesson's steps in order; the first is where a new lesson opens. */
export function useLessonPosition(ids: readonly string[], storageKey: string | null, oldNames: Readonly<Record<string, string | undefined>> = {}): LessonPosition {
  const [wanted, setWanted] = useState<string | null>(null);
  const moved = useRef(false), named = useRef(false);
  const memoryKey = storageKey ? `ll-read-section:${storageKey}` : null;
  useEffect(() => {
    if (!memoryKey) return;
    const start = fromUrl() ?? (window.location.hash ? window.location.hash.slice(1) : null) ?? memory.read(memoryKey);
    if (start) { named.current = true; setWanted((current) => current ?? start); }
    const onPop = () => { moved.current = true; setWanted(fromUrl()); };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [memoryKey]);
  // A place saved by the older page has another name; an unknown one opens the start.
  const place = wanted && !ids.includes(wanted) ? oldNames[wanted] : wanted;
  const index = Math.max(0, place ? ids.indexOf(place) : 0), id = ids[index] ?? "";
  const go = useCallback((next: string) => {
    if (next === id) return;
    moved.current = true; named.current = true; setWanted(next);
    const url = new URL(window.location.href);
    url.searchParams.set(STEP_PARAM, next); url.searchParams.delete("slide"); url.hash = "";
    window.history.pushState(window.history.state, "", url);
    if (memoryKey) memory.write(memoryKey, next);
  }, [id, memoryKey]);
  const show = useCallback((next: string) => { named.current = true; setWanted(next); if (memoryKey) memory.write(memoryKey, next); }, [memoryKey]);
  /** A place kept on the device from before: used only when neither the address nor this tab names one. */
  const restore = useCallback((next: string) => { if (!named.current) { named.current = true; setWanted(next); } }, []);
  // The new step's heading takes focus and the page starts at its top, as if a page had been turned.
  useEffect(() => {
    if (!moved.current || !id) return;
    moved.current = false;
    document.getElementById(`${id}-h`)?.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  }, [id]);
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  const seenKey = storageKey ? `ll-read-seen:${storageKey}` : null;
  useEffect(() => { if (seenKey) setSeen(new Set((memory.read(seenKey) ?? "").split(" ").filter(Boolean))); }, [seenKey]);
  useEffect(() => {
    if (!id || !seenKey) return;
    setSeen((before) => {
      if (before.has(id)) return before;
      const next = new Set([...before, id]);
      memory.write(seenKey, [...next].join(" "));
      return next;
    });
  }, [id, seenKey]);
  return { id, index, seen, go, restore, show };
}

const STAGES: readonly LessonStage[] = ["DISCOVER", "LEARN", "PRACTICE", "SHOW"];
/** The product tour points at these two stages by name. */
const TOUR: Partial<Record<LessonStage, string>> = { PRACTICE: "practice", SHOW: "assessment" };

export function LessonSteps({ steps, position, support, supportLabel = "Lesson help", tools, stageLabels, finished = false }: {
  steps: readonly LessonStep[]; position: LessonPosition; support?: ReactNode; supportLabel?: string;
  /** Read / Slides / Listen: drawn above the text of the lesson only. */
  tools?: ReactNode;
  stageLabels?: Partial<Record<LessonStage, string>>;
  /** The server has recorded this lesson as finished. */
  finished?: boolean;
}) {
  const { index, go, seen } = position, step = steps[index];
  const counted = useMemo(() => steps.filter((item) => !item.extra), [steps]);
  const label = (stage: LessonStage) => stageLabels?.[stage] ?? STAGE_LABEL[stage];
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => { if (step?.keep) setOpened((before) => (before.has(step.id) ? before : new Set([...before, step.id]))); }, [step]);

  // Everything fixed or floating (help button, notices) sits above the bar, whatever its height is.
  const [barHeight, setBarHeight] = useState(76);
  const observer = useRef<ResizeObserver | null>(null);
  const bar = useCallback((node: HTMLElement | null) => {
    observer.current?.disconnect(); observer.current = null;
    if (!node) return;
    const measure = () => setBarHeight(Math.ceil(node.getBoundingClientRect().height) || 76);
    measure();
    if (typeof ResizeObserver === "function") { observer.current = new ResizeObserver(measure); observer.current.observe(node); }
  }, []);
  useEffect(() => { document.documentElement.style.setProperty("--ll-fixed-footer", `${barHeight}px`); }, [barHeight]);
  useEffect(() => () => { observer.current?.disconnect(); document.documentElement.style.removeProperty("--ll-fixed-footer"); }, []);

  if (!step) return null;
  const at = counted.indexOf(step), inStage = counted.filter((item) => item.stage === step.stage), here = inStage.indexOf(step);
  const back = step.extra ? counted[counted.length - 1] : counted[at - 1], next = step.extra ? undefined : counted[at + 1];
  const stages = STAGES.filter((stage) => counted.some((item) => item.stage === stage));
  const outline = <ol className="ll6-stages">{stages.map((stage) => {
    const items = counted.filter((item) => item.stage === stage), current = !step.extra && stage === step.stage;
    // Passing a stage by is not doing it, and questions are done only when they are handed in.
    const done = finished || (stage !== "SHOW" && stage !== step.stage && items.every((item) => seen.has(item.id)));
    return <li key={stage} data-tour={TOUR[stage]} data-done={done ? "" : undefined}>
      <button type="button" className="ll6-stage" aria-current={current ? "true" : undefined} onClick={() => go(items[0].id)}>
        <span className="ll3-outline-num" aria-hidden="true">{done ? <Check size={14} /> : stages.indexOf(stage) + 1}</span><span>{label(stage)}</span>
      </button>
      {current && items.length > 1 && <ol className="ll3-outline-list ll6-stage-steps">{items.map((item) => <li key={item.id}>
        <button type="button" aria-current={item === step ? "step" : undefined} onClick={() => go(item.id)}><span className="min-w-0"><InlineText text={item.title} /></span></button>
      </li>)}</ol>}
    </li>;
  })}</ol>;
  const shown = steps.filter((item) => item === step || (item.keep && opened.has(item.id)));

  return <>
    <LearningStage outline={outline} outlineLabel="Lesson contents" outlineSummary={step.extra ? step.title : <>{label(step.stage)}{inStage.length > 1 && <> · {here + 1} of {inStage.length}</>}</>}
      support={support} supportLabel={supportLabel} mainId="lesson-step" mainLabelledBy={`${step.id}-h`} bottomSpace={barHeight}>
      <div className="ll6-step" data-lesson-step={step.id} data-stage={step.stage}>
        {tools && !step.extra && (step.stage === "DISCOVER" || step.stage === "LEARN") && <div className="ll6-tools">{tools}</div>}
        {shown.map((item) => <section key={item.group ?? item.id} hidden={item !== step} aria-labelledby={`${item.id}-h`} data-section-id={item.id}>
          {!item.ownHeading && <h1 id={`${item.id}-h`} tabIndex={-1} className="ll3-scene-title ll6-title"><InlineText text={item.title} /></h1>}
          <Fragment>{item.content}</Fragment>
        </section>)}
      </div>
    </LearningStage>
    <StageFooter footerRef={bar} index={Math.max(0, here)} total={inStage.length} backLabel="Back"
      label={step.extra ? "Optional" : <>{label(step.stage)}{inStage.length > 1 && <> · {here + 1} of {inStage.length}</>}</>}
      states={step.extra || inStage.length < 2 ? undefined : inStage.map((item, i) => (i === here ? "current" : seen.has(item.id) ? "done" : "todo"))}
      onPrevious={() => back && go(back.id)} previousDisabled={!back} hint={step.hint} hintId="lesson-step-hint"
      next={step.next ?? (next
        ? <button type="button" className="ll3-btn" data-primary="" onClick={() => go(next.id)}>{next.stage === step.stage ? "Next" : <><span className="ll6-go">Go to {label(next.stage)}</span><span className="ll6-next">Next</span></>} <ChevronRight size={18} aria-hidden="true" /></button>
        : <span className="ll6-end" aria-hidden="true" />)} />
  </>;
}
