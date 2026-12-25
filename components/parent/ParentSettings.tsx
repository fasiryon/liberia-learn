"use client";

import { useCallback, useEffect, useState } from "react";
import { InteractiveButton } from "@/components/ui/InteractiveButton";

type Choices = { attendance: boolean; examResults: boolean; lowPerformance: boolean; weeklyDigest: boolean };
const WORDS: Array<[keyof Choices, string]> = [["attendance", "When my child is away or late"], ["examResults", "When there are exam results"], ["lowPerformance", "When my child is finding work hard"], ["weeklyDigest", "How the week went, every Saturday"]];

export function ParentSettings() {
  const [phone, setPhone] = useState<string | null>(null);
  const [choices, setChoices] = useState<Choices | null>(null);
  const [failed, setFailed] = useState(false);
  const [state, setState] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const load = useCallback(async () => {
    try { const res = await fetch("/api/guardian/settings", { cache: "no-store" }); const body = res.ok ? await res.json() : null; if (!body?.preferences) throw new Error("unavailable"); setPhone(body.phoneNumber || null); setChoices(body.preferences); setFailed(false); } catch { setFailed(true); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  async function save(event: React.FormEvent) {
    event.preventDefault(); setState("saving");
    const ok = await fetch("/api/guardian/settings", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(choices) }).then((res) => res.ok, () => false);
    setState(ok ? "saved" : "failed");
  }
  return <div className="home" aria-busy={!choices && !failed}><header className="parent-top"><h1>Settings</h1></header>
    {failed ? <div className="home-unsent" data-problem role="alert"><p>Your settings could not load.</p><InteractiveButton onClick={() => void load()}>Try again</InteractiveButton></div> : !choices ? <p role="status">Loading your settings…</p> : <div className="parent-stack">
      <section className="home-panel" aria-labelledby="phone-heading"><h2 id="phone-heading">Phone number</h2><p>{phone ?? "The school has no phone number for you."}</p><p>To change it, ask your child&apos;s school.</p></section>
      <section className="home-panel" aria-labelledby="texts-heading"><h2 id="texts-heading">Text messages</h2><form className="parent-write" onSubmit={save}>
        {WORDS.map(([key, words]) => <label key={key} className="parent-check"><input type="checkbox" checked={choices[key]} onChange={(event) => { setChoices({ ...choices, [key]: event.target.checked }); setState("idle"); }} />{words}</label>)}
        <div className="parent-picks"><InteractiveButton primary type="submit" disabled={state === "saving"}>{state === "saving" ? "Saving…" : "Save"}</InteractiveButton></div>
        <p role={state === "failed" ? "alert" : "status"}>{state === "saved" ? "Saved." : state === "failed" ? "This was not saved. Please try again." : ""}</p></form></section></div>}
  </div>;
}
