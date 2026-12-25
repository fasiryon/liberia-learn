"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { longDate } from "@/lib/guardian/childAttendance";
import { sendToTeacher } from "./sendToTeacher";

const REASONS = [["Sick", "They were sick."], ["Family reason", "It was a family reason."], ["Transport", "They had no way to get to school."], ["Something else", ""]] as const;
type Teacher = { id: string; name: string; classIds: string[] };

/** Sends the teacher an ordinary message. It changes nothing in the register: only the teacher does that. */
export function TellTheSchool({ child, date, teachers, classId }: { child: { id: string; first: string }; date: string; teachers: Teacher[]; classId: string }) {
  const router = useRouter(), box = useRef<HTMLTextAreaElement>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [words, setWords] = useState("");
  const [teacher, setTeacher] = useState((teachers.find((row) => row.classIds.includes(classId)) ?? teachers[0]).id);
  const [state, setState] = useState<"idle" | "sending" | "sent" | "failed">("idle");
  const pick = (label: string, says: string) => { setReason(label); setWords(`${child.first} was away on ${longDate(date)}. ${says}`); setTimeout(() => box.current?.focus()); };
  async function send(event: React.FormEvent) {
    event.preventDefault(); setState("sending");
    const sent = await sendToTeacher({ studentId: child.id, teacherId: teacher, body: words });
    setState(sent ? "sent" : "failed"); if (sent) router.refresh();
  }
  if (state === "sent") return <p role="status">The message is sent to {teachers.find((row) => row.id === teacher)!.name}. The teacher decides what the attendance says.</p>;
  return <div className="parent-write"><p>Tell the school why, so the teacher knows.</p>
    <div className="parent-picks">{REASONS.map(([label, says]) => <InteractiveButton key={label} aria-pressed={reason === label} onClick={() => pick(label, says)}>{label}</InteractiveButton>)}</div>
    {reason && <form className="parent-write" onSubmit={send}>
      {teachers.length > 1 && <label>Teacher<select value={teacher} onChange={(event) => setTeacher(event.target.value)}>{teachers.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>}
      <label>Your message<textarea ref={box} required rows={3} maxLength={1000} value={words} onChange={(event) => setWords(event.target.value)} /></label>
      <div className="parent-picks"><InteractiveButton primary type="submit" disabled={state === "sending" || !words.trim()}>{state === "sending" ? "Sending…" : "Send to the teacher"}</InteractiveButton></div>
      <p role="alert">{state === "failed" && "The message was not sent. Your words are still here. Please try again."}</p></form>}
  </div>;
}
