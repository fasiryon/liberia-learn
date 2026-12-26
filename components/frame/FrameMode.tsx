"use client";

import { createContext, useContext } from "react";
import type { StudentMode } from "@/lib/student/schoolTheme";
import { ModeSwitch } from "./ModeSwitch";

/** Lets a full-screen lesson, which hides the tabs, still offer light and dark. */
export const FrameMode = createContext<{ mode: StudentMode; onChange: (mode: StudentMode) => void } | null>(null);

/** Nothing outside a frame that offers the choice (labs, previews, review pages). */
export function FrameModeSwitch() {
  const frame = useContext(FrameMode);
  return frame && <ModeSwitch mode={frame.mode} onChange={frame.onChange} />;
}
