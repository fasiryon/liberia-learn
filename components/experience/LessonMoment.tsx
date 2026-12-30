"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { SECTION_ROLE_LABEL, numbersInBlocks, type LessonBlock } from "@/lib/learner-experience/lessonText";
import { isEquation, type LessonMoment } from "@/lib/learner-experience/lessonMoments";
import { expandedForm, formatNumber, wordForm } from "@/lib/learner-experience/demo/placeValue";
import { addFullscreenChangeListener, getFullscreenElement } from "@/lib/lesson/fullscreen";
import { PlaceValueChart } from "./demo/PlaceValueTools";
import { InlineText, LessonBlockView, LessonImage, LessonTable } from "./LessonText";
import { LearnerTask, TeachingPoints, WorkedExample } from "./TeachingScene";
import { STEP_PARAM, type LessonPosition } from "./LessonSteps";
import { FullscreenPresentation } from "./FullscreenPresentation";

/** Blocks in their own order. An equation stands on its own line; nothing is cut into numbered cards. */
export function MomentText({ blocks, lead = false }: { blocks: readonly LessonBlock[]; lead?: boolean }) {
  return <div className="ll3-reading ll6-text">{blocks.map((block, index) => isEquation(block) && block.kind === "paragraph"
    ? <p key={index} className="ll6-formula"><InlineText text={block.text} /></p>
    : lead && index === 0 && block.kind === "paragraph" && block.text.length <= 320 ? <p key={index} className="ll3-scene-lead"><InlineText text={block.text} /></p>
    : <LessonBlockView key={index} block={block} headingOffset={1} />)}</div>;
}

const isMath = (subject?: string | null) => /^math/i.test((subject ?? "").trim());
/** The section's own title above a later screen that has its own heading. */
const kicker = (moment: LessonMoment) => {
  const role = moment.role === "LEARN" ? null : SECTION_ROLE_LABEL[moment.role];
  const section = moment.section && moment.section !== moment.title ? moment.section : null;
  const text = [section, role && role.toLowerCase() !== moment.title.toLowerCase() ? role : null].filter(Boolean)[0];
  return text ?? null;
};

/**
 * One learning moment. Reading is a column of text; a slide shows the same words larger, with the picture or table
 * beside them and a shape that fits what the moment is for: a worked example, a task, a summary or an idea.
 */
export function MomentView({ moment, headingId, look, subject, pictures }: { moment: LessonMoment; headingId: string; look: "read" | "slides"; subject?: string | null; pictures?: ReactNode }) {
  const slides = look === "slides", over = kicker(moment);
  const visuals = slides ? moment.blocks.filter((block): block is Extract<LessonBlock, { kind: "table" | "image" }> => block.kind === "table" || block.kind === "image") : [];
  const words = visuals.length ? moment.blocks.filter((block) => !visuals.includes(block as never)) : moment.blocks;
  const numbers = slides && isMath(subject) && !visuals.length && !pictures ? numbersInBlocks(moment.blocks) : [];
  const only = words.length === 1 && words[0].kind === "list" ? words[0] : null;
  const text = moment.role === "REVIEW" && only ? <TeachingPoints label="Key points" items={only.items.map((item, index) => <InlineText key={index} text={item} />)} /> : <MomentText blocks={words} lead={slides} />;
  const body = moment.role === "PRACTICE" ? <LearnerTask>{text}</LearnerTask> : moment.role === "EXAMPLE" ? <WorkedExample label="Follow each step">{text}</WorkedExample> : text;
  const side = visuals.length || numbers.length || (slides && pictures) ? <div className="ll3-scene-visual">
    {visuals.map((block, index) => block.kind === "table" ? <LessonTable key={index} block={block} caption={moment.title} /> : <LessonImage key={index} block={block} />)}
    {slides && pictures}{numbers.length > 0 && <NumberLens key={`${moment.id}:${numbers.join()}`} numbers={numbers} />}
  </div> : null;
  return <div className={`ll3-scene ll6-moment${slides ? " ll4-slide-scene" : ""}`} data-look={look} data-role={moment.role} data-has-visual={side ? "" : undefined}>
    <div>{over && <p className="ll6-kicker"><InlineText text={over} /></p>}
      <h1 id={headingId} tabIndex={-1} className="ll3-scene-title"><InlineText text={moment.title} />{moment.part && moment.part.at > 1 && moment.title === moment.section && <span className="ll6-continued"> (continued)</span>}</h1></div>
    <div className="ll3-scene-body"><div className="ll3-scene-text">{body}{!slides && pictures}</div>{side}</div>
  </div>;
}

