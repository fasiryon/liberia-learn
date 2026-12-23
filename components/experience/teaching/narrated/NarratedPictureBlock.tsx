"use client";

/**
 * NARRATED_PICTURE (teaching-blocks/1.4.0): watch one idea happen while it is explained. The learner starts it; every
 * word is also on the screen; it asks one question before the last sentence; and it never blocks Continue. Nothing is
 * scored, saved or sent.
 */
import "./narrated-picture.css";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { FlaskConical, Pause, Play, RotateCcw } from "lucide-react";
import { MathExpression } from "@/components/experience/MathText";
import { BlockFrame, Feedback, useBlockLesson, type BlockDone } from "@/components/experience/teaching/v4/shared";
import { PICTURE_TOPICS, pictureQuestion, pictureSteps } from "@/lib/learner-experience/teaching/models/narratedPicture";
import type { NarratedPictureData } from "@/lib/learner-experience/teaching/registry-1.4";
import { PictureDrawing } from "./PictureDrawings";
import { useNarration } from "./useNarration";

const NO_CLIPS = {};

export function NarratedPictureBlock({ block, onDone }: { block: NarratedPictureData; onDone: BlockDone }) {
  const { picture } = block, topic = PICTURE_TOPICS[picture.kind], questionId = useId();
  const steps = useMemo(() => pictureSteps(picture), [picture]), question = useMemo(() => pictureQuestion(picture), [picture]);
  const sentences = useMemo(() => steps.map((step) => step.say), [steps]);
  const { labIds, narration } = useBlockLesson(), last = steps.length - 1;
  const [stopToAsk, setStopToAsk] = useState(true);
  const [choice, setChoice] = useState<number | null>(null);
  const told = useNarration({ sentences, clips: narration ?? NO_CLIPS, pauseBefore: stopToAsk ? last : null, onFinished: () => onDone(block.id, true) });
  const asking = told.status === "ASKING", playing = told.status === "PLAYING", current = steps[told.step];
  const questionRef = useRef<HTMLHeadingElement>(null), stageRef = useRef<HTMLDivElement>(null), playRef = useRef<HTMLButtonElement>(null), asked = useRef(false);
  useEffect(() => {
    // Scroll as little as possible, so the picture stays in view above the question.
    if (asking) { setChoice(null); questionRef.current?.focus({ preventScroll: true }); questionRef.current?.parentElement?.scrollIntoView?.({ block: "nearest" }); }
    else if (asked.current) playRef.current?.focus({ preventScroll: true });
    asked.current = asking;
  }, [asking]);
  /** On a phone the buttons sit below the picture, so bring the picture back before it moves. */
  const watch = (from: number) => { stageRef.current?.scrollIntoView?.({ block: "nearest" }); told.play(from); };
  const lab = topic.lab && labIds?.includes(topic.lab.id) ? topic.lab : null;

  return <BlockFrame label="Watch and listen" title={topic.title} className="ll9" data={{ "data-block-type": "NARRATED_PICTURE", "data-picture": picture.kind, "data-status": told.status }}>
    <div className="ll9-stage" ref={stageRef}>
      <PictureDrawing picture={picture} step={told.step} progress={told.progress} label={current.say} />
      <div className="ll9-line">{current.tex ? <MathExpression tex={current.tex} display /> : current.text}</div>
    </div>
    <p className="ll9-say">{current.say}</p>

    {asking && <section className="ll9-ask" aria-labelledby={questionId}>
      <h3 id={questionId} ref={questionRef} tabIndex={-1}>{question.prompt}</h3>
      <div className="ll4-row">{question.options.map((option, i) => <button key={option.text} type="button" className="ll3-btn" aria-pressed={choice === i} onClick={() => setChoice(i)}>{option.text}</button>)}</div>
      <Feedback result={choice === null ? null : question.options[choice].correct ? "right" : "retry"}>{choice === null ? "Choose an answer, or go on and watch." : question.options[choice].feedback}</Feedback>
      <button type="button" className="ll3-btn" data-primary="" onClick={() => watch(last)}><Play size={18} aria-hidden="true" /> Show me</button>
    </section>}

    <div className="ll4-row">
      {!asking && <button ref={playRef} type="button" className="ll3-btn" data-primary="" onClick={() => (playing ? told.pause() : watch(told.status === "FINISHED" ? 0 : told.step))}>
        {playing ? <><Pause size={18} aria-hidden="true" /> Pause</> : <><Play size={18} aria-hidden="true" /> {told.status === "FINISHED" ? "Watch again" : "Play"}</>}
      </button>}
      <button type="button" className="ll3-btn" onClick={() => watch(told.step)}><RotateCcw size={18} aria-hidden="true" /> Repeat this step</button>
      <button type="button" className="ll3-btn" aria-pressed={told.slow} onClick={told.toggleSlow}>Slower</button>
      <label className="ll9-check"><input type="checkbox" checked={stopToAsk} onChange={(event) => setStopToAsk(event.target.checked)} /> Let me answer first</label>
    </div>
    <p className="ll3-small ll3-muted">{told.source === "RECORDED" ? "Recorded voice." : told.source === "DEVICE" ? "Uses this device's own voice." : told.source === "NONE" ? "This device has no voice. The words and the picture still play." : ""}{topic.note ? ` ${topic.note}` : ""}</p>

    {/* Every sentence in reading order: the same lesson for a learner without sound. */}
    <ol className="ll9-steps" aria-label="Steps">{steps.map((step, i) => <li key={step.say}>
      <button type="button" aria-current={i === told.step ? "step" : undefined} onClick={() => watch(i)}><span aria-hidden="true">{i + 1}</span>{step.say}</button>
    </li>)}</ol>

    {lab && told.status === "FINISHED" && <p className="ll9-lab" role="status"><FlaskConical size={18} aria-hidden="true" /> <span><strong>Now find out for yourself.</strong> In the lab with this lesson you can {lab.explores}.</span></p>}
  </BlockFrame>;
}
