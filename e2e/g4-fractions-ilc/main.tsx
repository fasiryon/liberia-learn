/**
 * Browser-only harness: MOCKED COMPONENT DEMONSTRATION (owner directive D) on the canonical AU-3 r2 draft. The lesson is
 * played by the production LessonPlayerV2 (rendered directly: the governed factory refuses this candidate today; the
 * banner says why). No Assessment Player V2 UI exists on this branch, so assessment items are shown by a minimal,
 * labelled harness display of the assessment system's learner projection (no keys). Teacher keys appear only in the
 * separate teacher view. Nothing is saved to a server, scored or sent.
 */
import { useState } from "react";
import { createRoot } from "react-dom/client";
// @ts-expect-error virtual module served by vite.config.ts
import models from "virtual:g4-ilc-learner";
import { LessonPlayerV2 } from "../../components/learner-experience/LessonPlayerV2";
import { TeachingBlockView } from "../../components/experience/teaching/TeachingBlocks";
import { setGroupsTextAlternative } from "../../lib/learner-experience/teaching/registry-1.4";
import { goToScene, initialProgress } from "../../lib/learner-experience/progress";
import { clearExperienceProgress, saveExperienceProgress } from "../../lib/learner-experience/progressStore";
import "../../app/globals.css";
import "../../components/experience/lesson.css"; // as the V4 review route loads it (components/experience/review/V4Review.tsx)

type LearnerItem = { itemId: string; itemType: string; prompt: string; context: string | null; options: { optionId: string; text: string }[]; learnerVisibleCriteria: string[]; expectedUnit: string | null; diagramSvg: string | null };
type Assessment = { id: string; kind: string; independent: boolean; learner: LearnerItem[] };
type TeacherModel = { assessments: { id: string; teacher: { itemId: string; key: unknown; explanation: string; modelAnswer: string | null }[] }[]; teacherDocuments: Record<string, Doc>; formativeFeedback: { sceneId: string; itemId: string; optionId: string; text: string }[]; expectedObservations: { sceneId: string; text: string }[] };
type Doc = { title: string; sections: { heading: string; text: string }[] };

const params = new URLSearchParams(window.location.search);
const view = params.get("view") ?? "lesson";
const gate = models.provenance.gate;
const Banner = () => <div role="note" data-demo-banner style={{ background: "#7c2d12", color: "#fff", padding: "6px 12px", fontSize: 13, fontWeight: 600, lineHeight: 1.4 }}>
  {models.label}<br /><span style={{ fontWeight: 400 }}>Factory gate: {gate.factory}{gate.validateErrors.length ? ` · contract errors: ${gate.validateErrors.join(", ")}` : ""}{gate.v4Blocking.length ? ` · V4 standard: ${gate.v4Blocking.join(", ")}` : ""}</span></div>;

const svgSrc = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

