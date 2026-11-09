import {describe,expect,it} from "vitest";
import {rotationSchema,resolveRotationDay,selectRotationSlots,rotationDeliveryDecision,rotationDeliveryAllowed} from "@/lib/curriculum/v4/rotation";
const rotation={id:"block-g9",classIds:["class-9"],anchorDate:"2026-11-02",pattern:["A","B","A","B","A","B","A","B","A","B"],nonInstructionalDates:[]};
const slots=[{id:"a",classId:"class-9",periodLabel:"A-B1",startTime:"08:00",endTime:"09:30"},
  {id:"b",classId:"class-9",periodLabel:"B-B1",startTime:"08:00",endTime:"09:30"}];
describe("server Liberia instructional-day rotation",()=>{
  it.each([["2026-11-02","A"],["2026-11-09","B"],["2026-11-16","A"],["2026-11-07","NONE"],["2026-11-01","NONE"]])("resolves %s as %s",(date,expected)=>{
    expect(resolveRotationDay(rotationSchema.parse(rotation),date)).toBe(expected);
  });
  it("skips explicit holidays without advancing and handles leap/year boundaries",()=>{
    expect(resolveRotationDay(rotationSchema.parse({...rotation,nonInstructionalDates:["2026-11-03"]}),"2026-11-03")).toBe("NONE");
    expect(resolveRotationDay(rotationSchema.parse({...rotation,nonInstructionalDates:["2026-11-03"]}),"2026-11-04")).toBe("B");
    const leap=rotationSchema.parse({...rotation,anchorDate:"2028-02-28"});
    expect(resolveRotationDay(leap,"2028-02-29")).toBe("B");expect(resolveRotationDay(leap,"2028-03-01")).toBe("A");
    expect(resolveRotationDay(rotationSchema.parse({...rotation,anchorDate:"2026-12-28"}),"2027-01-04")).toBe("B");
  });
  it("rejects non-Monday anchors, invalid dates, duplicate classes/holidays and invalid patterns",()=>{
    for(const change of [{anchorDate:"2026-11-03"},{anchorDate:"2026-02-30"},{pattern:["A"]},{pattern:Array(11).fill("B")},
      {pattern:[...rotation.pattern.slice(1),"C"]},{classIds:["x","x"]},{nonInstructionalDates:["2026-11-03","2026-11-03"]}])
      expect(rotationSchema.safeParse({...rotation,...change}).success).toBe(false);
  });
  it("filters exact tags before selection and leaves non-rotating legacy rows intact",()=>{
    const config=rotationSchema.parse(rotation);
    expect(selectRotationSlots([config],["class-9"],slots,"2026-11-02")).toMatchObject({dayType:"A",rotationId:config.id,slots:[slots[0]]});
    expect(selectRotationSlots([config],["class-9"],slots,"2026-11-09")?.slots).toEqual([slots[1]]);
    expect(selectRotationSlots([config],["class-9"],slots,"2026-11-07")?.slots).toEqual([]);
    const legacy=[{...slots[0],periodLabel:"P1"}];
    expect(selectRotationSlots([],['class-9'],legacy,"2026-11-02")).toMatchObject({dayType:"NONE",rotationId:null,slots:legacy});
  });
  it("fails closed for unconfigured tags, mixed/invalid labels, ambiguous cohorts and overlapping blocks",()=>{
    const config=rotationSchema.parse(rotation);
    for(const input of [slots,[{...slots[0],periodLabel:"A-B5"}], [{...slots[0],periodLabel:"A|B-B1"}]])
      expect(selectRotationSlots([],['class-9'],input,"2026-11-02")).toBeNull();
    expect(selectRotationSlots([config],["class-9"],[...slots,{...slots[0],id:"plain",periodLabel:"P1"}],"2026-11-02")).toBeNull();
    expect(selectRotationSlots([config],["class-9"],[...slots,{...slots[0],id:"overlap",periodLabel:"A-B2"}],"2026-11-02")).toBeNull();
    expect(selectRotationSlots([config,{...config,id:"other"}],["class-9"],slots,"2026-11-02")).toBeNull();
  });
});

// D-7 reason code (T1 under the CoS interim plan, 2026-11-09): the server can say WHY a rotating lesson is refused,
// but only for the one schedule reason; every invalid or ambiguous configuration stays a plain refusal.
describe("D-7 delivery decision",()=>{
  const r=rotationSchema.parse(rotation),at=(iso:string)=>Date.parse(iso);
  const base={rotations:[r],classIds:["class-9"],slots};
  it("NOT_SCHEDULED_NOW: another day's block during today's lesson time, or a scheduled link to it",()=>{
    expect(rotationDeliveryDecision({...base,bindingIds:["b"],now:at("2026-11-02T08:30:00Z")})).toBe("NOT_SCHEDULED_NOW");
    expect(rotationDeliveryDecision({...base,bindingIds:["b"],now:at("2026-11-02T18:00:00Z"),scheduled:true})).toBe("NOT_SCHEDULED_NOW");
  });
  it("ALLOWED: today's block, and existing out-of-lesson practice/revision access",()=>{
    expect(rotationDeliveryDecision({...base,bindingIds:["a"],now:at("2026-11-02T08:30:00Z")})).toBe("ALLOWED");
    expect(rotationDeliveryDecision({...base,bindingIds:["b"],now:at("2026-11-02T18:00:00Z")})).toBe("ALLOWED");
    expect(rotationDeliveryDecision({rotations:[],classIds:["class-7"],slots:[{id:"p1",classId:"class-7",periodLabel:"P1",startTime:"08:00",endTime:"09:00"}],bindingIds:[],now:at("2026-11-02T08:30:00Z")})).toBe("ALLOWED");
  });
  it.each<[string,Record<string,unknown>]>([
    ["tagged rows with no server-owned rotation",{rotations:[]}],
    ["an ambiguous cohort (two rotations)",{rotations:[r,{...r,id:"other"}]}],
    ["an invalid tag",{slots:[...slots,{id:"c",classId:"class-9",periodLabel:"C-B1",startTime:"10:00",endTime:"11:00"}]}],
  ])("REFUSED (no reason disclosed): %s",(_l,over)=>{
    expect(rotationDeliveryDecision({...base,bindingIds:["b"],now:at("2026-11-02T08:30:00Z"),...over} as Parameters<typeof rotationDeliveryDecision>[0])).toBe("REFUSED");
  });
  it("rotationDeliveryAllowed is unchanged: true only for ALLOWED",()=>{
    for(const [ids,iso] of [[["a"],"2026-11-02T08:30:00Z"],[["b"],"2026-11-02T08:30:00Z"],[["b"],"2026-11-02T18:00:00Z"]] as const)
      expect(rotationDeliveryAllowed({...base,bindingIds:[...ids],now:at(iso)})).toBe(rotationDeliveryDecision({...base,bindingIds:[...ids],now:at(iso)})==="ALLOWED");
  });
});
