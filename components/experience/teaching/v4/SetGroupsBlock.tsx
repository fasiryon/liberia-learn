"use client";

import { useId, useReducer } from "react";
import { InlineText } from "@/components/experience/LessonText";
import { evaluateSetGroups, initialSetGroups, setGroupsReducer, type SetGroupsBlock as Block } from "@/lib/learner-experience/teaching/setGroups";
import { BlockFrame, Feedback, useReportDone, type BlockDone } from "./shared";

/**
 * SET_GROUPS (teaching-blocks/1.4.0): the equal-groups manipulative. Every control is a native button or a labelled input
 * (keyboard: Tab / Enter / Space; touch: 44 px targets); counts are stated in text, never by colour alone, and announced in
 * a polite live region. TEACH shows feedback after "Check my work" and a running total; INDEPENDENT shows neither and
 * reports done once the learner has responded, whatever the answer. Formative only: nothing is scored, saved or sent.
 */
export function SetGroupsBlock({ block, onDone }: { block: Block; onDone: BlockDone }) {
  const [state, dispatch] = useReducer((s: ReturnType<typeof initialSetGroups>, a: Parameters<typeof setGroupsReducer>[1]) => setGroupsReducer(s, a, block), block, initialSetGroups);
  const result = evaluateSetGroups(state, block);
  useReportDone(block.id, result.done, onDone);
  const uid = useId();
  const teach = block.mode === "TEACH";
  const takenCounters = state.counts.reduce((n, c, g) => n + (state.taken[g] ? c : 0), 0);
  const dots = (n: number) => <span className="ll5-sg-dots" aria-hidden="true">{Array.from({ length: n }, (_, i) => <span key={i} className="ll5-sg-dot" />)}</span>;
  return <BlockFrame label={teach ? "Equal groups: try it" : "Equal groups: on your own"} title={block.prompt} className="ll5-set-groups" data={{ "data-set-groups": block.id, "data-mode": block.mode }}>
    {/* Atlas P2 (caption content model): the caption describes the counters-and-groups visual, so it is that figure's last child. */}
    <figure className="ll5-sg-figure">
    <div className="ll5-sg-pile" role="group" aria-label={`Pile: ${state.pile} ${state.pile === 1 ? block.item.one : block.item.many}`}>
      <p className="ll3-small"><strong>{state.pile}</strong> {state.pile === 1 ? block.item.one : block.item.many} in the pile</p>
      {dots(state.pile)}
      <div className="ll4-row">
        <button type="button" className="ll3-btn" onClick={() => dispatch({ kind: "DEAL_ROUND" })} disabled={state.pile === 0}>Share one to each group</button>
        <button type="button" className="ll3-btn" onClick={() => dispatch({ kind: "RESET" })}>Start again</button>
      </div>
    </div>
    <ol className="ll5-sg-groups" aria-label={`${block.groups} groups`}>
      {state.counts.map((count, g) => <li key={g} className="ll5-sg-group" data-taken={state.taken[g] ? "" : undefined}>
        <p className="ll3-small"><strong>Group {g + 1}</strong>: {count} {count === 1 ? block.item.one : block.item.many}{state.taken[g] ? " (taken)" : ""}</p>
        {dots(count)}
        <div className="ll4-row">
          <button type="button" className="ll3-btn" aria-label={`Add one ${block.item.one} to group ${g + 1}`} onClick={() => dispatch({ kind: "DEAL_ONE", group: g })} disabled={state.pile === 0}>+1</button>
          <button type="button" className="ll3-btn" aria-label={`Put one ${block.item.one} from group ${g + 1} back in the pile`} onClick={() => dispatch({ kind: "RETURN_ONE", group: g })} disabled={count === 0}>−1</button>
          <button type="button" className="ll3-btn" aria-pressed={state.taken[g]} onClick={() => dispatch({ kind: "TOGGLE_TAKE", group: g })}>{state.taken[g] ? "Taken" : "Take"} group {g + 1}</button>
        </div>
      </li>)}
    </ol>
    <figcaption className="ll5-sg-caption"><InlineText text={block.caption} /></figcaption>
    </figure>
    <p className="ll3-small" aria-live="polite">
      {state.pile === 0 ? (result.share === "EQUAL" || !teach ? `All shared: ${state.counts.join(", ")}.` : `All shared, but the groups are ${state.counts.join(", ")}.`) : `${state.pile} still to share.`}
      {" "}You took {state.taken.filter(Boolean).length} of {block.groups} groups.{teach && state.pile === 0 ? ` ${takenCounters} ${block.item.many} taken altogether.` : ""}
    </p>
    <fieldset className="ll5-sg-answer">
      <legend className="ll3-small">Your fraction and your number</legend>
      <label htmlFor={`${uid}-n`}>Top number (numerator)</label>
      <input id={`${uid}-n`} className="ll5-input" inputMode="numeric" autoComplete="off" value={state.numerator} onChange={(e) => dispatch({ kind: "SET_FRACTION", numerator: e.target.value, denominator: state.denominator })} />
      <label htmlFor={`${uid}-d`}>Bottom number (denominator)</label>
      <input id={`${uid}-d`} className="ll5-input" inputMode="numeric" autoComplete="off" value={state.denominator} onChange={(e) => dispatch({ kind: "SET_FRACTION", numerator: state.numerator, denominator: e.target.value })} />
      <label htmlFor={`${uid}-c`}>How many {block.item.many} did you take?</label>
      <input id={`${uid}-c`} className="ll5-input" inputMode="numeric" autoComplete="off" value={state.count} onChange={(e) => dispatch({ kind: "SET_COUNT", value: e.target.value })} />
    </fieldset>
    <label htmlFor={`${uid}-e`} className="ll3-small"><InlineText text={block.explainPrompt} /></label>
    <textarea id={`${uid}-e`} className="ll5-input" rows={3} value={state.explanation} onChange={(e) => dispatch({ kind: "SET_EXPLANATION", text: e.target.value })} />
    {teach && <div className="ll4-row"><button type="button" className="ll3-btn" data-primary="" onClick={() => dispatch({ kind: "CHECK" })}>Check my work</button></div>}
    {teach && state.checked && result.feedback.map((f) => <Feedback key={f.kind} result={f.kind === "CORRECT" ? "right" : "retry"}>{f.message}</Feedback>)}
    {!teach && <p className="ll3-small ll3-muted">This page does not save this work. Show it to your teacher. No hints are shown here.</p>}
  </BlockFrame>;
}
