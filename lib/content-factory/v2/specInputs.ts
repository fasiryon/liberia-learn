import { createHash } from "node:crypto";
import { z } from "zod";
import { sealBlueprint, UNIT_BLUEPRINT_V4_VERSION, type UnitBlueprint } from "./blueprint";

const text=z.string().trim().min(1),positive=z.number().int().positive();
const assessment=z.object({items:positive.optional(),keyRequired:z.boolean().optional(),rubricRequired:z.boolean().optional(),onlineScoring:z.boolean().optional(),evidence:text.optional()}).passthrough();
const specSchema=z.object({
  schemaVersion:z.literal("liberialearn-g9-package-spec/1.0.0"),id:text,version:z.string().regex(/^\d+\.\d+\.\d+$/),grade:z.literal(9),
  course:z.enum(["ENGLISH","MATH","SCIENCE","SOCIAL_STUDIES","CIVICS","COMPUTING","ENGINEERING","ARTS_PE"]),courseId:text,
  mode:z.enum(["TRADITIONAL_45","BLOCK_90","EXAM"]),minutes:positive,unit:z.object({catalogUnit:positive,title:text}),
  objectives:z.array(z.object({id:text,statement:text,mapping:z.enum(["MOE_PROPOSED","LIBERIALEARN_PROPOSED"]),sourcePointer:text})).min(1),
  phases:z.array(z.strictObject({phase:text,minutes:positive,what:text})).optional(),
  assessments:z.record(z.string(),assessment).optional(),
  sections:z.array(z.object({id:text,kind:z.enum(["MULTIPLE_CHOICE","SHORT_CONSTRUCTED_RESPONSE","EXTENDED_CONSTRUCTED_RESPONSE"]),items:positive,points:z.number().positive().optional(),pointsEach:z.number().positive().optional(),keyRequired:z.boolean().optional(),rubricRequired:z.boolean().optional(),rubric:z.object({type:text,criteria:z.array(text).min(1)}).optional()})).optional(),
  totalPoints:z.number().positive().optional(),
  gam:z.object({secondMarking:z.object({required:z.array(text),independentMarker:z.literal(true),tolerancePoints:z.number().nonnegative()})}).passthrough().optional(),
  lab:z.object({id:text.nullable(),safety:z.array(text).min(1).optional()}).passthrough().nullable().optional(),
  misconceptions:z.array(text).optional(), accessibility:z.record(z.string(),z.unknown()),
  answerValidation:z.object({keyedItemsMin:positive,solverFamilyMustDifferFromAuthor:z.literal(true)}).passthrough(),
  factoryOrder:z.object({orderId:text}).passthrough(), integrations:z.record(z.string(),z.unknown()),
  provenance:z.object({moeSource:z.object({file:text,sha256:z.string().regex(/^[a-f0-9]{64}$/),authority:text})}).passthrough(),
  labels:z.object({demoOnly:z.literal(true),humanApproved:z.literal(false),approved:z.literal(false),published:z.literal(false),generationState:z.literal("SPEC_ONLY")}).passthrough(),
}).passthrough();
const sha=(value:string)=>createHash("sha256").update(value,"utf8").digest("hex");

