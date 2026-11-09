import {z} from "zod";
const DAY=86400000;
const iso=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value=>{
  const date=new Date(value+"T00:00:00Z");return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value;
},"valid_calendar_date_required");
export const rotationSchema=z.strictObject({id:z.string().min(1).max(200),classIds:z.array(z.string().min(1).max(128)).min(1).max(64),
  anchorDate:iso.refine(date=>new Date(date+"T00:00:00Z").getUTCDay()===1,"monday_anchor_required"),
  pattern:z.array(z.enum(["A","B"])).length(10),nonInstructionalDates:z.array(iso).max(3660)}).superRefine((value,ctx)=>{
    if(new Set(value.classIds).size!==value.classIds.length||new Set(value.nonInstructionalDates).size!==value.nonInstructionalDates.length)
      ctx.addIssue({code:"custom",message:"duplicate_rotation_identity_or_holiday"});
  });
export type Rotation=z.infer<typeof rotationSchema>;
export type RotationDay="A"|"B"|"NONE";
export const BLOCK_LABEL=/^([AB])-B[1-4]$/;
const weekday=(ms:number)=>![0,6].includes(new Date(ms).getUTCDay());
export function resolveRotationDay(rotation:Rotation,date:string):RotationDay {
  if(!iso.safeParse(date).success)return "NONE";
  const at=Date.parse(date+"T00:00:00Z"),anchor=Date.parse(rotation.anchorDate+"T00:00:00Z");
  if(at<anchor||!weekday(at)||rotation.nonInstructionalDates.includes(date))return "NONE";
  const days=Math.floor((at-anchor)/DAY),weeks=Math.floor(days/7);
  let index=weeks*5;
  for(let offset=weeks*7;offset<days;offset++)if(weekday(anchor+offset*DAY))index++;
  for(const holiday of rotation.nonInstructionalDates){const ms=Date.parse(holiday+"T00:00:00Z");if(ms>=anchor&&ms<at&&weekday(ms))index--;}
  return rotation.pattern[index%10];
}
type Slot={classId:string;periodLabel:string;startTime:string|null;endTime:string|null};
const minute=(time:string|null)=>time&&/^([01]\d|2[0-3]):[0-5]\d$/.test(time)?Number(time.slice(0,2))*60+Number(time.slice(3)):null;
/** Authorized/scoped rows only. This preserves exact IDs/bindings; it never finds substitute content. */
export function selectRotationSlots<T extends Slot>(rotations:readonly Rotation[],classIds:readonly string[],slots:readonly T[],date:string):
  {dayType:RotationDay;rotationId:string|null;slots:T[]}|null {
  const matching=rotations.filter(rotation=>rotation.classIds.some(id=>classIds.includes(id)));
  if(matching.length>1)return null;
  const rotation=matching[0];
  if(!rotation){if(slots.some(slot=>/^[AB](?:-|\|)/.test(slot.periodLabel)))return null;
    return {dayType:"NONE",rotationId:null,slots:[...slots]};}
  if(slots.some(slot=>!rotation.classIds.includes(slot.classId)||!BLOCK_LABEL.test(slot.periodLabel)))return null;
  const dayType=resolveRotationDay(rotation,date);
  const selected=slots.filter(slot=>BLOCK_LABEL.exec(slot.periodLabel)?.[1]===dayType);
  const ordered=selected.map(slot=>({slot,start:minute(slot.startTime),end:minute(slot.endTime)}));
  if(ordered.some(row=>row.start===null||row.end===null||row.end<=row.start))return null;
  ordered.sort((a,b)=>a.start!-b.start!);
  if(ordered.some((row,index)=>index>0&&row.start!<ordered[index-1].end!))return null;
  return {dayType,rotationId:rotation.id,slots:selected};
}
export type RotationDelivery="ALLOWED"|"NOT_SCHEDULED_NOW"|"REFUSED";
type DeliveryInput<T>={rotations:readonly Rotation[];classIds:readonly string[];slots:readonly T[];bindingIds:readonly string[];now:number;scheduled?:boolean};
/**
 * During lesson hours only today's matching binding may deliver. Existing after-hours practice remains allowed.
 * NOT_SCHEDULED_NOW is the ONE disclosable reason: a valid, unambiguous rotation where this lesson is not one of today's
 * blocks at this time. Every invalid or ambiguous configuration is REFUSED with no reason (T1, CoS interim plan 11-09).
 */
export function rotationDeliveryDecision<T extends Slot & {id:string}>(input:DeliveryInput<T>):RotationDelivery {
  const date=new Date(input.now).toISOString().slice(0,10);
  const resolved=selectRotationSlots(input.rotations,input.classIds,input.slots,date);
  if(!resolved)return "REFUSED";
  if(!resolved.rotationId)return "ALLOWED";
  const minutes=new Date(input.now).getUTCHours()*60+new Date(input.now).getUTCMinutes();
  const during=resolved.slots.some(slot=>minutes>=minute(slot.startTime)!&&minutes<minute(slot.endTime)!);
  if(!input.scheduled&&!during)return "ALLOWED";
  return resolved.slots.some(slot=>input.bindingIds.includes(slot.id))?"ALLOWED":"NOT_SCHEDULED_NOW";
}
/** Unchanged boolean contract (777dca39): true exactly when the decision is ALLOWED. */
export function rotationDeliveryAllowed<T extends Slot & {id:string}>(input:DeliveryInput<T>):boolean {
  return rotationDeliveryDecision(input)==="ALLOWED";
}
