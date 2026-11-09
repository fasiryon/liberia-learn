/**
 * U5 (Milestone A): a direct link to a rotating lesson outside its scheduled block shows a plain explanation and the
 * ways back, never the lesson. The server decides (loadStudentLearningPreviewOutcome -> {refused:"NOT_SCHEDULED_NOW"});
 * the page only explains. Any other refusal stays a 404 with no reason (nothing disclosed).
 */
import {beforeEach,describe,expect,it,vi} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
const mocks=vi.hoisted(()=>({outcome:vi.fn(),notFound:vi.fn(()=>{throw Object.assign(new Error("NEXT_NOT_FOUND"),{digest:"NEXT_NOT_FOUND"});})}));
vi.mock("next/navigation",()=>({notFound:mocks.notFound}));
vi.mock("next/cache",()=>({unstable_noStore:()=>undefined}));
vi.mock("@/lib/auth",()=>({requireRole:async()=>({id:"student",role:"STUDENT",schoolId:"school"})}));
vi.mock("@/lib/db",()=>({prisma:{}}));
vi.mock("@/components/learner-experience/LearningPreviewPlayer",()=>({LearningPreviewPlayer:()=>"PLAYER"}));
vi.mock("@/lib/curriculum/v4/learningPreview",()=>({isLearningPreviewEnabled:()=>true,parsePreviewSelection:(s:string)=>s,loadStudentLearningPreviewOutcome:mocks.outcome}));
import LearningPreviewPage from "@/app/learn/preview/[selection]/page";
beforeEach(()=>{mocks.outcome.mockReset();mocks.notFound.mockClear();});
const render=async()=>renderToStaticMarkup(await LearningPreviewPage({params:{selection:"factory@4.0.0-schoolday@lesson"}}) as React.ReactElement);

describe("U5: not scheduled now",()=>{
  it("explains the schedule, offers the ways back, and renders no lesson",async()=>{
    mocks.outcome.mockResolvedValue({refused:"NOT_SCHEDULED_NOW"});
    const html=await render();
    expect(html).toContain('data-preview-refusal="NOT_SCHEDULED_NOW"');
    expect(html).toContain("This lesson is not scheduled right now");
    expect(html).toContain("outside your lesson times for practice or revision");
    expect(html).toContain('href="/learn/day"');
    expect(html).toContain('href="/student/homework"');
    expect(html).not.toContain("PLAYER");
    expect(mocks.notFound).not.toHaveBeenCalled();
  });
  it("any other refusal is still a plain 404 with no reason",async()=>{
    mocks.outcome.mockResolvedValue(null);
    await expect(render()).rejects.toThrow("NEXT_NOT_FOUND");
  });
  it("an admitted lesson still renders the player",async()=>{
    mocks.outcome.mockResolvedValue({identity:{packageHash:"h"},expiresAt:"x",experience:{},sceneAttachments:{},offlineAuthorization:null,offlineIntegritySha256:null});
    expect(await render()).toContain("PLAYER");
  });
});
