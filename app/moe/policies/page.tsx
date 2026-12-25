"use client";

import { FormEvent, useEffect, useState } from "react";
import { InteractiveButton } from "@/components/ui/InteractiveButton";

type PolicyRow = {
  id: string;
  policyKey: string;
  scope: "NATIONAL" | "DISTRICT" | "SCHOOL";
  isActive: boolean;
  config: Record<string, unknown>;
};

type OverrideRow = {
  id: string;
  policyKey: string;
  targetType: string;
  targetId: string | null;
  reason: string;
  expiresAt: string | null;
};

type DirectiveRow = {
  id: string;
  title: string;
  description: string;
  policyType: string;
  targetScope: string;
  targetFilters: Record<string, unknown>;
  status: string;
  publishedAt: string | null;
  appliedAt: string | null;
  createdBy?: { name: string | null } | null;
  approvedBy?: { name: string | null } | null;
  applicationSummary?: { total: number; applied: number; pending: number; failed: number; needsReview: number };
};

export default function MoePoliciesPage() {
  const [policies, setPolicies] = useState<PolicyRow[]>([]);
  const [directives, setDirectives] = useState<DirectiveRow[]>([]);
  const [overrides, setOverrides] = useState<OverrideRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [form, setForm] = useState({
    policyKey: "ATTENDANCE_COMPLIANCE",
    scope: "NATIONAL",
    config: '{"maxRetroDays":7}',
  });
  const [directiveForm, setDirectiveForm] = useState({
    title: "",
    description: "",
    policyType: "curriculum_directive",
    targetScope: "national",
    targetFilters: "{}",
  });

  async function load() {
    const [policyRes, overrideRes] = await Promise.all([
      fetch("/api/moe/policies", { cache: "no-store" }),
      fetch("/api/moe/override", { cache: "no-store" }),
    ]);
    const [policyData, overrideData] = await Promise.all([policyRes.json(), overrideRes.json()]);
    if (!policyRes.ok || policyData?.error) {
      throw new Error(policyData?.error ?? "Failed to load policies");
    }
    if (!overrideRes.ok || overrideData?.error) {
      throw new Error(overrideData?.error ?? "Failed to load overrides");
    }
    setPolicies(policyData.policies ?? []);
    setDirectives(policyData.directives ?? []);
    setOverrides(overrideData.overrides ?? []);
    setLoaded(true);
  }

  useEffect(() => {
    load().catch((err) => setError(err.message));
  }, []);

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/moe/policies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          policyKey: form.policyKey,
          scope: form.scope,
          config: JSON.parse(form.config),
        }),
      });
      const data = await res.json();
      if (!res.ok || data?.error) {
        throw new Error(data?.error ?? "Failed to create policy");
      }
      await load();
    } catch (err: any) {
      setError(err.message ?? "Failed to create policy");
    } finally {
      setSaving(false);
    }
  }

  async function handleCreateDirective(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/moe/policies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: directiveForm.title,
          description: directiveForm.description,
          policyType: directiveForm.policyType,
          targetScope: directiveForm.targetScope,
          targetFilters: JSON.parse(directiveForm.targetFilters || "{}"),
        }),
      });
      const data = await res.json();
      if (!res.ok || data?.error) throw new Error(data?.error ?? "Failed to create directive");
      setDirectiveForm((current) => ({ ...current, title: "", description: "", targetFilters: "{}" }));
      await load();
    } catch (err: any) {
      setError(err.message ?? "Failed to create directive");
    } finally {
      setSaving(false);
    }
  }

  async function transitionDirective(id: string, status: string) {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/moe/policies/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      const data = await res.json();
      if (!res.ok || data?.error) throw new Error(data?.error ?? "Failed to update directive");
      await load();
    } catch (err: any) {
      setError(err.message ?? "Failed to update directive");
    } finally {
      setSaving(false);
    }
  }

  const words = (value: string) => value.replace(/_/g, " ").toLowerCase();
  const until = (value: string) => new Date(value).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" });
  const none = (text: string) => <p>{loaded ? text : error ? "This could not load." : "Loading…"}</p>;
  const move = (row: DirectiveRow, status: string, text: string) => <InteractiveButton disabled={saving} aria-label={`${text}: ${row.title}`} onClick={() => void transitionDirective(row.id, status)}>{text}</InteractiveButton>;
  return <div className="home"><header className="parent-top"><h1>Policies</h1><p>Rules for the country, a district or a school. The server applies them.</p></header><div className="parent-stack">
    {error && <p role="alert" className="home-unsent">{error}</p>}
    <section className="home-panel" aria-labelledby="directives-heading"><h2 id="directives-heading">Directives</h2>
      {!directives.length ? none("No directive has been written yet.") : <ul className="home-list">{directives.map((row) => <li key={row.id}><div className="home-row"><span><b>{row.title}</b><small>{words(row.policyType)} · {words(row.targetScope)}{row.approvedBy?.name ? ` · approved by ${row.approvedBy.name}` : ""}{row.applicationSummary ? ` · ${row.applicationSummary.needsReview} to check` : ""}</small><span>{row.description}</span></span><span className="staff-tag">{words(row.status)}</span>
        {row.status === "draft" && move(row, "pending_review", "Send for review")}{row.status === "pending_review" && <>{move(row, "approved", "Approve")}{move(row, "rejected", "Reject")}</>}{row.status === "approved" && move(row, "published", "Publish")}{row.status === "published" && move(row, "applied", "Ask schools to check")}{row.status !== "archived" && move(row, "archived", "Put away")}</div></li>)}</ul>}
      <details><summary>Write a directive</summary><form className="parent-write" onSubmit={handleCreateDirective}>
        <label>Title<input required value={directiveForm.title} onChange={(event) => setDirectiveForm((now) => ({ ...now, title: event.target.value }))} /></label>
        <label>What it says<textarea required rows={3} value={directiveForm.description} onChange={(event) => setDirectiveForm((now) => ({ ...now, description: event.target.value }))} /></label>
        <label>Kind<input value={directiveForm.policyType} onChange={(event) => setDirectiveForm((now) => ({ ...now, policyType: event.target.value }))} /></label>
        <label>For<select value={directiveForm.targetScope} onChange={(event) => setDirectiveForm((now) => ({ ...now, targetScope: event.target.value }))}>{[["national", "All of Liberia"], ["county", "County"], ["district", "District"], ["school", "School"], ["grade", "Grade"], ["subject", "Subject"]].map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></label>
        <label>Which ones (settings text)<textarea rows={2} value={directiveForm.targetFilters} onChange={(event) => setDirectiveForm((now) => ({ ...now, targetFilters: event.target.value }))} /></label>
        <InteractiveButton type="submit" primary disabled={saving}>Save as a draft</InteractiveButton></form></details></section>
    <section className="home-panel" aria-labelledby="rules-heading"><h2 id="rules-heading">Rules in use</h2>
      {!policies.length ? none("No rule has been added yet.") : <ul className="home-list">{policies.map((row) => <li key={row.id}><div className="home-row"><span><b>{words(row.policyKey)}</b></span><span className="staff-tag">{words(row.scope)}</span></div><details><summary>Settings</summary><pre>{JSON.stringify(row.config, null, 2)}</pre></details></li>)}</ul>}
      <details><summary>Add a rule</summary><form className="parent-write" onSubmit={handleCreate}>
        <label>Rule<input required value={form.policyKey} onChange={(event) => setForm((now) => ({ ...now, policyKey: event.target.value }))} /></label>
        <label>For<select value={form.scope} onChange={(event) => setForm((now) => ({ ...now, scope: event.target.value }))}><option value="NATIONAL">All of Liberia</option><option value="DISTRICT">District</option><option value="SCHOOL">School</option></select></label>
        <label>Settings text<textarea rows={3} value={form.config} onChange={(event) => setForm((now) => ({ ...now, config: event.target.value }))} /></label>
        <InteractiveButton type="submit" primary disabled={saving}>{saving ? "Saving…" : "Save the rule"}</InteractiveButton></form></details></section>
    <section className="home-panel" aria-labelledby="except-heading"><h2 id="except-heading">Exceptions</h2>
      {!overrides.length ? none("No exception has been made.") : <ul className="home-list">{overrides.map((row) => <li key={row.id}><div className="home-row"><span><b>{words(row.policyKey)}</b><small>{row.targetId ? `One ${words(row.targetType)}` : "Everyone"}{row.expiresAt ? ` · until ${until(row.expiresAt)}` : ""}</small><span>{row.reason}</span></span></div></li>)}</ul>}</section>
  </div></div>;
}
