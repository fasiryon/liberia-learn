/**
 * A/B rotation browser fixture (CoS 2026-11-09; D1 §9 / D-7 on T2 777dca39). Disposable CI only; never a real pilot.
 * The browser cannot move the server's clock, and the client clock is never used. So the fixture is planned around the
 * server's own current date and time (Liberia = UTC):
 *  - rotating class A is anchored (a Monday) so that today resolves to Day A; one of its four A blocks covers "now",
 *    so D-7 is exercised during lesson hours;
 *  - rotating class B is anchored on the other Monday so that today resolves to Day B; its B blocks are away from
 *    "now", so the existing after-hours practice access is exercised;
 *  - class T is an untagged traditional class (P1..P8).
 * Pattern: the founder's two-week rotation W1 ABABA / W2 BABAB, a 10-day instructional pattern.
 */
import {z} from 'zod';
import {requireSyntheticSchoolDayDatabase} from './school-day-contract';

export const AB_MARKER='SYNTHETIC A/B E2E ONLY';
export const AB_IDS={
  school:'ab-e2e-school',authority:'ab-e2e-synthetic-authority',teacher:'ab-e2e-teacher',policy:'ab-e2e-policy',
  classA:'ab-e2e-class-a',classB:'ab-e2e-class-b',classT:'ab-e2e-class-t',
  rotationA:'ab-e2e-rotation-a',rotationB:'ab-e2e-rotation-b',
  students:{a:{user:'ab-e2e-student-user-a',student:'ab-e2e-student-a'},b:{user:'ab-e2e-student-user-b',student:'ab-e2e-student-b'},t:{user:'ab-e2e-student-user-t',student:'ab-e2e-student-t'}},
} as const;
export const AB_EMAILS={a:'ab-student-a@example.invalid',b:'ab-student-b@example.invalid',t:'ab-student-t@example.invalid'} as const;
export type AbLearner=keyof typeof AB_EMAILS;

const credentialSchema=z.object({a:z.string().min(24),b:z.string().min(24),t:z.string().min(24)}).strict();
export function abCredentials(env:NodeJS.ProcessEnv=process.env){
  try{return credentialSchema.parse(JSON.parse(env.AB_SYNTHETIC_PASSWORDS||''));}
  catch{throw Error('ab_day_generated_credentials_required');}
}
export const abPasswordFor=(learner:AbLearner,env:NodeJS.ProcessEnv=process.env)=>abCredentials(env)[learner];
export const abDatabase=(env:NodeJS.ProcessEnv=process.env)=>requireSyntheticSchoolDayDatabase(env);

export const AB_PATTERN=['A','B','A','B','A','B','A','B','A','B'] as const; // W1 ABABA, W2 BABAB
const DAY=86400000;
const iso=(ms:number)=>new Date(ms).toISOString().slice(0,10);
const hhmm=(m:number)=>`${String(Math.floor(m/60)).padStart(2,'0')}:${String(m%60).padStart(2,'0')}`;
export type PlannedSlot={label:string;start:string;end:string};
export type AbPlan={date:string;weekday:'MONDAY'|'TUESDAY'|'WEDNESDAY'|'THURSDAY'|'FRIDAY';
  anchors:{classA:string;classB:string};slots:{classA:PlannedSlot[];classB:PlannedSlot[]};
  /** Class A's Day A block containing "now" (D-7 during-hours window), in minutes since 00:00 UTC. */
  coveringMinutes:{start:number;end:number};
  /** Window around "now" kept free of class B's Day B blocks (after-hours practice), in minutes. */
  quietMinutes:{start:number;end:number}};

const COVER_BEFORE=10,COVER_AFTER=120,QUIET_BEFORE=15,QUIET_AFTER=180,LEN=35,GAP=5;
/** Four non-overlapping 35-minute blocks avoiding [avoidStart, avoidEnd), as close to it as fits, inside the day. */
function blocksAround(avoidStart:number,avoidEnd:number,count:number):Array<[number,number]>{
  const out:Array<[number,number]>=[];
  for(let s=avoidEnd+GAP;out.length<count&&s+LEN<=1439;s+=LEN+GAP)out.push([s,s+LEN]);
  for(let e=avoidStart-GAP;out.length<count&&e-LEN>=0;e-=LEN+GAP)out.push([e-LEN,e]);
  if(out.length<count)throw Error('ab_day_server_time_outside_window');
  return out;
}
const label=(tag:'A'|'B',blocks:Array<[number,number]>)=>[...blocks].sort((x,y)=>x[0]-y[0]).map(([s,e],i)=>({label:`${tag}-B${i+1}`,start:hhmm(s),end:hhmm(e)}));

/** Independent of T2's resolver: plain weekday arithmetic over the alternating instructional pattern. */
export function planAbDay(nowMs:number):AbPlan{
  const now=new Date(nowMs),dow=now.getUTCDay();
  if(dow===0||dow===6)throw Error('ab_day_requires_weekday_server_date');
  const minute=now.getUTCHours()*60+now.getUTCMinutes();
  if(minute-COVER_BEFORE<0||minute+QUIET_AFTER>1439)throw Error('ab_day_server_time_outside_window');
  const dayStart=Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()),offset=dow-1;
  const thisMonday=dayStart-offset*DAY,lastMonday=thisMonday-7*DAY;
  // Index from this Monday = offset; from last Monday = 5 + offset. Even index = A.
  const aAnchor=offset%2===0?thisMonday:lastMonday,bAnchor=aAnchor===thisMonday?lastMonday:thisMonday;
  const cover:[number,number]=[minute-COVER_BEFORE,minute+COVER_AFTER];
  const classA=[...label('A',[cover,...blocksAround(cover[0],cover[1],3)]),...label('B',blocksAround(minute-QUIET_BEFORE,minute+QUIET_AFTER,4))];
  const classB=[...label('A',[cover,...blocksAround(cover[0],cover[1],3)]),...label('B',blocksAround(minute-QUIET_BEFORE,minute+QUIET_AFTER,4))];
  return {date:iso(dayStart),weekday:(['MONDAY','TUESDAY','WEDNESDAY','THURSDAY','FRIDAY'] as const)[offset],
    anchors:{classA:iso(aAnchor),classB:iso(bAnchor)},slots:{classA,classB},
    coveringMinutes:{start:cover[0],end:cover[1]},quietMinutes:{start:minute-QUIET_BEFORE,end:minute+QUIET_AFTER}};
}
