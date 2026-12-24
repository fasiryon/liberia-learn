/**
 * The A/B browser fixture's plan (scripts/e2e/ab-day-contract.ts) checked against T2's ACTUAL resolver and D-7 gate
 * (lib/curriculum/v4/rotation.ts @ 777dca39) at many server times: the plan's independent weekday arithmetic must agree
 * with the server, or the browser suite would assert the wrong day. No database, no browser, no clock mocking of the app.
 */
import {describe,expect,it} from 'vitest';
import {AB_IDS,AB_PATTERN,planAbDay,type PlannedSlot} from '@/scripts/e2e/ab-day-contract';
import {resolveRotationDay,rotationDeliveryAllowed,rotationSchema,selectRotationSlots} from '@/lib/curriculum/v4/rotation';

const rotations=(plan:ReturnType<typeof planAbDay>)=>[
  rotationSchema.parse({id:AB_IDS.rotationA,classIds:[AB_IDS.classA],anchorDate:plan.anchors.classA,pattern:[...AB_PATTERN],nonInstructionalDates:[]}),
  rotationSchema.parse({id:AB_IDS.rotationB,classIds:[AB_IDS.classB],anchorDate:plan.anchors.classB,pattern:[...AB_PATTERN],nonInstructionalDates:[]}),
];
const rows=(classId:string,slots:PlannedSlot[])=>slots.map(s=>({id:`${classId}:${s.label}`,classId,periodLabel:s.label,startTime:s.start,endTime:s.end}));
const traditional=Array.from({length:8},(_,i)=>({id:`${AB_IDS.classT}:P${i+1}`,classId:AB_IDS.classT,periodLabel:`P${i+1}`,startTime:`${String(8+Math.floor(i*40/60)).padStart(2,'0')}:${String(i*40%60).padStart(2,'0')}`,endTime:null}));

// Every weekday of two consecutive weeks (both rotation weeks), at early, midday and late server times.
const times:number[]=[];
for(let d=9;d<=20;d++)for(const [h,m] of [[0,12],[8,5],[12,40],[18,30],[20,59]]){
  const t=Date.UTC(2026,10,d,h,m);if(![0,6].includes(new Date(t).getUTCDay()))times.push(t);
}

describe('A/B fixture plan agrees with the server resolver and the D-7 gate', () => {
  it.each(times.map(t=>[new Date(t).toISOString(),t]))('%s', (_label, now) => {
    const plan=planAbDay(now as number),rs=rotations(plan),date=plan.date;
    expect(date).toBe(new Date(now as number).toISOString().slice(0,10));
    for(const anchor of Object.values(plan.anchors))expect(new Date(anchor+'T00:00:00Z').getUTCDay()).toBe(1);
    expect(resolveRotationDay(rs[0],date)).toBe('A');
    expect(resolveRotationDay(rs[1],date)).toBe('B');

    const a=rows(AB_IDS.classA,plan.slots.classA),b=rows(AB_IDS.classB,plan.slots.classB);
    const dayA=selectRotationSlots(rs,[AB_IDS.classA],a,date)!,dayB=selectRotationSlots(rs,[AB_IDS.classB],b,date)!;
    expect(dayA).toMatchObject({dayType:'A',rotationId:AB_IDS.rotationA});
    expect(dayA.slots.map(s=>s.periodLabel)).toEqual(['A-B1','A-B2','A-B3','A-B4']);
    expect(dayB).toMatchObject({dayType:'B',rotationId:AB_IDS.rotationB});
    expect(dayB.slots.map(s=>s.periodLabel)).toEqual(['B-B1','B-B2','B-B3','B-B4']);
    expect(selectRotationSlots(rs,[AB_IDS.classT],traditional,date)).toMatchObject({dayType:'NONE',rotationId:null,slots:traditional});

    // D-7 for the browser's direct (unscheduled) link, at the seed time and up to 2 hours later.
    for(const later of [0,60*60000,119*60000]){
      const at=(now as number)+later,bound=(id:string)=>[id];
      const gate=(classId:string,slots:typeof a,id:string)=>rotationDeliveryAllowed({rotations:rs,classIds:[classId],slots,bindingIds:bound(id),now:at});
      // Class A is in lesson hours: only today's (A) bindings deliver; the other day's (B) package is refused.
      expect(gate(AB_IDS.classA,a,`${AB_IDS.classA}:B-B1`),'off-day package refused during lesson hours').toBe(false);
      expect(gate(AB_IDS.classA,a,`${AB_IDS.classA}:A-B1`)).toBe(true);
      // Class B is outside its Day B lesson hours: existing practice access to the other day's package is kept.
      expect(gate(AB_IDS.classB,b,`${AB_IDS.classB}:A-B1`),'after-hours practice access kept').toBe(true);
    }
  });

  it.each([['Saturday',Date.UTC(2026,10,14,12)],['Sunday',Date.UTC(2026,10,15,12)]])('refuses a %s server date (no A/B day exists)', (_d, t) => {
    expect(()=>planAbDay(t)).toThrow('ab_day_requires_weekday_server_date');
  });
  it.each([['00:05',Date.UTC(2026,10,9,0,5)],['21:30',Date.UTC(2026,10,9,21,30)]])('refuses %s UTC: the test window would cross midnight or start before it', (_l, t) => {
    expect(()=>planAbDay(t)).toThrow('ab_day_server_time_outside_window');
  });
});

describe('A/B fixture guards', () => {
  it('refuses any database other than the disposable CI /e2e one, before a client is built', async () => {
    const {abDatabase}=await import('@/scripts/e2e/ab-day-contract');
    expect(()=>abDatabase({} as unknown as NodeJS.ProcessEnv)).toThrow('school_day_requires_disposable_ci');
    expect(()=>abDatabase({CI:'true',E2E_SYNTHETIC:'1',DATABASE_URL:'postgresql://postgres:postgres@db.example.com:5432/e2e'} as unknown as NodeJS.ProcessEnv)).toThrow('school_day_database_not_disposable');
    expect(abDatabase({CI:'true',E2E_SYNTHETIC:'1',DATABASE_URL:'postgresql://postgres:postgres@127.0.0.1:5432/e2e'} as unknown as NodeJS.ProcessEnv)).toContain('/e2e');
  });
  it('generated credentials are required; nothing falls back to a fixed password', async () => {
    const {abCredentials}=await import('@/scripts/e2e/ab-day-contract');
    expect(()=>abCredentials({} as unknown as NodeJS.ProcessEnv)).toThrow('ab_day_generated_credentials_required');
    expect(()=>abCredentials({AB_SYNTHETIC_PASSWORDS:JSON.stringify({a:'short',b:'x'.repeat(24),t:'x'.repeat(24)})} as unknown as NodeJS.ProcessEnv)).toThrow('ab_day_generated_credentials_required');
  });
});
