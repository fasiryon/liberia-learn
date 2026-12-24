import {beforeEach,describe,expect,it,vi} from "vitest";
import {resolvePilotDay} from "@/lib/curriculum/v4/pilotDay";
import {loadStudentLearningPreview,authorizeStudentLearningPreview,authorizeStudentLearningPreviewOutcome,loadStudentLearningPreviewOutcome,CONDITIONALLY_ACCEPTED,previewPolicySchema,pilotApprovalBinding} from "@/lib/curriculum/v4/learningPreview";
vi.mock("@/lib/curriculum/v4/learningPreview",async importOriginal=>({...await importOriginal<typeof import("@/lib/curriculum/v4/learningPreview")>(),loadStudentLearningPreview:vi.fn()}));
const load=vi.mocked(loadStudentLearningPreview);
const user={id:"synthetic-student",role:"STUDENT",schoolId:"synthetic-school"};
const now=Date.parse("2026-10-26T08:30:00Z"),date=new Date("2026-10-26T00:00:00Z"),env={V4_LEARNING_PREVIEW_ENABLED:"1"};
const selection="factory@4.0.0-draft.6@g7-math-area-perimeter",packageHash=CONDITIONALLY_ACCEPTED["g7-math-area-perimeter"];
const binding={classId:"synthetic-g7-a",timetableId:"synthetic-period-1",subject:"MATH"};
const lesson={selection,packageHash,revokedAt:null,approvalRecordId:"synthetic-approval",classIds:[binding.classId],timetable:[binding],reviews:{content:"TEST ONLY",rights:"TEST ONLY",access:"TEST ONLY",accessibility:"TEST ONLY",safety:"TEST ONLY",runtime:"TEST ONLY",releaseAuthorization:"TEST ONLY"}};
function policy(){return {version:"learning-preview/1.0.0",status:"PILOT_ONLY",enabled:true,revokedAt:null,startsAt:"2026-10-26T00:00:00Z",endsAt:"2026-11-09T00:00:00Z",schoolId:user.schoolId,studentUserIds:[user.id],classIds:[binding.classId],canonicalRecordWrites:false,offlineDelivery:false,lessons:[structuredClone(lesson)]};}
function fixture(){
  const current={...user,school:{status:"ACTIVE"},student:{deletedAt:null,enrollments:[{Class:{id:binding.classId,schoolId:user.schoolId}}],academicEnrollments:[]}};
  const raw=policy();
  const slots=[{id:binding.timetableId,schoolId:user.schoolId,classId:binding.classId,subject:"MATH",periodLabel:"P1",startTime:"08:20",endTime:"09:10"}];
  const source={user:{findUnique:vi.fn().mockResolvedValue(current)},policyConfig:{findMany:vi.fn().mockResolvedValue([{config:raw}]),findUnique:vi.fn()},auditLog:{findUnique:vi.fn()},timetable:{findMany:vi.fn().mockResolvedValue(slots)}};
  return {current,raw,slots,source,db:source as unknown as Parameters<typeof resolvePilotDay>[0]};
}
beforeEach(()=>{load.mockReset();});
const rotation={id:"r1",classIds:[binding.classId],anchorDate:"2026-10-26",pattern:["A","B","A","B","A","B","A","B","A","B"],nonInstructionalDates:[]};
function rotatingFixture(){
  const f=fixture();Object.assign(f.raw,{rotations:[structuredClone(rotation)]});
  f.slots[0].periodLabel="A-B1";
  f.slots.push({...f.slots[0],id:"synthetic-period-b",periodLabel:"B-B1"});
  for(const slot of f.slots)Object.assign(slot,{dayOfWeek:"MONDAY"});
  f.raw.lessons[0].timetable.push({...binding,timetableId:"synthetic-period-b"});
  return f;
}
describe("rotation integration and canonical D-7 delivery",()=>{
  it("emits A then B on week-two Monday, keeps exact slot IDs and hides weekends",async()=>{
    const f=rotatingFixture();load.mockResolvedValue({identity:{selection,packageHash}} as Awaited<ReturnType<typeof loadStudentLearningPreview>>);
    const a=await resolvePilotDay(f.db,user,date,now,env);
    const b=await resolvePilotDay(f.db,user,new Date("2026-11-02T00:00:00Z"),Date.parse("2026-11-02T08:30:00Z"),env);
    expect(a).toMatchObject({dayType:"A",rotationId:"r1",periods:[{timetableId:binding.timetableId}]});
    expect(b).toMatchObject({dayType:"B",rotationId:"r1",periods:[{timetableId:"synthetic-period-b"}]});
    expect((await resolvePilotDay(f.db,user,new Date("2026-10-31T00:00:00Z"),now,env))?.periods).toEqual([]);
  });
  it("binds rotation changes to approval and rejects outside-policy or duplicate class scopes",()=>{
    const f=rotatingFixture(),first=previewPolicySchema.parse(f.raw);
    const changed=structuredClone(first);changed.rotations![0].pattern.reverse();
    expect(pilotApprovalBinding(first,selection,packageHash)).not.toBe(pilotApprovalBinding(changed,selection,packageHash));
    for(const rotations of [[{...rotation,classIds:["outside"]}],[rotation,{...rotation,id:"duplicate-scope"}]])
      expect(previewPolicySchema.safeParse({...f.raw,rotations}).success).toBe(false);
  });
  it("refuses a B-day direct link on A during lessons, preserving after-hours practice and valid B delivery",async()=>{
    const f=rotatingFixture();f.raw.lessons[0].timetable=[{...binding,timetableId:"synthetic-period-b"}];
    const approval=()=>{const bindingSha256=pilotApprovalBinding(previewPolicySchema.parse(f.raw),selection,packageHash);
      return {id:lesson.approvalRecordId,policyKey:"V4_PILOT_RELEASE_APPROVAL",scope:"SCHOOL",schoolId:user.schoolId,isActive:true,
        createdById:"operator",createdBy:{role:"ADMIN",isPlatformAdmin:true},config:{status:"AUTHORIZED_PILOT_RELEASE",bindingSha256,auditLogId:"audit"}};};
    f.source.policyConfig.findUnique.mockImplementation(async()=>approval());
    f.source.auditLog.findUnique.mockImplementation(async()=>({userId:"operator",action:"V4_PILOT_RELEASE_AUTHORIZED",resourceId:lesson.approvalRecordId,
      resourceType:"PolicyConfig",schoolId:user.schoolId,details:{bindingSha256:approval().config.bindingSha256}}));
    expect(await authorizeStudentLearningPreview(f.db,user,selection,now)).toBeNull();
    expect(await authorizeStudentLearningPreview(f.db,user,selection,Date.parse("2026-10-26T20:00:00Z"))).not.toBeNull();
    expect(await authorizeStudentLearningPreview(f.db,user,selection,Date.parse("2026-11-02T08:30:00Z"))).not.toBeNull();
    // A trusted policy without rotation must not make tagged lessons universally deliverable.
    Reflect.deleteProperty(f.raw,"rotations");
    expect(await authorizeStudentLearningPreview(f.db,user,selection,now)).toBeNull();
  });
});
describe("read-only pilot day resolution",()=>{
  it("makes no database calls for an off flag, unauthorized role or invalid date",async()=>{
    const f=fixture();
    expect(await resolvePilotDay(f.db,user,date,now,{})).toBeNull();
    for(const role of ["TEACHER","ADMIN","GUARDIAN"])expect(await resolvePilotDay(f.db,{...user,role},date,now,env)).toBeNull();
    expect(await resolvePilotDay(f.db,user,new Date("invalid"),now,env)).toBeNull();
    expect(f.source.user.findUnique).not.toHaveBeenCalled();
  });
  it("requires a current active student and scoped cohort before reading the timetable",async()=>{
    for(const change of ["role","school","deleted","cohort"]){
      const f=fixture();
      if(change==="role")f.current.role="TEACHER";
      if(change==="school")f.current.schoolId="other-school";
      if(change==="deleted")Object.assign(f.current.student,{deletedAt:new Date()});
      if(change==="cohort")f.current.student.enrollments[0].Class.id="outside";
      expect(await resolvePilotDay(f.db,user,date,now,env)).toBeNull();
      expect(f.source.timetable.findMany).not.toHaveBeenCalled();
    }
  });
  it("denies disabled, revoked, expired, unpinned or duplicate active policy records",async()=>{
    for(const change of ["disabled","revoked","expired","hash","duplicate"]){
      const f=fixture();
      if(change==="disabled")f.raw.enabled=false;
      if(change==="revoked")Object.assign(f.raw,{revokedAt:new Date(now).toISOString()});
      if(change==="expired")f.raw.endsAt=new Date(now).toISOString();
      if(change==="hash")f.raw.lessons[0].packageHash="0".repeat(64);
      if(change==="duplicate")f.source.policyConfig.findMany.mockResolvedValue([{config:f.raw},{config:f.raw}]);
      expect(await resolvePilotDay(f.db,user,date,now,env)).toBeNull();
      expect(f.source.timetable.findMany).not.toHaveBeenCalled();
    }
    const f=fixture();
    expect(await resolvePilotDay(f.db,user,new Date("2026-11-09T00:00:00Z"),now,env)).toBeNull();
  });
  it("loads an exact explicitly bound slot through the canonical loader",async()=>{
    const f=fixture();
    load.mockResolvedValue({identity:{selection,packageHash}} as Awaited<ReturnType<typeof loadStudentLearningPreview>>);
    const result=await resolvePilotDay(f.db,user,date,now,env);
    expect(result?.periods[0]).toMatchObject({status:"ADMITTED",selection,packageHash,href:`/learn/preview/${encodeURIComponent(selection)}`});
    expect(load).toHaveBeenCalledWith(f.db,user,selection,now,binding);
    expect(f.source.timetable.findMany).toHaveBeenCalledWith(expect.objectContaining({where:{schoolId:user.schoolId,classId:{in:[binding.classId]},class:{schoolId:user.schoolId},dayOfWeek:"MONDAY"}}));
    expect(result?.canonicalRecordWrites).toBe(false);
  });
  it("never guesses by subject, accepts a foreign slot or truncates an oversized result",async()=>{
    const f=fixture();f.slots[0].id="unbound-math-period";
    expect((await resolvePilotDay(f.db,user,date,now,env))?.periods[0]).toMatchObject({status:"GAP",reason:"UNBOUND"});
    expect(load).not.toHaveBeenCalled();
    f.slots[0].schoolId="foreign";
    expect(await resolvePilotDay(f.db,user,date,now,env)).toBeNull();
    f.source.timetable.findMany.mockResolvedValue(Array(257).fill({...f.slots[0],schoolId:user.schoolId}));
    expect(await resolvePilotDay(f.db,user,date,now,env)).toBeNull();
  });
  it("leaves denied or changed hashes as gaps and propagates package tampering errors",async()=>{
    const f=fixture();load.mockResolvedValue(null);
    expect((await resolvePilotDay(f.db,user,date,now,env))?.periods[0]).toMatchObject({status:"GAP",reason:"NOT_ADMITTED"});
    load.mockResolvedValue({identity:{selection,packageHash:"0".repeat(64)}} as Awaited<ReturnType<typeof loadStudentLearningPreview>>);
    expect((await resolvePilotDay(f.db,user,date,now,env))?.periods[0].status).toBe("GAP");
    load.mockRejectedValue(new Error("sealed_file_digest_mismatch"));
    await expect(resolvePilotDay(f.db,user,date,now,env)).rejects.toThrow("sealed_file_digest_mismatch");
  });
  it("refuses ambiguous bindings instead of selecting a preferred lesson",async()=>{
    const f=fixture();f.raw.lessons.push({...structuredClone(lesson),selection:"factory@4.0.0-draft.6@g7-math-fractions",packageHash:CONDITIONALLY_ACCEPTED["g7-math-fractions"]});
    expect((await resolvePilotDay(f.db,user,date,now,env))?.periods[0]).toMatchObject({status:"GAP",reason:"AMBIGUOUS_BINDING"});
    expect(load).not.toHaveBeenCalled();
  });
  it("rechecks the exact slot and class inside real admission before approval lookup",async()=>{
    const f=fixture();
    expect(await authorizeStudentLearningPreview(f.db,user,selection,now,{...binding,timetableId:"changed-period"})).toBeNull();
    const secondClass="synthetic-g7-b";
    f.raw.classIds.push(secondClass);f.raw.lessons[0].classIds.push(secondClass);
    f.raw.lessons[0].timetable.push({...binding,classId:secondClass,timetableId:"second-class-slot"});
    expect(await authorizeStudentLearningPreview(f.db,user,selection,now,{...binding,classId:secondClass,timetableId:"second-class-slot"})).toBeNull();
    expect(f.source.policyConfig.findUnique).not.toHaveBeenCalled();
  });
});

