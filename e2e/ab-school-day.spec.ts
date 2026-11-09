/**
 * A/B rotation school day in the browser (CoS 2026-11-09; D1 §9 / D-7, T2 777dca39 + T1 label 0330c71b).
 * Run by scripts/e2e/run-ab-day.ts on the disposable CI server (start-school-day.cjs). The date and time are the
 * SERVER's own (Liberia = UTC): the fixture is planned around the seed time, and no client/browser clock is set.
 *  - class A (today Day A, during lesson hours): "Day A" label, only its four A blocks, a direct link to an A package
 *    opens and a direct link to a B (other-day) package is refused server-side (D-7);
 *  - class B (today Day B, outside its lesson hours): "Day B" label, only its four B blocks, and a direct link to the
 *    other day's package still opens (existing after-hours practice/revision access is kept);
 *  - class T (untagged traditional): no A/B label and all eight periods, unchanged.
 * No official academic record changes; no external calls.
 */
import {test,expect,type Page} from '@playwright/test';
import bcrypt from 'bcryptjs';
import {GRADE4_SCHOOLDAY_ACCEPTED} from '../lib/curriculum/v4/schooldayPackage';
import {AB_EMAILS,AB_IDS as ids,abPasswordFor,type AbLearner} from '../scripts/e2e/ab-day-contract';
import {academicSnapshot,assertNoExternalCalls,syntheticDatabase} from './g4-school-day.support';

test.describe.configure({mode:'serial'});
const selections=Object.keys(GRADE4_SCHOOLDAY_ACCEPTED);
const slots=(page:Page)=>page.locator('nav[aria-label="Today\'s schedule"] [data-slot]');
const minutes=(t:string)=>Number(t.slice(0,2))*60+Number(t.slice(3,5));
/** Server-side clock of this CI host (the app server runs on it); never the browser's. */
const serverMinute=()=>{const d=new Date();return d.getUTCHours()*60+d.getUTCMinutes();};

async function signIn(page:Page,learner:AbLearner){
  const email=AB_EMAILS[learner];
  await page.goto('/login?role=student');
  await page.getByRole('button',{name:'Use Student ID instead',exact:true}).click();
  await page.getByRole('button',{name:'Use email instead',exact:true}).click();
  await page.getByPlaceholder('student@school.lr',{exact:true}).fill(email);
  const password=page.locator('form input[type=password]');
  try{
    await password.fill(abPasswordFor(learner));
    const response=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/auth/callback/credentials'&&r.request().method()==='POST');
    await page.locator('form button[type=submit]').click();
    expect((await response).ok(),'credentials provider must accept the synthetic A/B sign-in').toBe(true);
    await expect(page).not.toHaveURL(/\/login(?:\?|$)/);
  }finally{if(await password.count())await password.fill('').catch(()=>{});}
  expect(await(await page.request.get('/api/auth/session')).json()).toMatchObject({user:{email,role:'STUDENT'}});
}
async function expectBlocks(page:Page,expected:string[]){
  await expect(slots(page)).toHaveCount(expected.length);
  for(const [i,selection] of expected.entries()){
    await slots(page).nth(i).click();
    await expect(page.locator('[data-day-lesson]')).toHaveAttribute('data-day-lesson',selection);
  }
}
async function directLink(page:Page,selection:string){
  const response=await page.goto(`/learn/preview/${encodeURIComponent(selection)}`);
  const status=response?.status()??0,player=page.locator('[data-lesson-player-v2]'),refusal=page.locator('[data-preview-refusal]');
  // The player mounts after the response (run 42674691649: status 200 but count() read 0 before it mounted).
  // An admitted lesson must show its player within the wait. D-7 U5: an off-schedule link renders the server's
  // NOT_SCHEDULED_NOW explanation (200, no player); any other refusal is a 404 with neither.
  if(status===200)await player.or(refusal).first().waitFor({state:'attached',timeout:20_000}).catch(()=>{});
  return {status,player:await player.count(),refusal:(await refusal.count())?await refusal.first().getAttribute('data-preview-refusal'):null};
}
const classSlots=async(classId:string,prefix:string)=>{
  const db=syntheticDatabase();
  try{return await db.timetable.findMany({where:{classId,periodLabel:{startsWith:prefix}},select:{startTime:true,endTime:true}});}
  finally{await db.$disconnect();}
};