/** Specification compiler only. No lesson, answer key, rubric, approval or release is authored here. */
export function sealG9PackageSpec(input:{specBytes:string;expectedSha256:string;sourceRef:string;moeSourceBytes:string;repositoryCommit:string}):UnitBlueprint {
  if(sha(input.specBytes)!==input.expectedSha256)throw Error("g9_spec_hash_mismatch");
  const spec=specSchema.parse(JSON.parse(input.specBytes));
  if(sha(input.moeSourceBytes)!==spec.provenance.moeSource.sha256)throw Error("g9_moe_source_hash_mismatch");
  const moe=z.object({items:z.array(z.object({id:text,grade:z.number()}))}).parse(JSON.parse(input.moeSourceBytes));
  for(const objective of spec.objectives)if(objective.mapping==="MOE_PROPOSED" && !moe.items.some(item=>item.id===objective.sourcePointer && item.grade===9))throw Error("g9_unknown_moe_objective");
  const phases=spec.phases??[];
  if(spec.lab?.id && !spec.lab.safety?.length)throw Error("g9_lab_safety_required");
  if(spec.mode!=="EXAM" && (spec.minutes!==(spec.mode==="BLOCK_90"?90:45) || phases.reduce((n,p)=>n+p.minutes,0)!==spec.minutes))throw Error("g9_spec_pacing_mismatch");
  if(spec.mode==="BLOCK_90" && !phases.some(p=>p.phase==="PACING_BREAK" && p.minutes===5))throw Error("g9_spec_block_break_required");
  if(spec.assessments?.performance && spec.assessments.performance.onlineScoring!==false)throw Error("g9_physical_performance_online_scoring_refused");
  if(spec.mode==="EXAM" && (!spec.sections?.length || spec.sections.reduce((n,s)=>n+(s.points??s.items*(s.pointsEach??0)),0)!==spec.totalPoints))throw Error("g9_exam_points_mismatch");
  const specPin={id:`spec:${spec.id}`,version:spec.version,sha256:input.expectedSha256,sourceRef:input.sourceRef};
  const moePin={id:"moe-structured-v1",version:"1.0.0",sha256:spec.provenance.moeSource.sha256,sourceRef:spec.provenance.moeSource.file};
  const objectiveIds=spec.objectives.map(o=>o.id);
  type Resource=UnitBlueprint["resources"][number];
  const resources:Resource[]=[];
  const add=(id:string,kind:Resource["kind"],role:Resource["role"])=>(resources.push({id,kind,role,objectiveIds,dependsOn:[],audience:kind==="LESSON"?"LEARNER":"REVIEWER_ONLY"}),id);
  add(`${spec.id}-architecture`,"DESIGN_NOTE","CURRICULUM_ARCHITECT");
  add(`${spec.id}-learning-design`,"DESIGN_NOTE","LEARNING_SCIENCE_DESIGNER");
  if(spec.mode!=="EXAM")add(`${spec.id}-lesson`,"LESSON","LESSON_AUTHOR");
  const requirements:NonNullable<UnitBlueprint["packageRequirements"]>["assessments"]=[];
  const plan:UnitBlueprint["assessmentPlan"]=[];
  const sections=spec.mode==="EXAM"?(spec.sections??[]).map(section=>({id:section.id,responseKind:section.kind,items:section.items,keyRequired:section.keyRequired===true,
    rubricRequired:section.rubricRequired===true||!!section.rubric,teacherObservationOnly:false,onlineScoring:true,maxPoints:section.points??section.pointsEach,
    secondMarkerRequired:spec.gam?.secondMarking.required.includes(section.id)??false,tolerancePoints:spec.gam?.secondMarking.required.includes(section.id)?spec.gam.secondMarking.tolerancePoints:undefined})):
    Object.entries(spec.assessments??{}).map(([id,a])=>({id,responseKind:undefined,items:a.items??1,keyRequired:a.keyRequired===true,rubricRequired:a.rubricRequired===true,
      teacherObservationOnly:a.evidence==="TEACHER_OBSERVATION_ONLY",onlineScoring:a.onlineScoring!==false,secondMarkerRequired:false,maxPoints:undefined,tolerancePoints:undefined}));
  for(const section of sections){
    const resourceId=add(`${spec.id}-${section.id}`,section.id==="homework"?"HOMEWORK":section.id==="quiz"?"QUIZ":section.id==="classwork"?"CLASSWORK":section.teacherObservationOnly?"PRACTICAL":"SUMMATIVE","ASSESSMENT_DESIGNER");
    const {maxPoints,tolerancePoints,responseKind,...common}=section;
    requirements.push({...common,resourceId,...(maxPoints===undefined?{}:{maxPoints}),...(tolerancePoints===undefined?{}:{tolerancePoints})});
    plan.push({id:`${resourceId}-plan`,resourceId,itemIds:Array.from({length:section.items},(_,i)=>`${resourceId}-item-${i+1}`),
      kind:responseKind==="SHORT_CONSTRUCTED_RESPONSE"?"SHORT_CONSTRUCTED_RESPONSE":responseKind==="EXTENDED_CONSTRUCTED_RESPONSE"?"EXTENDED_REASONING":section.teacherObservationOnly?"PERFORMANCE_TASK":section.rubricRequired?"EXTENDED_REASONING":"SELECTED_RESPONSE",objectiveIds,
      scaffold:"NONE",timing:section.id==="classwork"?"IN_LESSON":"END_OF_LESSON",context:"REHEARSED",
      scoring:section.teacherObservationOnly||!section.keyRequired?"ANALYTIC_RUBRIC":"KEYED",source:"EXCELLENCE_PLAN",ref:`${specPin.id}#${section.id}`});
  }
  if(spec.lab?.id)add(`${spec.id}-practical`,"PRACTICAL","PROJECT_PRACTICAL_DESIGNER");
  add(`${spec.id}-teacher-guide`,"TEACHER_GUIDE","PROJECT_PRACTICAL_DESIGNER");
  add(`${spec.id}-accessibility`,"ACCESSIBLE_ASSET","MEDIA_ACCESSIBILITY");
  const requirementsPayload={sourceSpec:specPin,generationState:"SPEC_ONLY" as const,demoOnly:true as const,humanApproved:false as const,
    mode:spec.mode,durationMinutes:spec.minutes,phases,assessments:requirements,answerValidation:{keyedItemsMin:spec.answerValidation.keyedItemsMin,solverFamilyMustDifferFromAuthor:true as const},
    safety:spec.lab?.safety??[],misconceptions:spec.misconceptions??[],integrationRequirements:Object.fromEntries(Object.entries(spec.integrations).map(([key,value])=>[key,JSON.stringify(value)])),standardsStatus:"UNREVIEWED_NOT_CLAIMED" as const};
  return sealBlueprint({schemaVersion:UNIT_BLUEPRINT_V4_VERSION,instructionStandard:"liberialearn-v4-instruction/1.1.0",teachingRegistryVersion:"teaching-blocks/1.3.0",
    blueprintId:spec.factoryOrder.orderId,version:spec.version,grade:9,subject:spec.course,unitId:spec.id,title:spec.unit.title,repositoryCommit:input.repositoryCommit,
    sources:[specPin,moePin],provenance:[specPin,moePin],objectives:spec.objectives.map(o=>({id:o.id,statement:o.statement,kind:o.mapping==="MOE_PROPOSED"?"NATIONAL":"LIBERIALEARN_MASTERY",
      sourceId:o.mapping==="MOE_PROPOSED"?moePin.id:specPin.id,sourcePointer:o.sourcePointer,scope:"REQUIRED",mapping:"PROPOSED"})),
    outcomes:[{id:`${spec.id}-demonstration`,objectiveIds,demonstration:`Demonstrate the specification objectives in ${spec.mode} evidence; generated content and assessment validation remain required.`}],
    prerequisites:[],misconceptions:[],resources,sequence:resources.map(r=>({resourceId:r.id,dependsOn:[],objectiveIds,scaffold:"NONE"})),assessmentPlan:plan,
    support:{differentiation:["Apply the specification's scaffolding and teacher supports; generated adaptations require validation."],accessibility:[JSON.stringify(spec.accessibility)],offline:{mode:"TEXT_PAPER_CAPTURE_ONLY",requirements:["Provide accessible paper/text capture; physical performance requires teacher observation."],maxBytes:2000000}},
    legacy:[],unresolved:["SPEC_ONLY_NOT_GENERATED_OR_ACCEPTED_CURRICULUM","GENERATED_ASSESSMENT_ITEMS_KEYS_AND_RUBRICS_REQUIRED","SAME_CANDIDATE_BLIND_SOLVING_AND_INDEPENDENT_REVIEW_REQUIRED","NATIVE_GAM_SLM_RECORDS_AND_RUNTIME_ACCEPTANCE_REQUIRED"],packageRequirements:requirementsPayload});
}
