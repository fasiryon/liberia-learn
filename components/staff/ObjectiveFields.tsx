"use client";

import { InteractiveButton } from "@/components/ui/InteractiveButton";

/** What pupils will learn: up to eight short lines. */
export function ObjectiveFields({ value, onChange }: { value: string[]; onChange: (next: string[]) => void }) {
  return (
    <fieldset className="staff-field">
      <legend>Learning objectives (up to 8)</legend>
      {value.map((objective, i) => (
        <div key={i} className="staff-line">
          <input value={objective} onChange={(e) => onChange(value.map((old, j) => (j === i ? e.target.value : old)))} placeholder={`Objective ${i + 1}`} aria-label={`Objective ${i + 1}`} />
          {value.length > 1 && <InteractiveButton onClick={() => onChange(value.filter((_, j) => j !== i))} aria-label={`Remove objective ${i + 1}`}>Remove</InteractiveButton>}
        </div>
      ))}
      {value.length < 8 && <div><InteractiveButton onClick={() => onChange([...value, ""])}>Add objective</InteractiveButton></div>}
    </fieldset>
  );
}
