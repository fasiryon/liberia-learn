"use client";

import { useEffect, useRef, useState } from "react";
import { InteractiveLabPlayer } from "@/components/interactive-labs/v2/InteractiveLabPlayer";
import { createLabSaver, isOlderCopy, type LabSaveStatus } from "@/lib/interactive-labs/v2/saver";
import type { CapabilityProfile, LabAction, LabState } from "@/lib/interactive-labs/v2/types";
import type { SavedLab } from "@/lib/student/labSession";

const WORDS: Record<LabSaveStatus, string> = {
  ready: "Each step you do here is saved.",
  saved: "Your work is saved.",
  saving: "Saving your work…",
  unsaved: "Your last steps are not saved yet. Keep this page open. They will be sent when you are connected again.",
  elsewhere: "This lab was also used on another page or device, so this page has stopped saving. Open the saved work to carry on.",
  reviewed: "Your teacher has marked this work, so it cannot change now. You can still explore the lab. New steps are not saved.",
  updated: "This lab was updated while this page was open, so your last steps here cannot be saved. Open the lab again to carry on.",
  stopped: "This page has stopped saving your work. Open the saved work to carry on. If this happens again, tell your teacher.",
};
const NOT_SET = "You can explore this lab. Your work is not saved, because your teacher has not set it for a lesson.";
const reloadPage = () => window.location.reload();

/** A lab that pupils may open. When a teacher has set it for a lesson, every step is saved and the pupil can carry on later. */
export function SavedLabPlayer({ labId, saved, onStateChange, reload = reloadPage }: { labId: string; saved: SavedLab | null; onStateChange?: (state: LabState, profile: CapabilityProfile) => void; reload?: () => void }) {
  const [status, setStatus] = useState<LabSaveStatus>(saved?.locked ? "reviewed" : "ready");
  // Going back can show a copy of this page from before the last save. Only a full load brings the saved work.
  const [older] = useState(() => !!saved && isOlderCopy(saved.sessionId, saved.revision));
  useEffect(() => { if (older) reload(); }, [older, reload]);
  const saver = useRef<ReturnType<typeof createLabSaver> | null>(null);
  if (saved && !saved.locked && !saver.current) saver.current = createLabSaver({ url: `/api/student/interactive-labs/${encodeURIComponent(labId)}/events`, sessionId: saved.sessionId, labVersion: saved.labVersion, revision: saved.revision, onStatus: setStatus });
  const [onAction] = useState(() => (action: LabAction) => saver.current?.add(action));
  useEffect(() => {
    const send = () => void saver.current?.flush();
    const hidden = () => { if (document.visibilityState === "hidden") send(); };
    window.addEventListener("online", send); document.addEventListener("visibilitychange", hidden);
    return () => { window.removeEventListener("online", send); document.removeEventListener("visibilitychange", hidden); send(); };
  }, []);
  if (older) return <p role="status" className="mx-auto max-w-6xl px-3 py-2 text-sm text-slate-300">Opening your saved work…</p>;
  const reopen = status === "elsewhere" || status === "updated" || status === "stopped", problem = reopen || status === "unsaved" || status === "reviewed";
  return <>
    <div role={problem ? "alert" : "status"} data-lab-saving={saved ? status : "off"} className={`mx-auto mb-3 flex max-w-6xl flex-wrap items-center gap-3 rounded-lg px-3 py-2 text-sm ${problem ? "bg-amber-200 font-semibold text-slate-950" : "text-slate-300"}`}>
      <p>{saved ? WORDS[status] : NOT_SET}</p>
      {reopen && <button type="button" onClick={reload} className="min-h-11 rounded-full bg-slate-950 px-4 text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-950">{status === "updated" ? "Open the lab again" : "Open the saved work"}</button>}
    </div>
    <InteractiveLabPlayer labId={labId} onStateChange={onStateChange} initialState={saved?.revision ? saved.state : undefined} onAction={onAction} />
  </>;
}