function ItemCard({ item, index, independent }: { item: LearnerItem; index: number; independent: boolean }) {
  const [choice, setChoice] = useState<string | null>(null);
  const [text, setText] = useState("");
  return <section aria-labelledby={`${item.itemId}-h`} style={{ border: "1px solid #cbd5e1", borderRadius: 12, padding: 16, margin: "12px 0", background: "#fff", color: "#0f172a" }}>
    <h3 id={`${item.itemId}-h`} style={{ margin: "0 0 4px", fontSize: 14, color: "#475569" }}>Question {index + 1}{independent ? " · on your own" : " · classwork"}</h3>
    <p style={{ fontSize: 17, lineHeight: 1.5, whiteSpace: "pre-wrap", margin: "4px 0 8px" }}>{item.prompt}</p>
    {item.diagramSvg && <img src={svgSrc(item.diagramSvg)} alt="" aria-hidden="true" style={{ maxWidth: "100%", height: "auto", display: "block", margin: "4px 0 8px" }} />}
    {item.context && <p style={{ fontSize: 15, whiteSpace: "pre-wrap", background: "#f1f5f9", padding: 8, borderRadius: 8 }}>{item.context}</p>}
    {item.options.length > 0
      ? <fieldset style={{ border: 0, padding: 0, margin: 0 }}><legend style={{ position: "absolute", left: -9999 }}>Choose one answer</legend>
          {item.options.map((o) => <label key={o.optionId} style={{ display: "flex", gap: 10, alignItems: "center", minHeight: 44, padding: "6px 10px", border: "1px solid #e2e8f0", borderRadius: 8, margin: "6px 0", background: choice === o.optionId ? "#e0f2fe" : "#fff" }}>
            <input type="radio" name={item.itemId} value={o.optionId} checked={choice === o.optionId} onChange={() => setChoice(o.optionId)} /> <span style={{ fontSize: 16 }}>{o.text}</span></label>)}
        </fieldset>
      : item.itemType === "NUMERIC" || item.itemType === "SHORT_CONSTRUCTED"
        ? <input inputMode={item.itemType === "NUMERIC" ? "numeric" : "text"} value={text} onChange={(e) => setText(e.target.value)} aria-label={`Answer to question ${index + 1}`} style={{ minHeight: 44, fontSize: 18, padding: "6px 10px", width: 180, border: "1px solid #94a3b8", borderRadius: 8 }} />
        : <label style={{ display: "block" }}><span style={{ fontSize: 14, color: "#475569" }}>Write your answer and explain how you know</span>
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={5} style={{ width: "100%", boxSizing: "border-box", fontSize: 16, padding: 10, border: "1px solid #94a3b8", borderRadius: 8 }} /></label>}
    {item.learnerVisibleCriteria.length > 0 && <p style={{ fontSize: 13, color: "#475569" }}>You will be marked on: {item.learnerVisibleCriteria.join("; ")}</p>}
    {independent && <p style={{ fontSize: 13, color: "#64748b", margin: "8px 0 0" }}>No hints or answers are shown here. Your teacher marks this later.</p>}
  </section>;
}

function Assessments() {
  const selected = params.get("resource");
  const list = (models.assessments as Assessment[]).filter((a) => !selected || a.id === selected);
  return <main id="main-content" style={{ maxWidth: 760, margin: "0 auto", padding: 16, fontFamily: "system-ui, sans-serif", background: "#f8fafc", color: "#0f172a" }}>
    <p style={{ fontSize: 12, color: "#64748b" }}>Harness display of the assessment system&apos;s learner projection (no Assessment Player V2 UI on this branch).</p>
    {list.map((a) => <section key={a.id} aria-label={a.id}><h2 style={{ fontSize: 20 }}>{a.kind[0] + a.kind.slice(1).toLowerCase()}</h2>
      {a.learner.map((item, i) => <ItemCard key={item.itemId} item={item} index={i} independent={a.independent} />)}</section>)}
  </main>;
}

/** The teacher-only model is a separate module, fetched only by this view (never by a learner page). */
function Teacher({ model }: { model: TeacherModel }) {
  const docs = model.teacherDocuments;
  return <main id="main-content" data-teacher-only style={{ maxWidth: 900, margin: "0 auto", padding: 16, fontFamily: "system-ui, sans-serif", background: "#fff", color: "#0f172a" }}>
    <h1 style={{ fontSize: 20 }}>Teacher only: answer keys, rubrics and guide (never sent to learners)</h1>
    {model.assessments.map((a) => <section key={a.id}><h2 style={{ fontSize: 16 }}>{a.id}</h2>
      {a.teacher.map((t) => <pre key={t.itemId} style={{ whiteSpace: "pre-wrap", fontSize: 12, background: "#f1f5f9", padding: 8 }}>{t.itemId}{"\n"}{JSON.stringify(t.key)}{"\n"}{t.explanation}{t.modelAnswer ? `\nModel answer: ${t.modelAnswer}` : ""}</pre>)}</section>)}
    <section><h2 style={{ fontSize: 16 }}>Formative option feedback (shown to a learner only after they answer)</h2>
      {model.formativeFeedback.map((f) => <p key={`${f.itemId}-${f.optionId}`} style={{ fontSize: 12 }}>{f.sceneId} / {f.itemId} / {f.optionId}: {f.text}</p>)}</section>
    <section><h2 style={{ fontSize: 16 }}>Expected observations (teacher notes per scene)</h2>
      {model.expectedObservations.map((o) => <p key={o.sceneId} style={{ fontSize: 12 }}>{o.sceneId}: {o.text}</p>)}</section>
    {Object.entries(docs).map(([id, d]) => <section key={id}><h2 style={{ fontSize: 16 }}>{d.title}</h2>{d.sections.map((s, i) => <div key={i}><h3 style={{ fontSize: 14 }}>{s.heading}</h3><p style={{ whiteSpace: "pre-wrap", fontSize: 13 }}>{s.text}</p></div>)}</section>)}
  </main>;
}