let before:unknown;
test('fixture: rotations, tagged blocks and generated credentials are seeded idempotently',async()=>{
  const db=syntheticDatabase();
  try{
    before=await academicSnapshot(db);
    expect(await db.timetable.count({where:{schoolId:ids.school,classId:ids.classA}})).toBe(8); // 4 A + 4 B
    expect(await db.timetable.count({where:{schoolId:ids.school,classId:ids.classB}})).toBe(8);
    expect(await db.timetable.count({where:{schoolId:ids.school,classId:ids.classT}})).toBe(8); // P1..P8
    expect(await db.timetable.count({where:{schoolId:ids.school,classId:ids.classT,periodLabel:{startsWith:'A-'}}})).toBe(0);
    expect(await db.policyConfig.count({where:{schoolId:ids.school}})).toBe(9);
    const policy=await db.policyConfig.findUnique({where:{id:ids.policy},select:{config:true}});
    const rotations=(policy?.config as {rotations?:Array<{id:string;classIds:string[];anchorDate:string;pattern:string[]}>}).rotations??[];
    expect(rotations.map(r=>[r.id,r.classIds])).toEqual([[ids.rotationA,[ids.classA]],[ids.rotationB,[ids.classB]]]);
    for(const r of rotations){expect(new Date(r.anchorDate+'T00:00:00Z').getUTCDay()).toBe(1);expect(r.pattern).toHaveLength(10);}
    const accounts=await db.user.findMany({where:{email:{in:Object.values(AB_EMAILS)}},select:{email:true,hashedPwd:true}});
    expect(accounts).toHaveLength(3);
    for(const [learner,email] of Object.entries(AB_EMAILS))
      expect(await bcrypt.compare(abPasswordFor(learner as AbLearner),accounts.find(a=>a.email===email)!.hashedPwd!)).toBe(true);
  }finally{await db.$disconnect();}
});

test('Day A class during lesson hours: label, only the four A blocks, and D-7 refuses the other day\'s package',async({page})=>{
  // The refusal is only a D-7 refusal while the server is inside today's A lesson hours; say so rather than mis-pass.
  const aBlocks=await classSlots(ids.classA,'A-'),now=serverMinute();
  expect(aBlocks.some(b=>now>=minutes(b.startTime!)&&now<minutes(b.endTime!)),'ab_day_window_elapsed: rerun the seed and suite together').toBe(true);
  await signIn(page,'a');
  await page.goto('/learn/day');
  const label=page.locator('[data-day-type]');
  await expect(label).toHaveText('Day A');
  await expect(label).toHaveAttribute('data-day-type','A');
  await expect(label).toHaveAttribute('data-rotation-id',ids.rotationA);
  await expectBlocks(page,selections.slice(0,4));
  for(const offDay of selections.slice(4))
    await expect(page.locator(`a[href="/learn/preview/${encodeURIComponent(offDay)}"]`),'no Day B package is offered on Day A').toHaveCount(0);
  // D-7: a direct link to another day's block package is refused by the server (NOT_SCHEDULED_NOW explanation, no player, no content).
  // D-7 U5: refused by the server with its one disclosable reason; no player, no lesson content.
  expect(await directLink(page,selections[4])).toEqual({status:200,player:0,refusal:'NOT_SCHEDULED_NOW'});
  expect(await directLink(page,selections[7])).toEqual({status:200,player:0,refusal:'NOT_SCHEDULED_NOW'});
  // Today's own package opens by the same direct route.
  expect(await directLink(page,selections[0])).toEqual({status:200,player:1,refusal:null});
});

test('Day B class outside lesson hours: label, only the four B blocks, and practice access to the other day is kept',async({page})=>{
  const bBlocks=await classSlots(ids.classB,'B-'),now=serverMinute();
  expect(bBlocks.every(b=>now<minutes(b.startTime!)||now>=minutes(b.endTime!)),'fixture: class B must be outside its lesson hours').toBe(true);
  await signIn(page,'b');
  await page.goto('/learn/day');
  const label=page.locator('[data-day-type]');
  await expect(label).toHaveText('Day B');
  await expect(label).toHaveAttribute('data-rotation-id',ids.rotationB);
  await expectBlocks(page,selections.slice(4));
  // Existing after-hours practice/homework/revision access: the other day's (A) package still opens.
  expect(await directLink(page,selections[0])).toEqual({status:200,player:1,refusal:null});
  expect(await directLink(page,selections[4])).toEqual({status:200,player:1,refusal:null});
});

test('traditional class: no A/B label and all eight periods, unchanged',async({page})=>{
  await signIn(page,'t');
  await page.goto('/learn/day');
  await expect(slots(page)).toHaveCount(8);
  await expect(page.locator('[data-day-type]')).toHaveCount(0);
  await expect(page.getByText(/^Day [AB]$/)).toHaveCount(0);
  await expectBlocks(page,selections);
  expect(await directLink(page,selections[4])).toEqual({status:200,player:1,refusal:null});
});

test('no official academic record changed and no external call was attempted',async()=>{
  const db=syntheticDatabase();
  try{expect(await academicSnapshot(db)).toEqual(before);}finally{await db.$disconnect();}
  assertNoExternalCalls();
});
