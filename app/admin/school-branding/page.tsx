"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { isChosenColour, LIBERIALEARN_GOLD } from "@/lib/student/schoolTheme";

// Empty means "not chosen": it is saved as no colour and the pages use LiberiaLearn gold.
const chosen = (value: unknown) => (isChosenColour(value) ? value : "");
const shown = (value: string) => (/^#[0-9a-f]{6}$/i.test(value) ? value : LIBERIALEARN_GOLD);

type Branding = {
  primaryHex: string;
  secondaryHex: string;
  accentHex: string;
  logoUrl: string;
  motto: string;
  welcomeMsg: string;
};

export default function SchoolBrandingPage() {
  const router = useRouter();
  const [branding, setBranding] = useState<Branding>({
    primaryHex: "",
    secondaryHex: "",
    accentHex: "",
    logoUrl: "",
    motto: "",
    welcomeMsg: "",
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [logoPreviewFailed, setLogoPreviewFailed] = useState(false);

  useEffect(() => {
    fetch("/api/admin/school-branding")
      .then((res) => {
        if (res.status === 401 || res.status === 403) { router.push("/login"); return null; }
        return res.json();
      })
      .then((data) => {
        if (data) {
          setBranding({
            primaryHex: chosen(data.primaryHex),
            secondaryHex: chosen(data.secondaryHex),
            accentHex: chosen(data.accentHex),
            logoUrl: data.logoUrl || "",
            motto: data.motto || "",
            welcomeMsg: data.welcomeMsg || "",
          });
        }
      })
      .finally(() => setLoading(false));
  }, [router]);

  useEffect(() => {
    setLogoPreviewFailed(false);
  }, [branding.logoUrl]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch("/api/admin/school-branding", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(branding),
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Save failed");
      }
      setMessage("Branding saved successfully.");
    } catch (err: any) {
      setMessage(err.message);
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <main className="min-h-screen bg-[var(--ll-bg)] text-[var(--ll-text)] flex items-center justify-center">
        <p className="text-sm text-[var(--ll-text-muted)]">Loading...</p>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[var(--ll-bg)] text-[var(--ll-text)]">
      <div className="absolute inset-0 -z-10 bg-[radial-gradient(circle_at_top,_#ec489922,_transparent_60%)]" />
      <div className="mx-auto max-w-3xl px-4 py-6 space-y-8">
        <div>
          <Link href="/admin" className="text-xs text-[var(--ll-yellow)] hover:text-[var(--ll-yellow)]">
            &larr; Back to Admin Console
          </Link>
          <h1 className="text-2xl font-bold mt-2">School Branding</h1>
          <p className="text-sm text-[var(--ll-text-muted)] mt-1">
            Customize your school&apos;s colors, logo, and messaging.
          </p>
        </div>

        <form onSubmit={handleSave} className="rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)]/70 p-6 space-y-6">
          <div className="grid gap-5 sm:grid-cols-3">
            {[
              { label: "Primary Color", key: "primaryHex" as const },
              { label: "Secondary Color", key: "secondaryHex" as const },
              { label: "Accent Color", key: "accentHex" as const },
            ].map(({ label, key }) => (
              <div key={key}>
                <label className="block text-xs font-medium text-[var(--ll-text-muted)] mb-1">{label}</label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    aria-label={`Pick: ${label}`}
                    value={shown(branding[key])}
                    onChange={(e) => setBranding({ ...branding, [key]: e.target.value })}
                    className="h-10 w-10 rounded-lg border border-[var(--ll-border)] cursor-pointer bg-transparent"
                  />
                  <input
                    type="text"
                    aria-label={label}
                    placeholder="Not chosen"
                    value={branding[key]}
                    onChange={(e) => setBranding({ ...branding, [key]: e.target.value })}
                    className="flex-1 rounded-lg bg-[var(--ll-bg)] border border-[var(--ll-border)] px-3 py-2 text-sm text-[var(--ll-text)] font-mono focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>
            ))}
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--ll-text-muted)] mb-1">Logo URL</label>
            <input
              type="url"
              value={branding.logoUrl}
              onChange={(e) => setBranding({ ...branding, logoUrl: e.target.value })}
              placeholder="https://example.com/logo.png"
              className="w-full rounded-lg bg-[var(--ll-bg)] border border-[var(--ll-border)] px-3 py-2 text-sm text-[var(--ll-text)] focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--ll-text-muted)] mb-1">School Motto</label>
            <input
              type="text"
              value={branding.motto}
              onChange={(e) => setBranding({ ...branding, motto: e.target.value })}
              placeholder="Excellence in Education"
              className="w-full rounded-lg bg-[var(--ll-bg)] border border-[var(--ll-border)] px-3 py-2 text-sm text-[var(--ll-text)] focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--ll-text-muted)] mb-1">Welcome Message</label>
            <textarea
              value={branding.welcomeMsg}
              onChange={(e) => setBranding({ ...branding, welcomeMsg: e.target.value })}
              rows={3}
              placeholder="Welcome to our school..."
              className="w-full rounded-lg bg-[var(--ll-bg)] border border-[var(--ll-border)] px-3 py-2 text-sm text-[var(--ll-text)] focus:outline-none focus:border-emerald-500 resize-none"
            />
          </div>

          {/* Live preview */}
          <div>
            <p className="text-xs font-medium text-[var(--ll-text-muted)] mb-2">Preview</p>
            <div
              className="rounded-xl border border-[var(--ll-border)] p-4 flex items-center gap-3"
              style={{ background: shown(branding.primaryHex) + "22" }}
            >
              {branding.logoUrl && !logoPreviewFailed ? (
                <Image
                  loader={({ src }) => src}
                  unoptimized
                  src={branding.logoUrl}
                  alt="Logo"
                  width={40}
                  height={40}
                  className="h-10 w-10 rounded-lg object-cover"
                  onError={() => setLogoPreviewFailed(true)}
                />
              ) : (
                <div
                  className="h-10 w-10 rounded-lg flex items-center justify-center text-[var(--ll-text)] font-bold text-sm"
                  style={{ background: shown(branding.primaryHex) }}
                >
                  S
                </div>
              )}
              <div>
                <p className="text-sm font-semibold" style={{ color: shown(branding.primaryHex) }}>
                  Your School Name
                </p>
                {branding.motto && (
                  <p className="text-xs text-[var(--ll-text-muted)] italic">{branding.motto}</p>
                )}
              </div>
              <div className="ml-auto flex gap-2">
                <span
                  className="h-5 w-5 rounded-full border border-white/20"
                  style={{ background: shown(branding.primaryHex) }}
                  title="Primary"
                />
                <span
                  className="h-5 w-5 rounded-full border border-white/20"
                  style={{ background: shown(branding.secondaryHex) }}
                  title="Secondary"
                />
                <span
                  className="h-5 w-5 rounded-full border border-white/20"
                  style={{ background: shown(branding.accentHex) }}
                  title="Accent"
                />
              </div>
            </div>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-[var(--ll-yellow)] px-6 py-3 text-sm font-semibold text-[var(--ll-bg)] shadow-lg shadow-emerald-500/30 hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {saving ? "Saving..." : "Save Branding"}
          </button>

          {message && (
            <p className={`text-sm ${message.includes("success") ? "text-[var(--ll-yellow)]" : "text-red-400"}`}>
              {message}
            </p>
          )}
        </form>
      </div>
    </main>
  );
}
