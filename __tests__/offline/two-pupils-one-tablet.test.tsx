// @vitest-environment jsdom
// Atlas, 29 December 2026: on a shared tablet a late answer about the last pupil must never take the device back.
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const published = vi.hoisted(() => [] as (string | null)[]);
vi.mock("@/lib/offline/activePartition", () => ({ publishActivePartition: async (key: string | null) => { published.push(key); } }));
vi.mock("next/navigation", () => ({ usePathname: () => "/student/today", useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
import { clearActiveSessionPartition, clearStoredSessionIdentity, confirmedPupil, detectAndSetActiveSessionPartition, setActiveSessionPartition } from "@/lib/offline-session";
import { StudentShellV2 } from "@/components/student/StudentShellV2";

type Answer = (id: string | null) => void;
const waiting: Answer[] = [];
beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; waiting.length = 0; clearActiveSessionPartition(); clearStoredSessionIdentity(); published.length = 0;
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal("fetch", vi.fn(() => new Promise((done) => { waiting.push((id) => done({ ok: true, json: async () => ({ user: id ? { id, schoolId: "s1" } : null }) } as never)); })));
});
const who = () => /^u:([^|]+)/.exec(confirmedPupil() ?? "")?.[1] ?? null;
const last = () => /^u:([^|]+)/.exec(published.at(-1) ?? "")?.[1] ?? null;

describe("a session answer that comes late", () => {
  it("about pupil A does not replace pupil B, who signed in meanwhile", async () => {
    const lookup = detectAndSetActiveSessionPartition(); setActiveSessionPartition({ userId: "b", schoolId: "s1" }); waiting[0]("a");
    expect((await lookup).userId).toBe("b"); expect([who(), last()]).toEqual(["b", "b"]);
  });
  it("does not sign a pupil in again after a sign-out", async () => {
    setActiveSessionPartition({ userId: "a", schoolId: "s1" }); const lookup = detectAndSetActiveSessionPartition();
    clearActiveSessionPartition(); clearStoredSessionIdentity(); waiting[0]("a");
    expect((await lookup).userId).toBeNull(); expect([who(), last()]).toEqual([null, null]);
  });
  it("loses to a later question, in whichever order the two answers come", async () => {
    for (const order of [[0, 1], [1, 0]]) {
      waiting.length = 0; const both = [detectAndSetActiveSessionPartition(), detectAndSetActiveSessionPartition()];
      for (const which of order) { waiting[which](which ? "b" : "a"); await both[which]; }
      expect([who(), last()], order.join()).toEqual(["b", "b"]);
    }
  });
  it("still counts when nothing happened meanwhile, also when nobody is signed in any more", async () => {
    let lookup = detectAndSetActiveSessionPartition(); waiting[0]("a"); await lookup; expect(who()).toBe("a");
    lookup = detectAndSetActiveSessionPartition(); waiting[1](null); await lookup; expect(who()).toBeNull();
  });
});

it("a page inside the student shell never runs for one pupil while the device belongs to another", async () => {
  const seen: string[] = [], problems = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const Page = ({ pupil }: { pupil: string }) => { seen.push(`${pupil}:${who()}`); useEffect(() => { seen.push(`${pupil}:${who()}`); }, [pupil]); return <p>{pupil}</p>; };
  const host = document.body.appendChild(document.createElement("div")), root = createRoot(host);
  const show = (pupil: string) => act(async () => { root.render(<StudentShellV2 identity={{ userId: pupil, schoolId: "s1", name: pupil, grade: 4 } as never}><Page pupil={pupil} /></StudentShellV2>); });
  setActiveSessionPartition({ userId: "earlier", schoolId: "s1" });
  await show("a"); await show("b"); expect(host.textContent).toContain("b");
  expect([...new Set(seen)]).toEqual(["a:a", "b:b"]);
  expect(problems.mock.calls.flat().join(" ")).not.toMatch(/Cannot update a component/);
  await act(async () => root.unmount()); host.remove(); problems.mockRestore();
});
