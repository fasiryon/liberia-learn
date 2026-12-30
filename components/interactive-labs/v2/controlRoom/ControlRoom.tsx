"use client";
import dynamic from "next/dynamic";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { loadChunkWithRetry } from "@/lib/interactive-labs/v2/loadChunk";
import { asksTooMuch, MAX_TANKS_PER_TURN, PERIODS, round1, stopReport, yearReport, type YearRow } from "@/lib/interactive-labs/v2/definitions/controlRoomModel";
import { NO_WORKING, PREDICTIONS } from "@/lib/interactive-labs/v2/definitions/controlRoom";
import type { OwnFrameProps, OwnLabParts } from "@/lib/interactive-labs/v2/ownParts";
import type { FidelityState } from "@/lib/interactive-labs/v2/fidelity/types";
import type { LabState } from "@/lib/interactive-labs/v2/types";
import { STUDENT_MODE_COOKIE } from "@/lib/student/schoolTheme";
import { SCENE_HEIGHT } from "../sceneLayout";
import { setMoment, useMoment } from "./moment";
import { COST, guide, MONTHS, newsAt, onScreen, saidAndSeen, stopStory, whatHappened, worked, yearFacts, SOLAR_CARD, floodNumbers } from "./year";
import "./ControlRoom.css";

const Calculator = dynamic(() => loadChunkWithRetry(() => import("@/components/toolkit/tools/BasicCalculator")), { ssr: false });
const Scene = dynamic(() => loadChunkWithRetry(() => import("./ValleyScene")).then((file) => file.ValleyScene), { ssr: false, loading: () => <div className={SCENE_HEIGHT} /> });
const RUNNING_MS = 2600;
const tanks = (n: number) => `${n} tank${n === 1 ? "" : "s"}`;

/** Dark or light as the pupil chose for the other pages. The lab's page itself carries no choice. */
function useChosenMode(): "light" | "dark" {
  const [mode, setMode] = useState<"light" | "dark">("light");
  useEffect(() => { if (document.cookie.split("; ").includes(`${STUDENT_MODE_COOKIE}=dark`)) setMode("dark"); }, []);
  return mode;
}

/** The months on screen for the shared pictures: those just played, or all lights out after a stop. */
function useShown(state: LabState): LabState {
  const moment = useMoment();
  return useMemo(() => {
    const fidelity = state.fidelity, played = fidelity?.turns?.played ?? [];
    if (!fidelity?.turns || moment.phase === "plan") return state;
    const turns = { ...fidelity.turns }, variables = moment.phase === "dark" ? { ...fidelity.variables, hospital: 0, homes: 0, markets: 0, factory: 0 } : played[moment.shown ?? 0] ?? fidelity.variables;
    if (moment.shown !== null) turns.played = played.slice(0, moment.shown);
    return { ...state, fidelity: { ...fidelity, variables, turns } };
  }, [state, moment]);
}

function Frame({ state, dispatch, reducedMotion, title, scene, quality, pause, restart, notice }: OwnFrameProps) {
  const mode = useChosenMode(), moment = useMoment(), fidelity = state.fidelity!, played = fidelity.turns!.played;
  useEffect(() => { setMoment(null); return () => setMoment(null); }, []);
  // A restart, or a saved year opened again, starts from the plan.
  useEffect(() => { if (moment.shown !== null && moment.shown >= played.length) setMoment(null); }, [moment.shown, played.length]);
  // "Whole year finished" is a raw observation for the teacher. It is noted once, by the ordinary check.
  const finished = played.length >= PERIODS.length, noted = state.completedChecks.includes("whole-year");
  useEffect(() => { if (finished && !noted) dispatch({ type: "check", checkId: "whole-year", response: {} }); });
  const report = finished && moment.phase === "plan";
  return (
    <div className="cr" data-control-room data-mode={mode} data-phase={moment.phase}>
      <header className="cr-top">
        <div><h1>{title}</h1><p>The city&apos;s needs, the fuel and the worn machine are made up. The river and the four machines follow the real station.</p></div>
        <div className="cr-tools">{quality}{!report && pause}{restart}</div>
      </header>
      {notice && <p role="status" className="cr-page">{notice}</p>}
      {report ? <Report fidelity={fidelity} /> : (
        <div className="cr-room">
          <div><div className="cr-scene">{scene}</div><Year turn={onScreen(fidelity, moment).turn} /></div>
          <Panel fidelity={fidelity} dispatch={dispatch} calm={reducedMotion} />
        </div>
      )}
    </div>
  );
}

