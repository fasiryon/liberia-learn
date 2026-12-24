/**
 * Disposable A/B rotation fixture for e2e/ab-school-day.spec.ts (see ab-day-contract.ts). Same guards as the school-day
 * seed: disposable CI /e2e database only, generated credentials only, no real approval. Idempotent: repeating it keeps
 * IDs and row counts. Its own synthetic school, so the Grade 4 traditional fixture is untouched.
 */
import {PrismaClient,type Subject} from '@prisma/client';
import bcrypt from 'bcryptjs';
import {GRADE4_SCHOOLDAY_ACCEPTED} from '../../lib/curriculum/v4/schooldayPackage';
import {previewPolicySchema,pilotApprovalBinding,LEARNING_PREVIEW_POLICY_KEY,PILOT_RELEASE_APPROVAL_KEY} from '../../lib/curriculum/v4/learningPreview';
import {resolveRotationDay} from '../../lib/curriculum/v4/rotation';
import {CURRENT_POLICY_VERSION,DATA_POLICY_KEY} from '../../lib/policy/policyVersion';
import {AB_EMAILS as emails,AB_IDS as ids,AB_MARKER,AB_PATTERN,abDatabase,abPasswordFor,planAbDay,type AbLearner} from './ab-day-contract';

const SUBJECTS:Subject[]=['MATH','SCIENCE','ENGLISH','CIVICS','COMPUTER_SCIENCE','ENGINEERING','ENGLISH','ENGLISH'];
const REVIEWS=Object.fromEntries(['content','rights','access','accessibility','safety','runtime','releaseAuthorization'].map(k=>[k,AB_MARKER]));

