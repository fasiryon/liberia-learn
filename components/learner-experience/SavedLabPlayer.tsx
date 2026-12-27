"use client";

import { useEffect, useRef, useState } from "react";
import { InteractiveLabPlayer } from "@/components/interactive-labs/v2/InteractiveLabPlayer";
import { createLabSaver, type LabSaveStatus } from "@/lib/interactive-labs/v2/saver";
import type { CapabilityProfile, LabAction, LabState } from "@/lib/interactive-labs/v2/types";
import type { SavedLab } from "@/lib/student/labSession";

const WORDS: Record<LabSaveStatus, string> = {
  saved: "Your work is saved.",
  saving: "Saving your work…",
  unsaved: "Your last steps are not saved yet. Keep this page open. They will be sent when you are connected again.",
  elsewhere: "This lab was also used on another page or device, so this page has stopped saving. Open the lab again to carry on from the saved work.",
  stopped: "This page has stopped saving your work. Open the lab again. If this happens again, tell your teacher.",
};

/** A lab that pupils may open. When a teacher has set it for a lesson, every step is saved and the pupil can carry on later. */
export function SavedLabPlayer({ labId, saved, onStateChange }: { labId: string; saved: SavedLab | null; onStateChange?: (state: LabState, profile: CapabilityProfile) => void }) {
  const [status, setStatus] = useState<LabSaveStatus>("saved");
  const saver = useRef<ReturnType<typeof createLabSaver> | null>(null);
  if (saved && !saver.current) saver.current = createLabSaver({ url: `/api/student/interactive-labs/${encodeURIComponent(labId)}/events`, sessionId: saved.sessionId, revision: saved.revision, onStatus: setStatus });
  const [onAction] = useState(() => (action: LabAction) => saver.current?.add(action));
  useEffect(() => {
    const send = () => void saver.current?.flush();
    const hidden = () => { if (document.visibilityState === "hidden") send(); };
    window.addEventListener("online", send); document.addEventListener("visibilitychange", hidden);
    return () => { window.removeEventListener("online", send); document.removeEventListener("visibilitychange", hidden); send(); };
  }, []);
  const problem = status === "unsaved" || status === "elsewhere" || status === "stopped";
  return <>
    <p role={problem ? "alert" : "status"} data-lab-saving={saved ? status : "off"} className={`mx-auto mb-3 max-w-6xl rounded-lg px-3 py-2 text-sm ${problem ? "bg-amber-200 font-semibold text-slate-950" : "text-slate-300"}`}>
      {saved ? WORDS[status] : "You can explore this lab. Your work is not saved, because your teacher has not set it for a lesson."}
    </p>
    <InteractiveLabPlayer labId={labId} onStateChange={onStateChange} initialState={saved?.revision ? saved.state : undefined} onAction={onAction} />
  </>;
}
