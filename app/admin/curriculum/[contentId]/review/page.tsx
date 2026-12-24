"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { usePlatformAdmin } from "@/components/admin/PlatformAdmin";

type PackData = {
  contentId: string;
  grade: number;
  subject: string;
  status: string;
  version?: string;
  payload: any;
};

function asArray(value: any): string[] {
  if (Array.isArray(value)) return value.map((entry) => String(entry)).filter(Boolean);
  if (typeof value === "string" && value.trim()) return [value.trim()];
  return [];
}

function excerpt(value: any, maxLength = 900): string {
  const text = typeof value === "string" ? value : "";
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength).trim()}...`;
}

function qualityScoreBlock(label: string, score: any) {
  if (!score) return null;
  const total = score.total ?? score.overall ?? "N/A";
  return (
    <div className="rounded-lg border border-[var(--ll-border)] bg-[var(--ll-bg)]/60 p-3">
      <p className="text-xs font-semibold text-[var(--ll-text-muted)]">{label}</p>
      <p className="mt-1 text-2xl font-bold text-[var(--ll-yellow)]">{total}</p>
      {score.tier ? (
        <p className="mt-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--ll-text-muted)]">
          {score.tier}
        </p>
      ) : null}
      <div className="mt-2 grid gap-1 text-[11px] text-[var(--ll-text-muted)] sm:grid-cols-2">
        {Object.entries(score.criteria ?? {}).map(([key, value]) => (
          <span key={key}>
            {key}: <strong className="text-[var(--ll-text)]">{String(value)}/10</strong>
          </span>
        ))}
      </div>
    </div>
  );
}

function statusBadge(status: string) {
  if (status === "published" || status === "APPROVED")
    return <span className="rounded-full bg-[var(--ll-yellow)]/20 text-[var(--ll-yellow)] px-2.5 py-0.5 text-[11px]">Approved</span>;
  if (status === "pending_approval" || status === "PENDING_APPROVAL")
    return <span className="rounded-full bg-[var(--ll-yellow-soft)] text-[var(--ll-yellow)] px-2.5 py-0.5 text-[11px]">Pending</span>;
  return <span className="rounded-full bg-[var(--ll-surface-muted)]/20 text-[var(--ll-text-muted)] px-2.5 py-0.5 text-[11px]">{status}</span>;
}

export default function PackReviewPage() {
  const platformAdmin = usePlatformAdmin();
  const params = useParams();
  const router = useRouter();
  const contentId = params.contentId as string;

  const [data, setData] = useState<PackData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedUnits, setExpandedUnits] = useState<Set<number>>(new Set());
  const [expandedLessons, setExpandedLessons] = useState<Set<string>>(new Set());
  const [approving, setApproving] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [classes, setClasses] = useState<Array<{ id: string; name: string }>>([]);
  const [scheduleClassId, setScheduleClassId] = useState("");
  const [scheduleDate, setScheduleDate] = useState(new Date().toISOString().slice(0, 10));
  const [scheduleMsg, setScheduleMsg] = useState<string | null>(null);
  const [refining, setRefining] = useState(false);
  const [refineMsg, setRefineMsg] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      fetch(`/api/curriculum/${contentId}`).then((r) => {
        if (r.status === 401 || r.status === 403) { router.push("/login"); return null; }
        if (!r.ok) throw new Error("Failed to load pack");
        return r.json();
      }),
      fetch("/api/admin/classes").then((r) => r.json()).catch(() => ({ classes: [] })),
    ])
      .then(([packData, classData]) => {
        if (packData) {
          const normalized = packData.metadata
            ? {
                contentId: packData.metadata.contentId,
                grade: packData.metadata.grade,
                subject: packData.metadata.subject,
                status: packData.metadata.status,
                version: packData.metadata.version,
                payload: packData.payload,
              }
            : packData;
          setData(normalized);
        }
        setClasses(classData?.classes ?? []);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [contentId, router]);

  function toggleUnit(idx: number) {
    setExpandedUnits((prev) => {
      const next = new Set(prev);
      next.has(idx) ? next.delete(idx) : next.add(idx);
      return next;
    });
  }

  function toggleLesson(key: string) {
    setExpandedLessons((prev) => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  }

  async function handleApprove() {
    setApproving(true);
    try {
      const res = await fetch("/api/admin/curriculum/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contentId }),
      });
      if (!res.ok) throw new Error((await res.json()).error || "Approval failed");
      setData((prev) => prev ? { ...prev, status: "published", payload: { ...prev.payload, approvalStatus: "APPROVED" } } : prev);
    } catch (err: any) {
      alert(err.message);
    } finally {
      setApproving(false);
    }
  }

  async function handleSchedule() {
    if (!scheduleClassId) { setScheduleMsg("Select a class"); return; }
    setScheduling(true);
    setScheduleMsg(null);
    try {
      const res = await fetch("/api/admin/curriculum/schedule", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contentId, classId: scheduleClassId, scheduledDate: scheduleDate }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Scheduling failed");
      setScheduleMsg("Scheduled successfully!");
    } catch (err: any) {
      setScheduleMsg(err.message);
    } finally {
      setScheduling(false);
    }
  }

  async function handleRefineEliteDraft(originalContentId: string) {
    setRefining(true);
    setRefineMsg(null);
    try {
      const res = await fetch("/api/admin/curriculum/upgrade", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contentId: originalContentId }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(d?.error || "Elite refinement failed");
      setRefineMsg(`Created refined elite draft ${d.draftContentId}.`);
    } catch (err: any) {
      setRefineMsg(err.message);
    } finally {
      setRefining(false);
    }
  }

  if (loading) {
    return (
      <main className="min-h-screen bg-[var(--ll-bg)] text-[var(--ll-text)] flex items-center justify-center">
        <p className="text-sm text-[var(--ll-text-muted)]">Loading pack...</p>
      </main>
    );
  }

  if (error || !data) {
    return (
      <main className="min-h-screen bg-[var(--ll-bg)] text-[var(--ll-text)] px-4 py-8">
        <p className="text-red-400">{error || "Pack not found"}</p>
        <Link href="/admin/curriculum" className="text-xs text-[var(--ll-yellow)] mt-4 inline-block">Back</Link>
      </main>
    );
  }

  const payload = data.payload ?? {};
  const units = payload.units ?? [];
  const termPlan = payload.termPlan;
  const meta = payload.metadata ?? {};
  const isPending = data.status === "pending_approval";
  const upgradeMetadata = payload.upgradeMetadata;
  const originalPayload = upgradeMetadata?.originalSnapshot ?? null;
  const isEliteUpgrade = Boolean(upgradeMetadata);
  const qualityScores = upgradeMetadata?.qualityScores;
  const weakCategories = asArray(upgradeMetadata?.weakCategories);
  const improvementSummary = upgradeMetadata?.improvementSummary;
  const sectionImprovements = Array.isArray(upgradeMetadata?.sectionImprovements)
    ? upgradeMetadata.sectionImprovements
    : [];

  return (
    <main className="min-h-screen bg-[var(--ll-bg)] text-[var(--ll-text)]">
      <div className="absolute inset-0 -z-10 bg-[radial-gradient(circle_at_top,_#22c55e22,_transparent_60%)]" />
      <div className="mx-auto max-w-4xl px-4 py-6 space-y-6">
        <div>
          <Link href="/admin/curriculum" className="text-xs text-[var(--ll-yellow)] hover:text-[var(--ll-yellow)]">
            &larr; Back to Curriculum
          </Link>
          <div className="flex items-center gap-3 mt-2">
            <h1 className="text-2xl font-bold">{payload.title || contentId}</h1>
            {statusBadge(data.status)}
          </div>
          <p className="text-xs text-[var(--ll-text-muted)] mt-1">
            Grade {data.grade} &middot; {data.subject} &middot;
            {meta.unitCount} units &middot; {meta.lessonCount} lessons &middot; {meta.labCount} labs &middot; {meta.assessmentItemCount} assessment items
          </p>
        </div>

        {/* Actions */}
        <div className="flex flex-wrap gap-3">
          {isPending && (
            <button
              onClick={handleApprove}
              disabled={approving}
              className="rounded-xl bg-[var(--ll-yellow)] px-5 py-2.5 text-sm font-semibold text-[var(--ll-bg)] hover:opacity-90 disabled:opacity-50"
            >
              {approving ? "Approving..." : "Approve & Publish"}
            </button>
          )}

          {data.status === "published" && (
            <div className="flex items-center gap-2 rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)]/70 px-4 py-2">
              <select
                value={scheduleClassId}
                onChange={(e) => setScheduleClassId(e.target.value)}
                className="rounded-lg bg-[var(--ll-bg)] border border-[var(--ll-border)] px-2 py-1.5 text-xs text-[var(--ll-text)]"
              >
                <option value="">Select class...</option>
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
              <input
                type="date"
                value={scheduleDate}
                onChange={(e) => setScheduleDate(e.target.value)}
                className="rounded-lg bg-[var(--ll-bg)] border border-[var(--ll-border)] px-2 py-1.5 text-xs text-[var(--ll-text)]"
              />
              <button
                onClick={handleSchedule}
                disabled={scheduling}
                className="rounded-lg bg-[var(--ll-silver-soft)] px-4 py-1.5 text-xs font-semibold text-[var(--ll-text)] hover:bg-[var(--ll-silver-soft)] disabled:opacity-50"
              >
                {scheduling ? "..." : "Schedule"}
              </button>
              {scheduleMsg && (
                <span className={`text-xs ${scheduleMsg.includes("success") ? "text-[var(--ll-yellow)]" : "text-red-400"}`}>
                  {scheduleMsg}
                </span>
              )}
            </div>
          )}
        </div>

        {isEliteUpgrade && (
          <section className="rounded-xl border border-[var(--ll-yellow)]/30 bg-[var(--ll-yellow-soft)]/10 p-5 space-y-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-[var(--ll-yellow)]">
                Elite Curriculum Upgrade Draft
              </p>
              {upgradeMetadata.goldStandardLesson ? (
                <span className="mt-2 inline-flex rounded-full border border-[var(--ll-yellow)]/40 bg-[var(--ll-yellow-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ll-yellow)]">
                  Gold Standard Lesson
                </span>
              ) : null}
              <h2 className="mt-1 text-lg font-semibold">Original vs upgraded review</h2>
              <p className="mt-1 text-sm text-[var(--ll-text-muted)]">
                Original content is preserved under {upgradeMetadata.originalContentId}. This draft stays in the existing approval flow until an admin publishes it.
              </p>
              <p className="mt-1 text-xs text-[var(--ll-text-muted)]">
                Score source: {upgradeMetadata.scoreSource === "platform_content_rubric" ? "platform content rubric" : "stored rubric"}.
                {upgradeMetadata.modelSelfScores?.final?.total ? ` Model self-score: ${upgradeMetadata.modelSelfScores.final.total}.` : ""}
              </p>
            </div>
            <div className="grid gap-3 md:grid-cols-3">
              {qualityScoreBlock("Original quality", qualityScores?.before)}
              {qualityScoreBlock("Upgraded quality", qualityScores?.after)}
              <div className="rounded-lg border border-[var(--ll-border)] bg-[var(--ll-bg)]/60 p-3">
                <p className="text-xs font-semibold text-[var(--ll-text-muted)]">Score delta</p>
                <p className="mt-1 text-2xl font-bold text-[var(--ll-yellow)]">
                  {qualityScores?.delta >= 0 ? "+" : ""}
                  {qualityScores?.delta ?? 0}
                </p>
                <p className="mt-2 text-xs text-[var(--ll-text-muted)]">
                  Framework: {upgradeMetadata.governance?.frameworkVersion ?? "LiberiaLearn"}
                </p>
                <p className="mt-1 text-xs text-[var(--ll-text-muted)]">
                  Delta summary: {qualityScores?.before?.total ?? qualityScores?.before?.overall ?? "N/A"} to {qualityScores?.after?.total ?? qualityScores?.after?.overall ?? "N/A"}.
                </p>
                {qualityScores?.after?.tier ? (
                  <p className="mt-1 text-xs text-[var(--ll-text-muted)]">
                    Tier: <strong className="text-[var(--ll-text)]">{qualityScores.after.tier}</strong>
                  </p>
                ) : null}
              </div>
            </div>
            {weakCategories.length > 0 ? (
              <div className="rounded-lg border border-[var(--ll-yellow)]/30 bg-[var(--ll-bg)]/60 p-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold text-[var(--ll-text-muted)]">Weak categories</p>
                    <p className="mt-1 text-xs text-[var(--ll-text)]">{weakCategories.join(", ")}</p>
                  </div>
                  {platformAdmin && <button
                    onClick={() => handleRefineEliteDraft(upgradeMetadata.originalContentId)}
                    disabled={refining}
                    className="rounded-lg border border-[var(--ll-yellow)]/30 bg-[var(--ll-yellow-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--ll-yellow)] disabled:opacity-50"
                  >
                    {refining ? "Refining..." : "Refine weak categories"}
                  </button>}
                </div>
                {upgradeMetadata.refinement?.attempted ? (
                  <p className="mt-2 text-xs text-[var(--ll-text-muted)]">
                    Automatic refinement: {upgradeMetadata.refinement.applied ? "applied" : "attempted; first valid draft preserved"}.
                  </p>
                ) : null}
                {refineMsg ? <p className="mt-2 text-xs text-[var(--ll-text-muted)]">{refineMsg}</p> : null}
              </div>
            ) : null}
            {asArray(upgradeMetadata.improvementsSummary).length > 0 && (
              <div>
                <p className="text-xs font-semibold text-[var(--ll-text-muted)]">Key improvements</p>
                <ul className="mt-2 grid gap-2 text-xs text-[var(--ll-text)] sm:grid-cols-2">
                  {asArray(upgradeMetadata.improvementsSummary).map((item, index) => (
                    <li key={index} className="rounded-lg border border-[var(--ll-border)] bg-[var(--ll-bg)]/50 p-2">
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {improvementSummary ? (
              <div className="grid gap-3 md:grid-cols-3">
                {[
                  ["Strengths", improvementSummary.strengths],
                  ["Weaknesses", improvementSummary.weaknesses],
                  ["Improved", improvementSummary.what_was_improved],
                ].map(([label, values]: any) => (
                  <div key={label} className="rounded-lg border border-[var(--ll-border)] bg-[var(--ll-bg)]/50 p-3">
                    <p className="text-xs font-semibold text-[var(--ll-text-muted)]">{label}</p>
                    <ul className="mt-2 list-disc pl-4 text-xs text-[var(--ll-text)]">
                      {asArray(values).map((item, index) => <li key={index}>{item}</li>)}
                    </ul>
                  </div>
                ))}
              </div>
            ) : null}
            {sectionImprovements.length > 0 ? (
              <div>
                <p className="text-xs font-semibold text-[var(--ll-text-muted)]">Section improvement highlights</p>
                <div className="mt-2 grid gap-2 md:grid-cols-2">
                  {sectionImprovements.map((entry: any, index: number) => (
                    <div key={`${entry.section ?? "section"}-${index}`} className="rounded-lg border border-[var(--ll-border)] bg-[var(--ll-bg)]/50 p-3">
                      <p className="text-xs font-semibold text-[var(--ll-text)]">{entry.section}</p>
                      <p className="mt-1 text-xs text-[var(--ll-text-muted)]">{entry.improvement}</p>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="rounded-lg border border-[var(--ll-border)] bg-[var(--ll-bg)]/70 p-4">
                <h3 className="text-sm font-semibold">Original Lesson</h3>
                <p className="mt-1 text-xs text-[var(--ll-text-muted)]">
                  {originalPayload?.title ?? upgradeMetadata.originalContentId}
                </p>
                <div className="mt-3 space-y-3 text-xs text-[var(--ll-text)]">
                  <div>
                    <p className="font-semibold text-[var(--ll-text-muted)]">Objectives</p>
                    <ul className="mt-1 list-disc pl-4">
                      {asArray(originalPayload?.objectives).map((objective, index) => <li key={index}>{objective}</li>)}
                    </ul>
                  </div>
                  <div>
                    <p className="font-semibold text-[var(--ll-text-muted)]">Body excerpt</p>
                    <p className="mt-1 whitespace-pre-wrap text-[var(--ll-text-muted)]">
                      {excerpt(originalPayload?.body_standard ?? originalPayload?.body)}
                    </p>
                  </div>
                </div>
              </div>
              <div className="rounded-lg border border-[var(--ll-yellow)]/30 bg-[var(--ll-bg)]/70 p-4">
                <h3 className="text-sm font-semibold">Upgraded Draft</h3>
                <p className="mt-1 text-xs text-[var(--ll-text-muted)]">{payload.title}</p>
                <div className="mt-3 space-y-3 text-xs text-[var(--ll-text)]">
                  <div>
                    <p className="font-semibold text-[var(--ll-text-muted)]">Objectives</p>
                    <ul className="mt-1 list-disc pl-4">
                      {asArray(payload.objectives).map((objective, index) => <li key={index}>{objective}</li>)}
                    </ul>
                  </div>
                  <div>
                    <p className="font-semibold text-[var(--ll-text-muted)]">Body excerpt</p>
                    <p className="mt-1 whitespace-pre-wrap text-[var(--ll-text-muted)]">
                      {excerpt(payload.body_standard ?? payload.body)}
                    </p>
                  </div>
                  <div>
                    <p className="font-semibold text-[var(--ll-text-muted)]">Teacher support</p>
                    <ul className="mt-1 list-disc pl-4">
                      {asArray(payload.teacherNotes).slice(0, 4).map((note, index) => <li key={index}>{note}</li>)}
                    </ul>
                  </div>
                </div>
              </div>
            </div>
          </section>
        )}

        {!isEliteUpgrade && units.length === 0 && (
          <section className="rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)]/70 p-5 space-y-4">
            <h2 className="text-lg font-semibold">Lesson Review</h2>
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <p className="text-xs font-semibold text-[var(--ll-text-muted)]">Objectives</p>
                <ul className="mt-2 list-disc pl-4 text-xs text-[var(--ll-text)]">
                  {asArray(payload.objectives).map((objective, index) => <li key={index}>{objective}</li>)}
                </ul>
              </div>
              <div>
                <p className="text-xs font-semibold text-[var(--ll-text-muted)]">Teacher notes</p>
                <ul className="mt-2 list-disc pl-4 text-xs text-[var(--ll-text)]">
                  {asArray(payload.teacherNotes).map((note, index) => <li key={index}>{note}</li>)}
                </ul>
              </div>
            </div>
            <div>
              <p className="text-xs font-semibold text-[var(--ll-text-muted)]">Lesson body</p>
              <p className="mt-2 whitespace-pre-wrap text-xs text-[var(--ll-text-muted)]">
                {excerpt(payload.body_standard ?? payload.body, 1600)}
              </p>
            </div>
          </section>
        )}

        {/* Term Plan */}
        {termPlan && (
          <section className="rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)]/70 p-5">
            <h2 className="text-lg font-semibold mb-3">Term Plan</h2>
            <p className="text-sm text-[var(--ll-text)] mb-2">{termPlan.title}</p>
            <div className="grid gap-1 text-xs text-[var(--ll-text-muted)]">
              {(termPlan.weeks ?? []).map((w: any) => (
                <div key={w.week} className="flex gap-2">
                  <span className="text-[var(--ll-text-faint)] w-16 shrink-0">Week {w.week}</span>
                  <span className="text-[var(--ll-text)]">{w.topic}</span>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Units */}
        {units.map((unit: any, uIdx: number) => {
          const isExpanded = expandedUnits.has(uIdx);
          return (
            <section key={uIdx} className="rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)]/70">
              <button
                onClick={() => toggleUnit(uIdx)}
                className="w-full text-left p-5 flex items-center justify-between"
              >
                <div>
                  <h3 className="text-base font-semibold text-[var(--ll-text)]">
                    Unit {unit.unitNumber}: {unit.unitPlan?.title}
                  </h3>
                  <p className="text-xs text-[var(--ll-text-muted)] mt-0.5">
                    {unit.lessons?.length ?? 0} lessons &middot; {unit.assessment?.items?.length ?? 0} assessment items &middot; {unit.masteryChecks?.length ?? 0} mastery checks
                  </p>
                </div>
                <span className="text-[var(--ll-text-faint)] text-sm">{isExpanded ? "▼" : "▶"}</span>
              </button>

              {isExpanded && (
                <div className="px-5 pb-5 space-y-4 border-t border-[var(--ll-border)] pt-4">
                  {/* Objectives */}
                  {unit.unitPlan?.objectives?.length > 0 && (
                    <div>
                      <p className="text-xs font-medium text-[var(--ll-text-muted)] mb-1">Objectives</p>
                      <ul className="list-disc ml-4 text-xs text-[var(--ll-text)] space-y-0.5">
                        {unit.unitPlan.objectives.map((o: string, i: number) => (
                          <li key={i}>{o}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Lessons */}
                  <div>
                    <p className="text-xs font-medium text-[var(--ll-text-muted)] mb-2">Lessons</p>
                    <div className="space-y-2">
                      {(unit.lessons ?? []).map((lesson: any, lIdx: number) => {
                        const lessonKey = `${uIdx}-${lIdx}`;
                        const lessonExpanded = expandedLessons.has(lessonKey);
                        return (
                          <div key={lIdx} className="rounded-lg border border-[var(--ll-border)] bg-[var(--ll-bg)]/60">
                            <button
                              onClick={() => toggleLesson(lessonKey)}
                              className="w-full text-left px-3 py-2 flex items-center justify-between text-xs"
                            >
                              <span className="text-[var(--ll-text)]">
                                Day {lesson.day}: {lesson.title}
                                <span className="text-[var(--ll-text-faint)] ml-2">({lesson.focus})</span>
                              </span>
                              <span className="text-[var(--ll-text-faint)]">{lessonExpanded ? "▼" : "▶"}</span>
                            </button>
                            {lessonExpanded && lesson.labs?.length > 0 && (
                              <div className="px-3 pb-3 space-y-2">
                                {lesson.labs.map((lab: any, labIdx: number) => (
                                  <div key={labIdx} className="rounded-md border border-[var(--ll-border)] bg-[var(--ll-bg)]/40 p-2 text-xs space-y-1">
                                    <p className="font-semibold text-[var(--ll-text)]">{lab.title}</p>
                                    <p className="text-[var(--ll-text-muted)]"><strong>Objective:</strong> {lab.objective}</p>
                                    <p className="text-[var(--ll-text-muted)]"><strong>Materials:</strong> {lab.materials?.join(", ")}</p>
                                    <ol className="list-decimal ml-4 text-[var(--ll-text-muted)] space-y-0.5">
                                      {lab.steps?.map((s: string, si: number) => <li key={si}>{s}</li>)}
                                    </ol>
                                    <p className="text-[var(--ll-text-muted)]"><strong>Assessment:</strong> {lab.assessment}</p>
                                    {lab.safetyNotes && <p className="text-[var(--ll-yellow)]"><strong>Safety:</strong> {lab.safetyNotes}</p>}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Assessment */}
                  {unit.assessment?.items?.length > 0 && (
                    <div>
                      <p className="text-xs font-medium text-[var(--ll-text-muted)] mb-1">Assessment Items</p>
                      <div className="space-y-1">
                        {unit.assessment.items.map((item: any, i: number) => (
                          <div key={i} className="rounded-md border border-[var(--ll-border)] bg-[var(--ll-bg)]/40 px-3 py-2 text-xs">
                            <p className="text-[var(--ll-text)]">{item.question}</p>
                            <div className="mt-1 grid grid-cols-2 gap-1 text-[var(--ll-text-muted)]">
                              {item.options?.map((opt: any) => (
                                <span key={opt.label} className={opt.label === item.correctAnswer ? "text-[var(--ll-yellow)]" : ""}>
                                  {opt.label}. {opt.text}
                                </span>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Rubric */}
                  {unit.assessment?.rubric && (
                    <div>
                      <p className="text-xs font-medium text-[var(--ll-text-muted)] mb-1">Rubric: {unit.assessment.rubric.title}</p>
                      <div className="text-xs text-[var(--ll-text-muted)]">
                        {unit.assessment.rubric.criteria?.map((c: any, ci: number) => (
                          <div key={ci} className="mb-1">
                            <span className="text-[var(--ll-text)] font-medium">{c.name}:</span>{" "}
                            {c.levels?.map((l: any) => `${l.label} (${l.points}pts)`).join(" | ")}
                          </div>
                        ))}
                        <p className="text-[var(--ll-text-faint)] mt-1">Total: {unit.assessment.rubric.totalPossible} points</p>
                      </div>
                    </div>
                  )}

                  {/* Mastery Checks */}
                  {unit.masteryChecks?.length > 0 && (
                    <div>
                      <p className="text-xs font-medium text-[var(--ll-text-muted)] mb-1">Mastery Checks</p>
                      <div className="space-y-1">
                        {unit.masteryChecks.map((mc: any, mi: number) => (
                          <div key={mi} className="rounded-md border border-[var(--ll-border)] bg-[var(--ll-bg)]/40 px-3 py-2 text-xs">
                            <p className="text-[var(--ll-text)]">{mc.skill}</p>
                            <p className="text-[var(--ll-text-muted)] mt-0.5">{mc.prompt}</p>
                            <p className="text-[var(--ll-text-faint)] mt-0.5 italic">Pass: {mc.passThreshold}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </main>
  );
}
