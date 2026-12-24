import {logAuditRequired} from "@/lib/audit";
import {SEEDED_DEMO_SCHOOL_IDS} from "@/lib/demo/seededSchoolIds";

const configuredDemoSchoolIds=()=>(process.env.DEMO_SCHOOL_IDS??"").split(",").map(id=>id.trim()).filter(Boolean);
const demoFlagOn=()=>process.env.RECORDS_V2_SYNTHETIC_DEMO_ENABLED==="1"||process.env.GAM_SYNTHETIC_DEMO_ENABLED==="1"||process.env.DEMO_MODE==="true";
/** FD-2 audit P2-1: a demo deployment (any synthetic-demo flag) without DEMO_SCHOOL_IDS cannot say which schools are governed. */
const demoConfigInvalid=()=>demoFlagOn()&&configuredDemoSchoolIds().length===0;
const governedSchool=(schoolId:string)=>(SEEDED_DEMO_SCHOOL_IDS as readonly string[]).includes(schoolId)||configuredDemoSchoolIds().includes(schoolId);

/** Pure (no audit): true when a legacy official or AI-grading write must not run for this school, including fail-closed misconfiguration. */
export function isLegacyRecordGoverned(schoolId:string|null|undefined):boolean {
  return demoConfigInvalid()||(!!schoolId&&governedSchool(schoolId));
}

/** Server-only F-3 boundary. Real schools are unchanged; demo schools (seeded or configured) cannot use legacy official writers. */
export async function assertLegacyRecordWriteAllowed(schoolId:string|null|undefined,userId?:string) {
  if(demoConfigInvalid())throw Object.assign(new Error("RECORDS_DEMO_CONFIG_INVALID"),{status:503,code:"RECORDS_DEMO_CONFIG_INVALID"});
  if(!schoolId||!governedSchool(schoolId))return;
  try{await logAuditRequired({userId,schoolId,action:"records.legacy_write.refused",resourceType:"synthetic_records_boundary",resourceId:schoolId,
    details:{code:"RECORDS_V2_GOVERNED",mode:"SIMULATION",demoOnly:true,official:false}});}
  catch{throw Object.assign(new Error("RECORDS_REFUSAL_AUDIT_UNAVAILABLE"),{status:503,code:"RECORDS_REFUSAL_AUDIT_UNAVAILABLE"});}
  throw Object.assign(new Error("RECORDS_V2_GOVERNED"),{status:409,code:"RECORDS_V2_GOVERNED"});
}

const LEGACY_REFUSAL_CODES=new Set(["RECORDS_V2_GOVERNED","RECORDS_REFUSAL_AUDIT_UNAVAILABLE","RECORDS_DEMO_CONFIG_INVALID"]);
/** FD-2: maps a guard refusal thrown inside a route's try to its 409/503 response; null for any other error. */
export function legacyRecordRefusalResponse(err:unknown):Response|null {
  const e=err as {status?:unknown;code?:unknown}|null;
  if(!e||typeof e.code!=="string"||!LEGACY_REFUSAL_CODES.has(e.code)||(e.status!==409&&e.status!==503))return null;
  return Response.json({error:e.code,code:e.code},{status:e.status as number});
}