function Year({ turn }: { turn: number }) {
  return <ol className="cr-year" aria-label="The river through the year">{MONTHS.map((months, i) => {
    const top = 30 - PERIODS[i].flow / 557 * 26;
    return <li key={months} aria-current={i === turn ? "step" : undefined} className={i < turn ? "done" : undefined}>{months}<span className="sr-only">, {PERIODS[i].flow} m³ a second</span>
      <svg viewBox="0 0 100 34" preserveAspectRatio="none" aria-hidden="true"><path d={`M0 ${top}q12-4 25 0t25 0 25 0 25 0V34H0z`} fill="#3a8ba0" /></svg></li>;
  })}</ol>;
}

type PanelProps = { fidelity: FidelityState; dispatch: OwnFrameProps["dispatch"]; calm: boolean };
function Panel({ fidelity, dispatch, calm }: PanelProps) {
  const moment = useMoment(), heading = useRef<HTMLHeadingElement>(null), timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const turns = fidelity.turns!, shown = onScreen(fidelity, moment), plan = fidelity.variables, planning = moment.phase === "plan";
  const set = (variableId: string, value: number) => dispatch({ type: "set-variable", variableId, value });
  useEffect(() => () => clearTimeout(timer.current), []);
  // The result replaces the buttons, so the reader's place moves to it.
  const last = useRef(moment.phase);
  useEffect(() => {
    if (last.current !== moment.phase) {
      heading.current?.focus({ preventScroll: true });
      // On a phone the city stands above the panel: both come into view together.
      if (!window.matchMedia?.("(min-width: 1024px)").matches) heading.current?.closest(".cr-room")?.scrollIntoView?.({ block: "start", behavior: calm ? "auto" : "smooth" });
    }
    last.current = moment.phase;
  }, [moment.phase, calm]);
  const run = () => {
    const stops = asksTooMuch(shown.power.needed, shown.power.available), turn = turns.played.length;
    dispatch({ type: "finish-turn" });
    if (stops) { setMoment({ phase: "dark", shown: null }); return; }
    const done = () => setMoment({ phase: "done", shown: turn });
    if (calm) done(); else { setMoment({ phase: "running", shown: turn }); timer.current = setTimeout(done, RUNNING_MS); }
  };
  const { months, weather, flow } = shown.power.period;

  if (moment.phase === "running") return <section id="lab-controls" className="cr-panel" aria-label="Controls"><h2 ref={heading} tabIndex={-1}>{months}</h2><p role="status">The station is running…</p></section>;
  if (moment.phase === "dark") {
    const stop = turns.stopped.at(-1)!, story = stopStory(turns.played, stop);
    return <section id="lab-controls" className="cr-panel" aria-label="Controls"><h2 ref={heading} tabIndex={-1}>{months}</h2>
      <div role="alert" className="cr-note bad"><h3>{story.title}</h3><p>{story.text}</p></div>
      <p>{saidAndSeen(stop.plan.prediction, true)}</p><p className="cr-quiet">{worked(shown.power, stop.plan.estimate)}</p>
      <button type="button" className="cr-go" onClick={() => setMoment(null)}>Change the plan</button></section>;
  }
  if (moment.phase === "done") {
    const story = whatHappened(turns.played, shown.turn), row = yearReport(turns.played)[shown.turn];
    return <section id="lab-controls" className="cr-panel" aria-label="Controls"><h2 ref={heading} tabIndex={-1}>{months}</h2>
      <div role="status" className={`cr-note${story.bad ? " bad" : ""}`}><h3>What happened</h3><p>{story.text}</p></div>
      <Load needed={row.neededMW} available={row.availableMW} />
      <p>{saidAndSeen(row.prediction, false)}</p><p className="cr-quiet">{worked(shown.power, row.estimate ?? NO_WORKING)}</p>
      <button type="button" className="cr-go" onClick={() => setMoment(null)}>{shown.turn === PERIODS.length - 1 ? "See your year" : `Go to ${PERIODS[shown.turn + 1].months}`}</button></section>;
  }

  const news = newsAt(turns.played, shown.turn), help = guide(shown.turn, shown.power.units), { fuel, machine3 } = shown.station, disabled = !planning;
  const stepper = (id: string, max: number, name: string) => <div className="cr-step" role="group" aria-label={name}>
    <button type="button" aria-label={`Fewer ${name}`} disabled={disabled || plan[id] <= 0} onClick={() => set(id, plan[id] - 1)}>−</button><output>{plan[id]}</output>
    <button type="button" aria-label={`More ${name}`} disabled={disabled || plan[id] >= max} onClick={() => set(id, plan[id] + 1)}>+</button></div>;
  const toggle = (id: string, name: string, on = "On", off = "Off") => <button type="button" className="cr-switch" aria-label={name} aria-pressed={plan[id] === 1} disabled={disabled} onClick={() => set(id, 1 - plan[id])}>{plan[id] ? on : off}</button>;
  return (
    <section id="lab-controls" className="cr-panel" aria-label="Controls">
      <div><h2 ref={heading} tabIndex={-1}>{months}</h2><p className="cr-quiet">{weather} The river brings {flow} m³ a second. {shown.power.units} machines can run.</p></div>
      {news && <div className={`cr-note${news.bad ? " bad" : ""}`}><h3>{news.title}</h3><p>{news.text}</p></div>}
      <div className="cr-note"><h3>{help.title}</h3><p>{help.text}</p></div>
      {shown.turn === 5 && <LastTurn row={yearReport(turns.played)[4]} />}
      <div className="cr-row"><div>Hospital<small>{COST.hospital} MW</small></div>{toggle("hospital", "Hospital")}</div>
      <div className="cr-row"><div>Neighbourhoods<small>{COST.homes} MW each</small></div>{stepper("homes", 4, "neighbourhoods")}</div>
      <div className="cr-row"><div>Markets<small>{COST.markets} MW each</small></div>{stepper("markets", 4, "markets")}</div>
      <div className="cr-row"><div>Factory<small>{COST.factory} MW</small></div>{toggle("factory", "Factory")}</div>
      <div className="cr-row"><div>Backup fuel<small>{tanks(fuel)} left for the year. Each adds {COST.tank} MW.</small></div>{stepper("fuel", Math.min(MAX_TANKS_PER_TURN, fuel), "tanks of fuel")}</div>
      <div className="cr-row"><div>{machine3 === "worn" ? "Machine 3 is worn" : machine3 === "broken" ? "Machine 3 is broken" : "Machine 3 is in good order"}
        {machine3 !== "good" && <small>{machine3 === "broken" ? "The urgent repair takes until the end of December." : plan.repair ? "It stops for these two months while you repair it." : "A repair stops it for two months."}</small>}</div>{machine3 === "worn" && toggle("repair", "Repair machine 3", "Repairing", "Repair")}</div>
      <p role="status"><b>Your city asks for {shown.power.needed} MW.</b></p>
      <Working key={`${shown.turn}`} open={help.working} value={plan.estimate} onChange={(value) => set("estimate", value)} />
      <div className="cr-say" role="group" aria-labelledby="cr-ask"><h3 id="cr-ask">Will your plan cover the selected demand?</h3>
        <div>{PREDICTIONS.map((choice) => <button key={choice.value} type="button" aria-pressed={plan.prediction === choice.value} onClick={() => set("prediction", choice.value)}>{choice.label}</button>)}</div></div>
      <button type="button" className="cr-go" disabled={plan.prediction === 0} onClick={run}>Run {months}</button>
      {plan.prediction === 0 && <p className="cr-quiet">Say what you expect first. You can still change your plan.</p>}
    </section>
  );
}