function Paper() {
  return <main id="main-content" style={{ maxWidth: 800, margin: "0 auto", padding: 24, fontFamily: "Georgia, serif", background: "#fff", color: "#0f172a" }}>
    <h1 style={{ fontSize: 20 }}>Paper / no-device version (drafter&apos;s printable, as written)</h1>
    <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontFamily: "inherit", fontSize: 16, lineHeight: 1.55 }}>{models.paper}</pre>
  </main>;
}

/** DEMO block configuration (engineering, not lesson content): the same set in TEACH and INDEPENDENT mode, plus its paper text. */
const DEMO = { type: "SET_GROUPS", item: { one: "mango", many: "mangoes" }, total: 12, groups: 4, take: 3,
  prompt: "Share 12 mangoes into 4 equal groups. Find 3/4 of the mangoes.", explainPrompt: "Explain why your answer is right.", caption: "DEMO configuration of the equal-groups block (teaching-blocks 1.4.0, draft)." } as const;
const TEACH_BLOCK = { ...DEMO, id: "demo-teach", mode: "TEACH", formativeKey: { count: 9 } } as const;
const INDEPENDENT_BLOCK = { ...DEMO, id: "demo-independent", mode: "INDEPENDENT" } as const;
function Manipulative() {
  return <main id="main-content" style={{ maxWidth: 820, margin: "0 auto", padding: 16 }}>
    <section data-demo="teach"><h2 style={{ fontSize: 18 }}>Teaching mode</h2><TeachingBlockView block={TEACH_BLOCK as never} onDone={(id, done) => { (window as unknown as { __done: Record<string, boolean> }).__done = { ...(window as unknown as { __done?: Record<string, boolean> }).__done, [id]: done }; }} /></section>
    <section data-demo="independent"><h2 style={{ fontSize: 18 }}>Independent mode</h2><TeachingBlockView block={INDEPENDENT_BLOCK as never} onDone={(id, done) => { (window as unknown as { __done: Record<string, boolean> }).__done = { ...(window as unknown as { __done?: Record<string, boolean> }).__done, [id]: done }; }} /></section>
    <section data-demo="paper"><h2 style={{ fontSize: 18 }}>Paper / no-device equivalent</h2><p style={{ whiteSpace: "pre-wrap" }}>{setGroupsTextAlternative(TEACH_BLOCK as never)}</p></section>
  </main>;
}

function App({ teacher }: { teacher: TeacherModel | null }) {
  if (view === "manipulative") return <><Banner /><Manipulative /></>;
  if (view === "assessment") return <><Banner /><Assessments /></>;
  if (view === "teacher") return teacher ? <><Banner /><Teacher model={teacher} /></> : null;
  if (view === "paper") return <><Banner /><Paper /></>;
  return <><Banner /><LessonPlayerV2 experience={models.experience} toolsByScene={models.toolsByScene} exitHref="/" returnSceneId={null} progressStorage="DEVICE" linkPolicy="INTERNAL_PREVIEW" /></>;
}
(window as unknown as { __ilcScenes: string[] }).__ilcScenes = models.experience.scenes.map((s: { id: string }) => s.id);
/** ?scene=<id>: open that scene through the player's own resume path (saved progress via the product progress store). */
async function start() {
  const sceneId = params.get("scene");
  const status: string[] = [];
  await clearExperienceProgress(models.experience.id).catch((e) => status.push(`clear:${e}`));
  if (view === "lesson" && sceneId) await saveExperienceProgress(goToScene(models.experience, initialProgress(models.experience), sceneId)).catch((e) => status.push(`save:${e}`));
  (window as unknown as { __ilcSeed: string[] }).__ilcSeed = status;
  // @ts-expect-error virtual module served by vite.config.ts
  const teacher = view === "teacher" ? ((await import("virtual:g4-ilc-teacher")).default as TeacherModel) : null;
  createRoot(document.getElementById("root")!).render(<App teacher={teacher} />);
}
void start();
