/** What the placement page says about the first results, from teacher checks only. */
export function calibrationSignal(reviewed: number, overrideRate: number): { label: string; level: "none" | "green" | "amber" | "red" } {
  if (reviewed === 0) return { label: "No teacher has checked a result yet", level: "none" };
  if (overrideRate <= 15) return { label: "AI is well-calibrated", level: "green" };
  if (overrideRate <= 30) return { label: "Review AI calibration", level: "amber" };
  return { label: "AI needs recalibration", level: "red" };
}
