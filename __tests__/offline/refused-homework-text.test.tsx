import fs from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RefusedWorkText } from "@/components/student/RefusedWorkText";
import { studentConflictMessage } from "@/lib/offline/conflictCopy";
import { normalizeReasonCode } from "@/lib/offline/syncDiagnosticsContract";

// T1-INTERIM R2-2: refused homework stayed on the device, but no screen showed the text.
const refused = { type: "assignment-submission", payload: { assignmentId: "a1", content: "My <essay>, second part" } };

describe("refused homework text", () => {
  it("shows the student's own text, read only and escaped", () => {
    const html = renderToStaticMarkup(<RefusedWorkText item={refused} />);
    expect(html).toContain("Your saved text");
    expect(html).toContain("My &lt;essay&gt;, second part");
    expect(html).toMatch(/<textarea[^>]*readOnly/i);
  });
  it("shows nothing for other items or empty text", () => {
    for (const item of [
      { type: "attendance", payload: { content: "x" } },
      { type: "assignment-submission", payload: { content: "  " } },
      { type: "assignment-submission", payload: { content: 5 } },
      { type: "assignment-submission" },
    ]) expect(renderToStaticMarkup(<RefusedWorkText item={item} />)).toBe("");
  });
  it("is on the Offline Status page, inside the conflict list", () => {
    const page = fs.readFileSync("app/student/offline-status/page.tsx", "utf8");
    expect(page).toMatch(/conflicts\.map\([\s\S]*?<RefusedWorkText item=\{item\} \/>[\s\S]*?waiting\.length/);
  });
  it("does not claim more than the server knows, and the code is a known one", () => {
    const text = studentConflictMessage("assignment_newer_server_version");
    expect(text).toContain("looks newer than this one");
    expect(text).not.toContain("You sent");
    expect(normalizeReasonCode("assignment_newer_server_version")).toBe("assignment_newer_server_version");
  });
});