/** Optional place-value tool, built only from numbers written in this part of the lesson. */
function NumberLens({ numbers }: { numbers: readonly number[] }) {
  const [value, setValue] = useState(numbers[0]);
  return <figure className="ll3-figure ll4-figure ll4-lens" data-number-lens>
    <p className="ll3-support-label">Look closely at a number from this lesson</p>
    {numbers.length > 1 && <div className="ll4-row" role="group" aria-label="Numbers in this part">{numbers.map((number) => <button key={number} type="button" className="ll3-btn" aria-pressed={value === number} onClick={() => setValue(number)}>{formatNumber(number)}</button>)}</div>}
    <PlaceValueChart value={value} caption={`Place-value chart for ${formatNumber(value)}`} />
    <dl className="ll3-builder-forms"><div><dt>Expanded form</dt><dd>{expandedForm(value)}</dd></div><div><dt>In words</dt><dd>{wordForm(value)}</dd></div></dl>
  </figure>;
}

/** The lesson's slides on the whole screen. Outside full screen it only holds the current slide. */
export function SlideScreen({ rootRef, moments, position, topActions, lastAction, children }: {
  rootRef: RefObject<HTMLDivElement | null>; moments: readonly LessonMoment[]; position: LessonPosition;
  topActions?: ReactNode; lastAction?: ReactNode; children: ReactNode;
}) {
  const [full, setFull] = useState(false);
  const was = useRef(false);
  useEffect(() => {
    const sync = () => {
      const active = getFullscreenElement() === rootRef.current || (getFullscreenElement() !== null && getFullscreenElement() === document.documentElement);
      setFull(active);
      if (was.current && !active) requestAnimationFrame(() => rootRef.current?.querySelector<HTMLButtonElement>("[aria-label='View slides fullscreen']")?.focus());
      was.current = active;
    };
    sync();
    return addFullscreenChangeListener(document, sync);
  }, [rootRef]);
  const at = Math.max(0, moments.findIndex((moment) => moment.id === position.id));
  const { show } = position;
  const showSource = useCallback((index: number) => { if (moments[index]) show(moments[index].id); }, [moments, show]);
  const address = useCallback((index: number) => ({ [STEP_PARAM]: moments[index]?.id ?? "" }), [moments]);
  return <div ref={rootRef} className="ll-slide-fullscreen ll6-slide" data-legacy-slides data-slide-index={at} data-presentation={full ? "fullscreen" : undefined}>
    {full ? <FullscreenPresentation slides={moments} sourceIndex={at} sourceAddress={address} onSourceChange={showSource} topActions={topActions} lastAction={lastAction} />
      : <>{topActions && <div className="ll6-slide-top">{topActions}</div>}{children}</>}
  </div>;
}

/** The old text can hold parts written for the teacher or the family. They stay readable, out of the pupil's way. */
export function LessonNotes({ notes }: { notes: readonly LessonMoment[] }) {
  if (!notes.length) return null;
  return <details className="ll6-notes"><summary>Notes for teachers and family</summary>{notes.map((note) => <section key={note.id}><h3><InlineText text={note.title} /></h3><MomentText blocks={note.blocks} /></section>)}</details>;
}