/** Asked and available, side by side, only after the months have run. */
function Load({ needed, available }: { needed: number; available: number }) {
  return <p>The city used <b>{needed} MW</b>. The station could give <b>{available} MW</b>, so {round1(available - needed)} MW was spare.</p>;
}

/** Optional: a number on paper or with the calculator. A wrong or empty one never holds the pupil back. */
function Working({ open, value, onChange }: { open: boolean; value: number; onChange: (value: number) => void }) {
  const [text, setText] = useState(value >= 0 ? String(value) : ""), [calculator, setCalculator] = useState(false), id = useId();
  const read = (raw: string) => { const number = raw.trim() === "" ? NaN : Number(raw.trim().replace(",", ".")); return Number.isFinite(number) && number >= 0 && number <= 9999 ? Math.round(number * 10) / 10 : null; };
  const wrong = text.trim() !== "" && read(text) === null;
  const change = (raw: string) => { setText(raw); const number = read(raw); if (number !== null || raw.trim() === "") onChange(number ?? NO_WORKING); };
  return <details className="cr-work" open={open || undefined}><summary>Your working (you can skip this)</summary>
    <label htmlFor={id}>Power from the river <input id={id} inputMode="decimal" autoComplete="off" value={text} aria-invalid={wrong} onChange={(event) => change(event.target.value)} /> MW</label>
    {wrong && <p role="status">Use a number, for example 40.5.</p>}
    <button type="button" className="cr-switch" aria-expanded={calculator} onClick={() => setCalculator(!calculator)}>{calculator ? "Close the calculator" : "Open the calculator"}</button>
    {calculator && <Calculator />}
  </details>;
}

