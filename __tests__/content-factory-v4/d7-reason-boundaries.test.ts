/**
 * D-7 NOT_SCHEDULED_NOW boundaries (CoS interim review of ec76514b, P2 follow-ups 1-3). Real learningPreview module:
 *  1. every earlier admission failure stays a plain null (no reason disclosed);
 *  2. the {refused} path reads NO package bytes, and the legacy wrapper returns null for it;
 *  3. a scheduled (day-page) binding never yields the reason: only an unscheduled direct link can, so the U5 wording
 *     ("open this lesson outside your lesson times") is always true where it appears.
 */
import {beforeEach,describe,expect,it,vi} from "vitest";
const spies=vi.hoisted(()=>({draft6:vi.fn(),schoolday:vi.fn()}));
vi.mock("@/lib/curriculum/v4/draft6Review",async importOriginal=>{
  const original=await importOriginal<typeof import("@/lib/curriculum/v4/draft6Review")>();
  spies.draft6.mockImplementation(original.loadDraft6Review);
  return {...original,loadDraft6Review:spies.draft6};
});
vi.mock("@/lib/curriculum/v4/schooldayPackage",async importOriginal=>{
  const original=await importOriginal<typeof import("@/lib/curriculum/v4/schooldayPackage")>();
  spies.schoolday.mockImplementation(original.loadSchooldayPackage);
  return {...original,loadSchooldayPackage:spies.schoolday};
});
import {authorizeStudentLearningPreviewOutcome,loadStudentLearningPreview,loadStudentLearningPreviewOutcome,CONDITIONALLY_ACCEPTED,previewPolicySchema,pilotApprovalBinding} from "@/lib/curriculum/v4/learningPreview";

const user={id:"synthetic-student",role:"STUDENT",schoolId:"synthetic-school"};
const now=Date.parse("2026-10-26T08:30:00Z");
const selection="factory@4.0.0-draft.6@g7-math-area-perimeter",packageHash=CONDITIONALLY_ACCEPTED["g7-math-area-perimeter"];
const binding={classId:"synthetic-g7-a",timetableId:"synthetic-period-1",subject:"MATH"};
const lesson={selection,packageHash,revokedAt:null as string|null,approvalRecordId:"synthetic-approval",classIds:[binding.classId],timetable:[{...binding,timetableId:"synthetic-period-b"}],
  reviews:{content:"TEST ONLY",rights:"TEST ONLY",access:"TEST ONLY",accessibility:"TEST ONLY",safety:"TEST ONLY",runtime:"TEST ONLY",releaseAuthorization:"TEST ONLY"}};
const rotation={id:"r1",classIds:[binding.classId],anchorDate:"2026-10-26",pattern:["A","B","A","B","A","B","A","B","A","B"],nonInstructionalDates:[]};
/** An A day (2026-10-26) during the A block; the lesson is bound only to the B block: the off-day case. */
function offDay(){
  const raw:Record<string,unknown>&{lessons:typeof lesson[]}={version:"learning-preview/1.0.0",status:"PILOT_ONLY",enabled:true,revokedAt:null,startsAt:"2026-10-26T00:00:00Z",endsAt:"2026-11-09T00:00:00Z",
    schoolId:user.schoolId,studentUserIds:[user.id],classIds:[binding.classId],canonicalRecordWrites:false,offlineDelivery:false,lessons:[structuredClone(lesson)],rotations:[structuredClone(rotation)]};
  const current={...user,school:{status:"ACTIVE"},student:{deletedAt:null,enrollments:[{Class:{id:binding.classId,schoolId:user.schoolId}}],academicEnrollments:[] as unknown[]}};
  const slots=[{id:binding.timetableId,schoolId:user.schoolId,classId:binding.classId,subject:"MATH",periodLabel:"A-B1",startTime:"08:20",endTime:"09:10",dayOfWeek:"MONDAY"},
    {id:"synthetic-period-b",schoolId:user.schoolId,classId:binding.classId,subject:"MATH",periodLabel:"B-B1",startTime:"08:20",endTime:"09:10",dayOfWeek:"MONDAY"}];
  const approval=()=>{const bindingSha256=pilotApprovalBinding(previewPolicySchema.parse(raw),selection,packageHash);
    return {id:lesson.approvalRecordId,policyKey:"V4_PILOT_RELEASE_APPROVAL",scope:"SCHOOL",schoolId:user.schoolId,isActive:true,
      createdById:"operator",createdBy:{role:"ADMIN",isPlatformAdmin:true},config:{status:"AUTHORIZED_PILOT_RELEASE",bindingSha256,auditLogId:"audit"}};};
  const source:Record<string,unknown>={user:{findUnique:vi.fn(async()=>current)},policyConfig:{findMany:vi.fn(async()=>[{config:raw}]),findUnique:vi.fn(async()=>approval())},
    auditLog:{findUnique:vi.fn(async()=>({userId:"operator",action:"V4_PILOT_RELEASE_AUTHORIZED",resourceId:lesson.approvalRecordId,resourceType:"PolicyConfig",schoolId:user.schoolId,details:{bindingSha256:approval().config.bindingSha256}}))},
    timetable:{findMany:vi.fn(async()=>slots)}};
  return {raw,current,slots,source,db:source as unknown as Parameters<typeof authorizeStudentLearningPreviewOutcome>[0]};
}
beforeEach(()=>{spies.draft6.mockClear();spies.schoolday.mockClear();});

