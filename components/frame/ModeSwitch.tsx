"use client";

import { Moon, Sun } from "lucide-react";
import { STUDENT_MODE_COOKIE, type StudentMode } from "@/lib/student/schoolTheme";

export function ModeSwitch({ mode, onChange }: { mode: StudentMode; onChange: (mode: StudentMode) => void }) {
  const next = mode === "light" ? "dark" : "light";
  return <button type="button" className="pdv2-mode" data-mode-switch aria-label={`Switch to ${next}`} onClick={() => {
    // Kept on this device so the next page is drawn in the person's choice from the start.
    document.cookie = `${STUDENT_MODE_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
    onChange(next);
  }}>{mode === "light" ? <Moon size={22} aria-hidden="true" /> : <Sun size={22} aria-hidden="true" />}</button>;
}
