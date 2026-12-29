"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { InteractiveButton } from "@/components/ui/InteractiveButton";

type Props = {
  classId?: string;
  weekStart?: string;
  audience?: "student" | "teacher";
};

type Status = "idle" | "generating" | "ready" | "error";

export function DownloadPackButton({ classId, weekStart, audience }: Props) {
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState<string | null>(null);
  const [packInfo, setPackInfo] = useState<{ url: string; lessonCount: number } | null>(null);

  async function handleDownload() {
    setStatus("generating");
    setError(null);
    try {
      const res = await fetch("/api/packs/week", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ classId, weekStart, audience }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error((res.status < 500 && data.error) || "The lessons could not be made ready. Check the connection and try again.");
      }
      setPackInfo({ url: data.downloadUrl, lessonCount: data.lessonCount });
      setStatus("ready");
      // Trigger browser download
      const a = document.createElement("a");
      a.href = data.downloadUrl;
      a.download = `lessons-pack-${weekStart ?? "this-week"}.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The lessons could not be made ready. Try again.");
      setStatus("error");
    }
  }

  return (
    <div className="staff-pack">
      <InteractiveButton primary onClick={handleDownload} disabled={status === "generating"} aria-busy={status === "generating"}>
        <Download size={18} aria-hidden="true" />
        {status === "generating" ? "Getting it ready…" : status === "error" ? "Try again" : "Download this week's lessons"}
      </InteractiveButton>
      {status === "error" && <p role="alert">{error}</p>}
      {status === "ready" && packInfo && <p role="status">{packInfo.lessonCount === 1 ? "1 lesson" : `${packInfo.lessonCount} lessons`} ready. <a href={packInfo.url}>Download again</a></p>}
    </div>
  );
}
