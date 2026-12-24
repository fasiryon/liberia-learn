// @vitest-environment jsdom
// A button that the server would refuse is not shown.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), useParams: () => ({}) }));
vi.mock("@/app/teacher/TeacherDashboardBackLink", () => ({ TeacherDashboardBackLink: () => null }));
import AdminCurriculumPage from "@/app/admin/curriculum/page";
import TeacherCurriculumPage from "@/app/teacher/curriculum/page";
import { PlatformAdminProvider } from "@/components/admin/PlatformAdmin";
let host: HTMLDivElement, root: Root;
const MAKING = ["Batch generate audio", "Process next audio job", "AI Upgrade to Elite", "Generate Audio", "Generate lesson"];
beforeAll(() => { (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, json: async () => ({ items: [{ id: "1", contentId: "c1", grade: 4, subject: "MATH", contentType: "lesson", status: "pending_approval", payload: { title: "Fractions" }, createdAt: "2026-12-24" }], gradeStats: [], subjectStats: [] }) }));
  host = document.body.appendChild(document.createElement("div")); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const show = async (page: JSX.Element) => { await act(async () => root.render(page)); await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
const buttons = () => [...host.querySelectorAll("button")].map((button) => button.textContent!.trim());

describe("the lesson page", () => {
  it("shows a school administrator the lessons, but no button for making or voicing one", async () => {
    await show(<AdminCurriculumPage />);
    expect(host.textContent).toContain("Fractions"); expect(host.textContent).toContain("Import Existing Curriculum");
    for (const name of MAKING) expect(buttons()).not.toContain(name);
    expect(host.textContent).not.toContain("auto-approved");
  });
  it("shows a platform administrator all of them", async () => {
    await show(<PlatformAdminProvider value><AdminCurriculumPage /></PlatformAdminProvider>);
    for (const name of MAKING) expect(buttons()).toContain(name);
    expect(host.textContent).toContain("Every generated lesson waits for review");
  });
  it("shows a teacher the lessons and no form that is always refused", async () => {
    await show(<TeacherCurriculumPage />);
    expect(host.textContent).toContain("Fractions"); expect(host.querySelector("form")).toBeNull();
  });
});