describe("the reason is disclosed only after every other check (P2-1)",()=>{
  it("baseline: the off-day direct link during lessons gets the reason",async()=>{
    expect(await authorizeStudentLearningPreviewOutcome(offDay().db,user,selection,now)).toEqual({refused:"NOT_SCHEDULED_NOW"});
  });
  it.each<[string,(f:ReturnType<typeof offDay>)=>void,typeof user?]>([
    ["a user from another school",()=>{},{...user,schoolId:"other-school"}],
    ["the lesson is revoked",f=>{f.raw.lessons[0].revokedAt="2026-10-26T00:00:00Z";}],
    ["the selection is not in the policy",f=>{f.raw.lessons=[];}],
    ["the policy window has ended",f=>{f.raw.endsAt="2026-10-26T08:00:00Z";}],
    ["the academic year is inactive",f=>{f.current.student.academicEnrollments=[{schoolId:user.schoolId,status:"ACTIVE",academicYear:{isActive:false,startDate:new Date("2026-09-01"),endDate:new Date("2027-07-01")}}];}],
    ["the rotation cohort is ambiguous",f=>{f.raw.rotations=[structuredClone(rotation),{...structuredClone(rotation),id:"r2"}];}],
    ["a timetable slot belongs to another school",f=>{f.slots.push({...f.slots[0],id:"foreign",schoolId:"other-school"});}],
    ["the timetable delegate is missing",f=>{delete f.source.timetable;}],
  ])("plain null, no reason: %s",async(_l,mutate,actor)=>{
    const f=offDay();mutate(f);
    expect(await authorizeStudentLearningPreviewOutcome(f.db,actor??user,selection,now)).toBeNull();
    expect(await loadStudentLearningPreviewOutcome(f.db,actor??user,selection,now)).toBeNull();
  });
});

describe("the refused path delivers nothing (P2-2)",()=>{
  it("no package bytes are read, and the legacy wrapper returns null",async()=>{
    const f=offDay();
    expect(await loadStudentLearningPreviewOutcome(f.db,user,selection,now)).toEqual({refused:"NOT_SCHEDULED_NOW"});
    expect(await loadStudentLearningPreview(f.db,user,selection,now)).toBeNull();
    expect(spies.draft6).not.toHaveBeenCalled();
    expect(spies.schoolday).not.toHaveBeenCalled();
  });
  it("the same link outside lesson time loads the sealed package (control)",async()=>{
    const f=offDay();
    expect(await loadStudentLearningPreviewOutcome(f.db,user,selection,Date.parse("2026-10-26T20:00:00Z"))).toMatchObject({status:"PILOT_ONLY"});
    expect(spies.draft6).toHaveBeenCalledTimes(1);
  });
});

describe("a scheduled binding never yields the reason (P2-3)",()=>{
  it("the day page's scheduled link to another day's block is a plain null, in and out of lesson time",async()=>{
    const scheduled={...binding,timetableId:"synthetic-period-b"};
    for(const at of [now,Date.parse("2026-10-26T20:00:00Z")]){
      expect(await authorizeStudentLearningPreviewOutcome(offDay().db,user,selection,at,scheduled)).toBeNull();
    }
  });
});
