"use client";

import { useEffect, useState } from "react";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";
import "@/components/staff/StaffPages.css";

type AlertPrefs = {
  alertLowGrade: boolean;
  alertInactive: boolean;
  alertNewSubmission: boolean;
  alertGuardianMessage: boolean;
  dailyDigest: boolean;
  digestHour: number;
};

const TOGGLES: Array<{ key: keyof AlertPrefs; label: string; help: string }> = [
  { key: "alertLowGrade", label: "Low marks", help: "When a student's average goes below 60%." },
  { key: "alertInactive", label: "Student away from the app", help: "When a student has not signed in for 5 days or more." },
  { key: "alertNewSubmission", label: "Homework handed in", help: "When a student hands in homework." },
  { key: "alertGuardianMessage", label: "Message from a guardian", help: "When a guardian sends you a new message." },
  { key: "dailyDigest", label: "One summary a day", help: "One message each day, in place of one for each alert." },
];

export default function TeacherAlertPrefsPage() {
  const [prefs, setPrefs] = useState<AlertPrefs>({
    alertLowGrade: true,
    alertInactive: true,
    alertNewSubmission: true,
    alertGuardianMessage: true,
    dailyDigest: false,
    digestHour: 7,
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    fetch("/api/teacher/alert-prefs")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error())))
      .then((data) => { setPrefs(data); setLoaded(true); })
      .catch(() => setProblem("Your choices could not load. Check the connection and open this page again."))
      .finally(() => setLoading(false));
  }, []);

  async function handleToggle(key: keyof AlertPrefs, value: boolean | number) {
    const next = { ...prefs, [key]: value };
    setPrefs(next);
    setSaving(true);
    setMessage(null);
    setProblem(null);
    try {
      const res = await fetch("/api/teacher/alert-prefs", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [key]: value }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error || "That was not saved. Try again.");
      }
      setMessage("Saved.");
    } catch (err: any) {
      setProblem(err instanceof TypeError ? "That was not saved. Check the connection and try again." : err.message);
      setPrefs(prefs); // revert
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="home staff-narrow">
      <header className="home-top"><div><h1>Alert settings</h1><p>Choose what the app tells you about on your phone or computer.</p></div></header>
      {problem && <div className="home-unsent" data-problem role="alert"><p>{problem}</p></div>}
      {loading ? <p role="status">Loading…</p> : loaded && <section className="home-panel" aria-label="Your alerts">
        <ul className="staff-list w-full">{TOGGLES.map(({ key, label, help }) => <li key={key} className="home-row staff-row">
          <span><b id={`alert-${key}`}>{label}</b><small id={`help-${key}`}>{help}</small></span>
          <InteractiveButton className="staff-end" role="switch" aria-checked={Boolean(prefs[key])} aria-labelledby={`alert-${key}`} aria-describedby={`help-${key}`} primary={Boolean(prefs[key])} disabled={saving} onClick={() => handleToggle(key, !prefs[key])}>{prefs[key] ? "On" : "Off"}</InteractiveButton>
        </li>)}</ul>
        {prefs.dailyDigest && <label className="staff-field">Time of the summary (Liberia time)
          <select value={prefs.digestHour} onChange={(e) => handleToggle("digestHour", parseInt(e.target.value, 10))} disabled={saving}>
            {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}
          </select>
        </label>}
        {message && <p role="status">{message}</p>}
      </section>}
    </div>
  );
}