function LastTurn({ row }: { row: YearRow }) {
  return <div className="cr-note"><h3>Before you plan</h3>
    <p>In {row.months} the river gave {row.riverMW} MW. You burned {tanks(row.fuelBurned)} and served {row.neededMW} MW.</p>
    <p><b>Another source: solar panels.</b> {SOLAR_CARD}</p></div>;
}

const word = (value: boolean | number) => value === true ? "on" : value === false || value === 0 ? "off" : value === 4 ? "all 4" : `${value} of 4`;
const SAID = ["", "enough", "too little", "not sure"];
/** The year as three separate things: what was served, what was asked in months that stopped, and what the pupil said. */
function Report({ fidelity }: { fidelity: FidelityState }) {
  const { played, stopped, stops } = fidelity.turns!, rows = yearReport(played), failed = stopReport(played, stopped), flood = floodNumbers(played), heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  const lights: [string, (row: YearRow) => boolean | number][] = [["Hospital", (row) => row.served.hospital], ["Homes", (row) => row.served.homes], ["Markets", (row) => row.served.markets], ["Factory", (row) => row.served.factory]];
  return <div id="lab-controls" className="cr-page">
    <div><h2 ref={heading} tabIndex={-1}>Your year in the control room</h2><p className="cr-quiet">These are the months you finished. Gold means the lights were on.</p></div>
    <div className="cr-wide"><table className="cr-lights"><caption className="sr-only">Who had power in each two months</caption>
      <thead><tr><td />{MONTHS.map((months) => <th key={months} scope="col">{months}</th>)}</tr></thead>
      <tbody>{lights.map(([name, of]) => <tr key={name}><th scope="row">{name}</th>{rows.map((row) => <td key={row.turn} className={of(row) ? "on" : undefined}>{word(of(row))}</td>)}</tr>)}</tbody></table></div>
    <ul className="cr-facts">{yearFacts(played, stops).map((fact) => <li key={fact}>{fact}</li>)}</ul>
    <div className="cr-wide"><h3>The power, in MW</h3><table className="cr-plain">
      <thead><tr><th scope="col">Months</th><th scope="col">From the river</th><th scope="col">With fuel</th><th scope="col">Served</th><th scope="col">Left off</th><th scope="col">You said</th></tr></thead>
      <tbody>{rows.map((row) => <tr key={row.turn}><th scope="row">{MONTHS[row.turn]}</th><td>{row.riverMW}</td><td>{row.availableMW}</td><td>{row.deliveredMW}</td><td>{row.leftOffMW}</td><td>{SAID[row.prediction]}</td></tr>)}</tbody></table>
      <p className="cr-quiet">MW is power at one moment. Do not add the rows to get the energy of a year.</p></div>
    {stops > 0 && <div className="cr-wide"><h3>Times the station stopped: {stops}. The power, in MW</h3><table className="cr-plain">
      <thead><tr><th scope="col">Planned for</th><th scope="col">Asked for</th><th scope="col">Available</th><th scope="col">Delivered</th><th scope="col">You said</th></tr></thead>
      <tbody>{failed.map((row, i) => <tr key={i}><th scope="row">{MONTHS[row.turn]}</th><td>{row.neededMW}</td><td>{row.availableMW}</td><td>{row.deliveredMW}</td><td>{SAID[row.prediction]}</td></tr>)}</tbody></table>
      {failed.length < stops && <p className="cr-quiet">Only the latest {failed.length} are listed.</p>}</div>}
    <div className="cr-note"><h3>For your writing</h3>{flood && <p>{flood}</p>}<p><b>Another source: solar panels.</b> {SOLAR_CARD}</p></div>
    <div className="cr-note"><h3>Explain your choices</h3><p>Your teacher can ask you to write about this year, then reads and marks what you write. The lab does not give a mark.</p></div>
  </div>;
}

export const controlRoomParts: OwnLabParts = { Scene, Frame, useShown };