// D-7 reason code (T1 under the CoS interim plan, 2026-11-09). The server says NOT_SCHEDULED_NOW only when EVERY other
// admission check has passed; any earlier failure stays a plain refusal (null), so the reason never discloses more.
describe("D-7 NOT_SCHEDULED_NOW is returned only after every other check passes",()=>{
  function offDayFixture(){
    const f=rotatingFixture();f.raw.lessons[0].timetable=[{...binding,timetableId:"synthetic-period-b"}];
    const approval=()=>{const bindingSha256=pilotApprovalBinding(previewPolicySchema.parse(f.raw),selection,packageHash);
      return {id:lesson.approvalRecordId,policyKey:"V4_PILOT_RELEASE_APPROVAL",scope:"SCHOOL",schoolId:user.schoolId,isActive:true,
        createdById:"operator",createdBy:{role:"ADMIN",isPlatformAdmin:true},config:{status:"AUTHORIZED_PILOT_RELEASE",bindingSha256,auditLogId:"audit"}};};
    f.source.policyConfig.findUnique.mockImplementation(async()=>approval());
    f.source.auditLog.findUnique.mockImplementation(async()=>({userId:"operator",action:"V4_PILOT_RELEASE_AUTHORIZED",resourceId:lesson.approvalRecordId,
      resourceType:"PolicyConfig",schoolId:user.schoolId,details:{bindingSha256:approval().config.bindingSha256}}));
    return f;
  }
  it("a B-day direct link on an A day during lessons gets the reason; the boolean API is unchanged",async()=>{
    const f=offDayFixture();
    expect(await authorizeStudentLearningPreviewOutcome(f.db,user,selection,now)).toEqual({refused:"NOT_SCHEDULED_NOW"});
    expect(await authorizeStudentLearningPreview(f.db,user,selection,now)).toBeNull();
    expect(await loadStudentLearningPreviewOutcome(f.db,user,selection,now)).toEqual({refused:"NOT_SCHEDULED_NOW"});
  });
  it("outside lesson time the same link is admitted (practice/revision access unchanged)",async()=>{
    const f=offDayFixture();
    expect(await authorizeStudentLearningPreviewOutcome(f.db,user,selection,Date.parse("2026-10-26T20:00:00Z"))).toMatchObject({status:"PILOT_ONLY"});
  });
  it.each<[string,(f:ReturnType<typeof rotatingFixture>)=>void]>([
    ["the student is not in the pilot cohort",f=>{f.raw.studentUserIds=[];}],
    ["the student is not enrolled in the lesson's class",f=>{f.current.student.enrollments=[];}],
    ["the policy is revoked",f=>{f.raw.revokedAt="2026-10-26T00:00:00Z";}],
    ["there is no operator approval",f=>{f.source.policyConfig.findUnique.mockResolvedValue(null);}],
    ["the approval's audit record is missing",f=>{f.source.auditLog.findUnique.mockResolvedValue(null);}],
    ["the school is not active",f=>{(f.current.school as {status:string}).status="SUSPENDED";}],
    ["tagged rows exist but no server-owned rotation",f=>{Reflect.deleteProperty(f.raw,"rotations");}],
  ])("plain refusal, no reason, when %s",async(_l,mutate)=>{
    const f=offDayFixture();mutate(f);
    expect(await authorizeStudentLearningPreviewOutcome(f.db,user,selection,now)).toBeNull();
    expect(await loadStudentLearningPreviewOutcome(f.db,user,selection,now)).toBeNull();
  });
});