export async function seedAbDay(db:PrismaClient,nowMs=Date.now()){
  const identity=await db.$queryRaw<Array<{database:string;username:string}>>`SELECT current_database() AS database, current_user AS username`;
  if(identity.length!==1||identity[0].database!=='e2e'||identity[0].username!=='postgres')throw Error('ab_day_database_identity_mismatch');
  const plan=planAbDay(nowMs),now=new Date(nowMs);
  const rotations=[
    {id:ids.rotationA,classIds:[ids.classA],anchorDate:plan.anchors.classA,pattern:[...AB_PATTERN],nonInstructionalDates:[]},
    {id:ids.rotationB,classIds:[ids.classB],anchorDate:plan.anchors.classB,pattern:[...AB_PATTERN],nonInstructionalDates:[]},
  ];
  // The plan's arithmetic must agree with the server resolver, or the browser would assert the wrong day.
  if(resolveRotationDay(rotations[0] as never,plan.date)!=='A'||resolveRotationDay(rotations[1] as never,plan.date)!=='B')throw Error('ab_day_plan_resolver_mismatch');
  const selections=Object.entries(GRADE4_SCHOOLDAY_ACCEPTED);
  if(selections.length!==8)throw Error('ab_day_requires_eight_accepted_packages');
  await db.$transaction(async tx=>{
    await tx.school.upsert({where:{id:ids.school},create:{id:ids.school,name:`${AB_MARKER} ${ids.school}`,status:'ACTIVE'},update:{status:'ACTIVE'}});
    // Approval actor and class teacher: metadata only, no password login.
    for(const u of [{id:ids.authority,email:'ab-authority@example.invalid',role:'ADMIN' as const,isPlatformAdmin:true},{id:ids.teacher,email:'ab-teacher@example.invalid',role:'TEACHER' as const,isPlatformAdmin:false}])
      await tx.user.upsert({where:{id:u.id},create:{...u,schoolId:ids.school,hashedPwd:null,name:AB_MARKER},update:{...u,schoolId:ids.school,hashedPwd:null}});
    const classes:Array<[string,string|null]>=[[ids.classA,'A'],[ids.classB,'B'],[ids.classT,null]];
    for(const [classId] of classes)
      await tx.class.upsert({where:{id:classId},create:{id:classId,schoolId:ids.school,teacherId:ids.teacher,name:`${AB_MARKER} ${classId}`,subject:'MATH',gradeLevel:4},update:{teacherId:ids.teacher}});
    const learners:Array<[AbLearner,string]>=[['a',ids.classA],['b',ids.classB],['t',ids.classT]];
    for(const [learner,classId] of learners){
      const {user,student}=ids.students[learner];
      const onboarding={welcomeCompletedAt:now,privacyAcceptedAt:now,tourCompletedAt:now};
      const base={id:user,email:emails[learner],role:'STUDENT' as const,schoolId:ids.school,isPlatformAdmin:false};
      const hashedPwd=await bcrypt.hash(abPasswordFor(learner),10);
      await tx.user.upsert({where:{id:user},create:{...base,hashedPwd,name:AB_MARKER,...onboarding,emailVerified:now},update:{...base,hashedPwd,mustChangePIN:false,...onboarding}});
      await tx.dataPolicyAcceptance.upsert({where:{id:user+'-synthetic-consent'},create:{id:user+'-synthetic-consent',userId:user,schoolId:ids.school,policyKey:DATA_POLICY_KEY,policyVersion:CURRENT_POLICY_VERSION,source:AB_MARKER,metadata:{syntheticTestOnly:true,notRealConsent:true}},update:{policyVersion:CURRENT_POLICY_VERSION}});
      await tx.student.upsert({where:{id:student},create:{id:student,userId:user,currentGrade:4},update:{currentGrade:4,deletedAt:null}});
      await tx.enrollment.upsert({where:{studentId_classId:{studentId:student,classId}},create:{id:`${student}-enrollment`,studentId:student,classId},update:{}});
    }
    // Timetable rows on today's weekday. Rotating classes: four A-tagged and four B-tagged blocks; lesson k binds to
    // the k-th A block (k<4) or the (k-4)-th B block. Traditional class: P1..P8, untagged, as in the Grade 4 fixture.
    const time=(m:number)=>`${String(Math.floor(m/60)).padStart(2,'0')}:${String(m%60).padStart(2,'0')}`;
    const lessonSlots:Array<Array<{classId:string;timetableId:string;subject:Subject}>>=selections.map(()=>[]);
    for(const [classId,tag] of classes){
      const planned=tag==='A'?plan.slots.classA:tag==='B'?plan.slots.classB:Array.from({length:8},(_,i)=>({label:`P${i+1}`,start:time(8*60+i*40),end:time(8*60+i*40+35)}));
      for(const slot of planned){
        const k=tag?(slot.label.startsWith('A-')?0:4)+Number(slot.label.slice(-1))-1:Number(slot.label.slice(1))-1;
        const timetableId=`${classId}:${slot.label}`,subject=SUBJECTS[k];
        await tx.timetable.upsert({where:{id:timetableId},create:{id:timetableId,schoolId:ids.school,classId,teacherId:ids.teacher,subject,dayOfWeek:plan.weekday,periodLabel:slot.label,startTime:slot.start,endTime:slot.end,room:AB_MARKER},
          update:{dayOfWeek:plan.weekday,subject,periodLabel:slot.label,startTime:slot.start,endTime:slot.end}});
        lessonSlots[k].push({classId,timetableId,subject});
      }
    }
    const lessons=selections.map(([selection,packageHash],k)=>({selection,packageHash,revokedAt:null,approvalRecordId:`ab-e2e-approval-${k+1}`,
      classIds:[ids.classA,ids.classB,ids.classT],timetable:lessonSlots[k],reviews:REVIEWS}));
    const dayStart=Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate());
    const policy=previewPolicySchema.parse({version:'learning-preview/1.0.0',status:'PILOT_ONLY',enabled:true,revokedAt:null,
      startsAt:new Date(dayStart-3600000).toISOString(),endsAt:new Date(dayStart+2*86400000).toISOString(),schoolId:ids.school,
      studentUserIds:learners.map(([l])=>ids.students[l].user),classIds:classes.map(([c])=>c),canonicalRecordWrites:false,offlineDelivery:false,
      rotations,lessons});
    await tx.policyConfig.upsert({where:{id:ids.policy},create:{id:ids.policy,policyKey:LEARNING_PREVIEW_POLICY_KEY,scope:'SCHOOL',schoolId:ids.school,createdById:ids.authority,config:policy},update:{isActive:true,config:policy}});
    for(const lesson of policy.lessons){
      const bindingSha256=pilotApprovalBinding(policy,lesson.selection,lesson.packageHash),auditLogId=lesson.approvalRecordId+'-audit';
      await tx.policyConfig.upsert({where:{id:lesson.approvalRecordId},create:{id:lesson.approvalRecordId,policyKey:PILOT_RELEASE_APPROVAL_KEY,scope:'SCHOOL',schoolId:ids.school,createdById:ids.authority,config:{status:'AUTHORIZED_PILOT_RELEASE',bindingSha256,auditLogId}},update:{isActive:true,config:{status:'AUTHORIZED_PILOT_RELEASE',bindingSha256,auditLogId}}});
      await tx.auditLog.upsert({where:{id:auditLogId},create:{id:auditLogId,userId:ids.authority,schoolId:ids.school,action:'V4_PILOT_RELEASE_AUTHORIZED',resourceType:'PolicyConfig',resourceId:lesson.approvalRecordId,details:{bindingSha256,syntheticTestOnly:true,fixture:AB_MARKER}},update:{details:{bindingSha256,syntheticTestOnly:true,fixture:AB_MARKER}}});
    }
  },{timeout:30000});
  return {fixture:AB_MARKER,date:plan.date,weekday:plan.weekday,anchors:plan.anchors,selections:selections.map(([s])=>s)};
}

export async function runAbDaySeed(){
  // Guard BEFORE constructing a client; never load .env files.
  const url=abDatabase();
  const db=new PrismaClient({datasources:{db:{url}}});
  try{console.log(JSON.stringify(await seedAbDay(db)));}finally{await db.$disconnect();}
}
if(process.argv[1]&&/seed-ab-day\.(?:ts|js)$/.test(process.argv[1]))void runAbDaySeed().catch(error=>{
  console.error(error instanceof Error&&/^(ab_day|school_day)_[a-z_]+$/.test(error.message)?error.message:'ab_day_seed_failed');process.exitCode=1;
});
