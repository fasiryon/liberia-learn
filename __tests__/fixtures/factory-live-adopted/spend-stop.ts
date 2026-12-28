import {existsSync,readFileSync,writeFileSync,openSync,closeSync,fsyncSync,renameSync,unlinkSync,mkdirSync,rmdirSync} from "node:fs";
import {hostname} from "node:os";
import {dirname,resolve} from "node:path";
import {createHash,randomUUID} from "node:crypto";
import {z} from "zod";
import {PINNED_MODELS,PinnedModelMismatch,isPinnedProvider,matchesPinnedModel,outputTokenCeiling,type PinnedReply} from "@/lib/ai/pinnedCompletion";
import type {RouterOptions} from "@/lib/ai/routedCompletion";
import type {ModelComplete} from "@/lib/content-factory/v2/modelExecutors";
import {canonicalizeJson} from "@/lib/curriculum/provenance/hash";
import {GENERAL_CALL_CEILING,HARD_CALL_CEILING} from "@/lib/content-factory/v2/orderRules";

/**
 * 1.0.0 (no policy): 30 calls, 30 s, any unknown payment poisons the whole ledger. Kept unchanged for existing ledgers.
 * 2.0.0 (R2; T2/Atlas rulings and owner direction 2026-12-22): limits are stored in the ledger before any claim, one
 * process owns the ledger, and an unresolved payment quarantines only its own order, at full charge and without replay.
 * An accounting integrity failure still poisons the ledger and stops all paid work.
 */
export const SPEND_LEDGER_V2="factory-spend-ledger/2.0.0";
export const DEFAULT_CALL_TIMEOUT_MS=30000,MAX_CALL_TIMEOUT_MS=90000;
/** The transport must give up before the ledger does, so a slow call ends as one known event. */
const abortMsFor=(timeoutMs:number)=>timeoutMs-Math.min(2000,Math.ceil(timeoutMs/10));

const id=z.string().regex(/^[A-Za-z0-9._:-]{1,160}$/),sha=z.string().regex(/^[a-f0-9]{64}$/),micros=z.number().int().nonnegative().max(50000000);
const allocationSchema=z.strictObject({requestId:id,orderId:id,sourceCommit:z.string().regex(/^[a-f0-9]{40}$/),requestHash:sha,maxMicros:micros.positive(),status:z.enum(["AVAILABLE","CLAIMED","COMPLETED","STOPPED","UNKNOWN"])});
const callSchema=z.strictObject({requestId:id,provider:z.enum(["anthropic","openai","grok"]),model:z.string(),requestHash:sha,reservedMicros:micros,actualMicros:micros.nullable(),status:z.enum(["RESERVED","SETTLED","UNKNOWN"]),failureCode:z.literal("factory_spend_ledger_io").optional()});
const ledgerV1Schema=z.strictObject({schemaVersion:z.literal("factory-spend-ledger/1.0.0"),approvalId:id,capMicros:micros.positive(),validOn:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),timeZone:z.literal("America/New_York"),pricesHash:sha,state:z.enum(["ACTIVE","POISONED"]),allocations:z.record(z.string(),allocationSchema),calls:z.record(z.string(),callSchema),hash:sha});
const failureCodes=["provider_failed","timeout","usage_unknown","usage_exceeds_reservation","model_mismatch","ledger_io","ledger_busy","orphaned_by_restart"] as const;
type FailureCode=(typeof failureCodes)[number];
/** The books themselves can no longer be trusted: nobody may spend. Everything else is one order's unresolved payment. */
const integrityFailures:readonly string[]=["usage_exceeds_reservation","model_mismatch","ledger_io","ledger_busy","ledger_integrity","ledger_invalid","price_table_changed","cap_exceeded","duplicate_call"];
const ledgerV2Schema=ledgerV1Schema.extend({schemaVersion:z.literal(SPEND_LEDGER_V2),callTimeoutMs:z.number().int().min(1).max(MAX_CALL_TIMEOUT_MS),
  owner:z.strictObject({token:z.uuid(),pid:z.number().int().positive(),host:z.string().min(1).max(255)}).nullable(),
  allocations:z.record(z.string(),allocationSchema.extend({maxCalls:z.number().int().min(1).max(HARD_CALL_CEILING),status:z.enum(["AVAILABLE","CLAIMED","COMPLETED","STOPPED","QUARANTINED"])})),
  calls:z.record(z.string(),callSchema.extend({failureCode:z.enum(failureCodes).optional(),reconciliation:z.strictObject({evidenceHash:sha,reconciledBy:id,at:z.iso.datetime()}).optional()}))});
const ledgerSchema=z.discriminatedUnion("schemaVersion",[ledgerV1Schema,ledgerV2Schema]);
export type SpendLedger=z.infer<typeof ledgerSchema>;
type LedgerV2=z.infer<typeof ledgerV2Schema>;
type AllocationInput={requestId:string;orderId:string;sourceCommit:string;requestHash:string;maxUsd:number;maxCalls?:number};
const charged=(calls:SpendLedger["calls"][string][])=>calls.reduce((n,call)=>n+(call.actualMicros??call.reservedMicros),0);
/** haltCode: every order of the batch must stop, not only this one. */
export class SpendError extends Error {constructor(message:string,readonly haltCode:string|null=null){super(message);}}
const fail=(code:string):never=>{throw new SpendError(`factory_spend_${code}`);};
const digest=(value:unknown)=>createHash("sha256").update(canonicalizeJson(value)).digest("hex");
const pricesHash=digest(PINNED_MODELS);
const day=(ledger:SpendLedger,offsetMs=0)=>new Intl.DateTimeFormat("en-CA",{timeZone:ledger.timeZone,year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(Date.now()+offsetMs));
const toMicros=(usd:number)=>{if(!Number.isFinite(usd)||usd<=0||usd>50)fail("cap_invalid");return Math.ceil(usd*1000000);};
function seal<T extends SpendLedger>(value:T):T {const {hash:_,...body}=value;return {...body,hash:digest(body)} as T;}
function validate(value:unknown):SpendLedger {
  const parsed=ledgerSchema.safeParse(value);if(!parsed.success)fail("ledger_invalid");
  const ledger=parsed.data;
  if(ledger.pricesHash!==pricesHash)fail("price_table_changed");
  if(Object.values(ledger.allocations).reduce((n,a)=>n+a.maxMicros,0)>ledger.capMicros)fail("cap_exceeded");
  for(const [requestId,a] of Object.entries(ledger.allocations))if(a.requestId!==requestId)fail("ledger_invalid");
  for(const call of Object.values(ledger.calls)){
    if(!ledger.allocations[call.requestId]||call.model!==PINNED_MODELS[call.provider].model)fail("ledger_invalid");
    if(call.status==="SETTLED" && (call.actualMicros===null||call.actualMicros>call.reservedMicros))fail("ledger_invalid");
    if(call.status==="UNKNOWN" && (ledger.schemaVersion===SPEND_LEDGER_V2?ledger.allocations[call.requestId].status!=="QUARANTINED":ledger.state!=="POISONED"))fail("ledger_invalid");
  }
  if(ledger.schemaVersion===SPEND_LEDGER_V2){
    const totals=new Map<string,{calls:number;micros:number}>();let micros=0;
    for(const call of Object.values(ledger.calls)){
      const total=totals.get(call.requestId)??{calls:0,micros:0},cost=charged([call]);
      total.calls++;total.micros+=cost;micros+=cost;totals.set(call.requestId,total);
    }
    for(const [requestId,total] of totals)if(total.calls>ledger.allocations[requestId].maxCalls||total.micros>ledger.allocations[requestId].maxMicros)fail("ledger_invalid");
    if(micros>ledger.capMicros)fail("cap_exceeded");
  }
  return ledger;
}
export function readSpendLedger(path:string):SpendLedger {
  let value:SpendLedger;
  try{value=JSON.parse(readFileSync(path,"utf8"));if(!value||Array.isArray(value)||seal(value).hash!==value.hash)fail("ledger_integrity");}
  catch{fail("ledger_integrity");}
  return validate(value);
}
const sharingErrors = ["EPERM", "EACCES", "EBUSY"];
const retryClock = new Int32Array(new SharedArrayBuffer(4));

function retryLedgerIO(operation: () => void, retryable: string[], exhausted = "ledger_io"): void {
  for (let attempt = 1; ; attempt++) {
    try {
      operation();
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "";
      if (!retryable.includes(code)) fail("ledger_io");
      if (attempt === 20) fail(exhausted);
      Atomics.wait(retryClock, 0, 0, Math.min(100, attempt * 10));
    }
  }
}
function replace(path:string,ledger:SpendLedger){
  const target=resolve(path),temporary=`${target}.${randomUUID()}.tmp`;
  try{
    writeFileSync(temporary,JSON.stringify(seal(validate(ledger)))+"\n",{flag:"wx",mode:0o600});
    const fd=openSync(temporary,"r+");try{fsyncSync(fd);}finally{closeSync(fd);}
    retryLedgerIO(() => renameSync(temporary,target), sharingErrors);
  }catch(error){
    if (error instanceof SpendError) throw error;
    fail("ledger_io");
  }finally{try{unlinkSync(temporary);}catch{}}
}
function transaction<T>(path:string,change:(ledger:SpendLedger)=>T):T {
  const lock=`${resolve(path)}.lock`;
  // Windows answers "access denied" while another process is still removing the lock: that is contention, not a broken disk.
  retryLedgerIO(() => mkdirSync(lock), ["EEXIST", ...sharingErrors], "ledger_busy");
  try{const ledger=readSpendLedger(path),result=change(ledger);replace(path,ledger);return result;}
  finally{retryLedgerIO(() => rmdirSync(lock), sharingErrors);}
}
/**
 * A stop that survives this process. The marker is a directory beside the ledger: creating it needs neither the ledger's
 * lock nor a ledger write, which may be exactly what failed. It is never removed here; a person must examine the ledger.
 * Only the owner may stop a 2.0.0 ledger. Returns false when neither the marker nor the ledger could record the stop.
 */
const haltPath=(path:string)=>`${resolve(path)}.halted`;
const spendable=(path:string,ledger:SpendLedger)=>ledger.state==="ACTIVE"&&!existsSync(haltPath(path));
export function haltSpending(path:string,ownerToken:string,code:string):boolean {
  let recorded=false;
  try{mkdirSync(haltPath(path));recorded=true;}catch(error){recorded=(error as NodeJS.ErrnoException).code==="EEXIST";}
  if(recorded)try{writeFileSync(`${haltPath(path)}/reason.json`,JSON.stringify({code,at:new Date().toISOString()})+"\n",{flag:"wx"});}catch{/* the marker itself is the stop */}
  try{transaction(path,ledger=>{if(ledger.schemaVersion!==SPEND_LEDGER_V2||ledger.owner?.token!==ownerToken)fail("not_owner");ledger.state="POISONED";});recorded=true;}catch{/* the marker holds */}
  return recorded;
}
/** Every ledger step of an owned run goes through here, so an accounting failure is marked before any caller can swallow it. */
function guarded<T>(path:string,ownerToken:string|undefined,step:()=>T):T {
  try{return step();}
  catch(error){
    const code=error instanceof SpendError?error.message.slice("factory_spend_".length):"ledger_io";
    if(!ownerToken||(error instanceof SpendError&&(error.haltCode||!integrityFailures.includes(code))))throw error;
    haltSpending(path,ownerToken,code);
    throw new SpendError(`factory_spend_${code}`,code);
  }
}
/** Explicit preparation only. A live job never initializes, resets or expands its approved allocation file. */
export function initializeSpendLedger(path:string,input:{approvalId:string;capUsd:number;validOn:string;timeZone:"America/New_York";allocations:AllocationInput[];
  /** Present: a 2.0.0 ledger. maxCalls per allocation defaults to the general 30; the caller must hold authority for more. */
  policy?:{callTimeoutMs?:number}}):void {
  const {policy}=input,allocations:Record<string,unknown>={};
  for(const allocation of input.allocations){
    if(Object.hasOwn(allocations,allocation.requestId))fail("duplicate_allocation");
    const {maxUsd,maxCalls,...pins}=allocation;
    if(!policy&&maxCalls!==undefined)fail("policy_required");
    allocations[allocation.requestId]={...pins,...(policy?{maxCalls:maxCalls??GENERAL_CALL_CEILING}:{}),maxMicros:toMicros(maxUsd),status:"AVAILABLE"};
  }
  const version=policy?{schemaVersion:SPEND_LEDGER_V2,callTimeoutMs:policy.callTimeoutMs??DEFAULT_CALL_TIMEOUT_MS,owner:null}:{schemaVersion:"factory-spend-ledger/1.0.0"};
  const ledger=seal(validate({...version,approvalId:input.approvalId,capMicros:toMicros(input.capUsd),validOn:input.validOn,timeZone:input.timeZone,pricesHash,state:"ACTIVE",allocations,calls:{},hash:"0".repeat(64)}));
  mkdirSync(dirname(resolve(path)),{recursive:true});
  writeFileSync(path,JSON.stringify(ledger)+"\n",{flag:"wx",mode:0o600});
  const fd=openSync(path,"r+");try{fsyncSync(fd);}finally{closeSync(fd);}
}
const processGone=(pid:number)=>{try{process.kill(pid,0);return false;}catch(error){return (error as NodeJS.ErrnoException).code==="ESRCH";}};
const requireV2=(ledger:SpendLedger):LedgerV2=>ledger.schemaVersion===SPEND_LEDGER_V2?ledger:fail("ledger_version_unsupported");
/**
 * One process may spend from a 2.0.0 ledger at a time. The owner is stored in the ledger and changed under its file lock,
 * so two restarts cannot both take over. Takeover happens only when the owner ran on this host and its process is gone;
 * otherwise a person must decide. Calls left RESERVED by an ended run may have been billed: their orders are quarantined.
 */
export function acquireSpendOwnership(path:string):{token:string;quarantined:string[]} {
  return transaction(path,value=>{
    const ledger=requireV2(value);
    if(!spendable(path,ledger))fail("ledger_poisoned");
    if(ledger.owner&&!(ledger.owner.host===hostname()&&processGone(ledger.owner.pid)))fail("ledger_owned");
    const quarantined=new Set<string>();
    for(const call of Object.values(ledger.calls))if(call.status==="RESERVED"){
      call.status="UNKNOWN";call.failureCode="orphaned_by_restart";
      ledger.allocations[call.requestId].status="QUARANTINED";quarantined.add(call.requestId);
    }
    const token=randomUUID();ledger.owner={token,pid:process.pid,host:hostname()};
    return {token,quarantined:[...quarantined]};
  });
}
export function releaseSpendOwnership(path:string,token:string):void {
  guarded(path,token,()=>transaction(path,value=>{const ledger=requireV2(value);if(ledger.owner?.token!==token)fail("not_owner");ledger.owner=null;}));
}
/** A person records what the provider actually billed for an UNKNOWN call. The order ends STOPPED: it is never replayed. */
export function reconcileSpendCall(path:string,input:{callId:string;actualMicros:number;evidenceHash:string;reconciledBy:string}):void {
  transaction(path,value=>{
    const ledger=requireV2(value),call=Object.hasOwn(ledger.calls,input.callId)?ledger.calls[input.callId]:null;
    if(!call||call.status!=="UNKNOWN")return fail("reconcile_not_unknown");
    if(input.actualMicros>call.reservedMicros)fail("reconcile_exceeds_reservation");
    call.status="SETTLED";call.actualMicros=input.actualMicros;
    call.reconciliation={evidenceHash:input.evidenceHash,reconciledBy:input.reconciledBy,at:new Date().toISOString()};
    if(!Object.values(ledger.calls).some(c=>c.requestId===call.requestId&&c.status==="UNKNOWN"))ledger.allocations[call.requestId].status="STOPPED";
  });
}
function estimate(options:RouterOptions & {provider:unknown}) {
  if(!isPinnedProvider(options.provider))fail("model_unregistered");
  const provider=options.provider,config=PINNED_MODELS[provider];
  if(options.modelOverride && options.modelOverride!==config.model)fail("model_unregistered");
  const maximum=options.maxTokens??512;
  if(!Number.isInteger(maximum)||maximum<1||maximum>outputTokenCeiling(options.aiUsage?.promptKey)||!Array.isArray(options.messages)||!options.messages.length||options.messages.length>100)fail("request_bounds_invalid");
  let inputBound=1024+16*options.messages.length;
  for(const message of options.messages){if(typeof message.content!=="string")fail("request_bounds_invalid");inputBound+=Buffer.byteLength(message.content,"utf8");}
  // An enforced format may be billed as input, so it is reserved for like any other text.
  if(options.responseSchema)inputBound+=Buffer.byteLength(JSON.stringify(options.responseSchema),"utf8");
  return {provider,model:config.model,inputBound,outputBound:maximum,reservedMicros:Math.ceil(inputBound*config.input+maximum*config.output),requestHash:digest(options)};
}
/** Injected transport wraps the existing model executor, never another factory or a fallback provider. */
export function createSpendStoppedCompletion(input:{ledgerPath:string;requestId:string;orderId:string;sourceCommit:string;requestHash:string;
  /**
   * Same argument order as completePinned, so passing that function directly is safe: the ledger never supplies a network.
   * timeoutMs: the transport must abort its own request by then, without retrying.
   */
  complete:(options:RouterOptions & {provider:keyof typeof PINNED_MODELS},network:undefined,call:{timeoutMs:number})=>Promise<PinnedReply>;
  /** 1.0.0 ledgers only; a 2.0.0 ledger holds its own deadline. */
  timeoutMs?:number;
  /** Required for a 2.0.0 ledger: from acquireSpendOwnership. */
  ownerToken?:string}) {
  const assertOwner=(ledger:SpendLedger)=>{if(ledger.schemaVersion===SPEND_LEDGER_V2&&(!input.ownerToken||ledger.owner?.token!==input.ownerToken))fail("not_owner");};
  const guard=<T>(step:()=>T)=>guarded(input.ledgerPath,input.ownerToken,step);
  const {timeoutMs,abortMs}=guard(()=>transaction(input.ledgerPath,ledger=>{
    if(ledger.schemaVersion===SPEND_LEDGER_V2&&input.timeoutMs!==undefined)fail("timeout_invalid");
    const limit=ledger.schemaVersion===SPEND_LEDGER_V2?ledger.callTimeoutMs:input.timeoutMs??DEFAULT_CALL_TIMEOUT_MS;
    if(!Number.isInteger(limit)||limit<1||limit>(ledger.schemaVersion===SPEND_LEDGER_V2?MAX_CALL_TIMEOUT_MS:DEFAULT_CALL_TIMEOUT_MS))fail("timeout_invalid");
    assertOwner(ledger);
    if(!spendable(input.ledgerPath,ledger))fail("ledger_poisoned");
    if(day(ledger)!==ledger.validOn)fail("authorization_expired");
    const allocation=ledger.allocations[input.requestId];if(!allocation)fail("allocation_missing");
    if(allocation.orderId!==input.orderId||allocation.sourceCommit!==input.sourceCommit||allocation.requestHash!==input.requestHash)fail("allocation_pin_mismatch");
    if(allocation.status!=="AVAILABLE")fail("allocation_already_claimed");
    allocation.status="CLAIMED";
    return {timeoutMs:limit,abortMs:ledger.schemaVersion===SPEND_LEDGER_V2?abortMsFor(limit):limit};
  }));
  let sequence=0,stopped=false;
  const complete:ModelComplete=async options=>{
    if(stopped)fail("stopped");
    let bound:ReturnType<typeof estimate>;
    try{bound=estimate(options);}catch(error){stopped=true;throw error;}
    const callId=`${input.requestId}:${++sequence}`;
    let reserved: string | null;
    try {
      reserved=guard(()=>transaction(input.ledgerPath,ledger=>{
        assertOwner(ledger);
        const allocation=ledger.allocations[input.requestId];
        if(!spendable(input.ledgerPath,ledger)||allocation.status!=="CLAIMED")fail("stopped");
        if(day(ledger)!==ledger.validOn||day(ledger,timeoutMs)!==ledger.validOn){allocation.status="STOPPED";return "authorization_expired";}
        if(Object.hasOwn(ledger.calls,callId))fail("duplicate_call");
        const calls=Object.values(ledger.calls).filter(call=>call.requestId===input.requestId);
        const callLimit=ledger.schemaVersion===SPEND_LEDGER_V2?ledger.allocations[input.requestId].maxCalls:GENERAL_CALL_CEILING;
        if(calls.length>=callLimit||charged(calls)+bound.reservedMicros>allocation.maxMicros||charged(Object.values(ledger.calls))+bound.reservedMicros>ledger.capMicros){allocation.status="STOPPED";return "budget_exceeded_before_dispatch";}
        ledger.calls[callId]={requestId:input.requestId,provider:bound.provider,model:bound.model,requestHash:bound.requestHash,reservedMicros:bound.reservedMicros,actualMicros:null,status:"RESERVED"};
        return null;
      }));
    } catch (error) {
      stopped = true;
      throw error;
    }
    if(reserved!==null){stopped=true;fail(reserved);}
    let timer:ReturnType<typeof setTimeout>;
    const started=Date.now();
    try{
      const result=await Promise.race([input.complete(options,undefined,{timeoutMs:abortMs}),new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new SpendError("factory_spend_timeout")),timeoutMs);})]);
      if(!matchesPinnedModel(bound.provider,result.model))fail("model_mismatch");
      if(![result.inputTokens,result.outputTokens].every(n=>Number.isInteger(n)&&n>=0))fail("usage_unknown");
      if(result.inputTokens>bound.inputBound||result.outputTokens>bound.outputBound)fail(input.ownerToken?"usage_exceeds_reservation":"usage_unknown");
      const rate=PINNED_MODELS[bound.provider],actualMicros=Math.ceil(result.inputTokens*rate.input+result.outputTokens*rate.output);
      if(actualMicros>bound.reservedMicros)fail("usage_exceeds_reservation");
      transaction(input.ledgerPath,ledger=>{const call=ledger.calls[callId];if(call.status!=="RESERVED")fail("stopped");call.actualMicros=actualMicros;call.status="SETTLED";});
      return {...result,estimatedCostUSD:(result.inputTokens*rate.input+result.outputTokens*rate.output)/1000000,latencyMs:Date.now()-started};
    }catch(error){
      stopped=true;
      const code=error instanceof SpendError?error.message.slice("factory_spend_".length):error instanceof PinnedModelMismatch?"model_mismatch":"provider_failed";
      // Set when every order must stop: the books are wrong, or this order's quarantine could not be written down.
      let halt=input.ownerToken&&integrityFailures.includes(code)?code:null;
      try {
        transaction(input.ledgerPath, ledger => {
          if(ledger.schemaVersion===SPEND_LEDGER_V2){
            const call=ledger.calls[callId];
            // Anything but RESERVED was already decided, for example by a new owner after this process was given up.
            if(call.status==="RESERVED"){
              call.status="UNKNOWN";call.failureCode=failureCodes.includes(code as FailureCode)?code as FailureCode:"ledger_io";
              ledger.allocations[input.requestId].status="QUARANTINED";
            }
            if(halt)ledger.state="POISONED";
            return;
          }
          ledger.state = "POISONED";
          ledger.allocations[input.requestId].status = "UNKNOWN";
          const call = ledger.calls[callId];
          call.status = "UNKNOWN";
          if (error instanceof SpendError && error.message === "factory_spend_ledger_io") {
            call.failureCode = "factory_spend_ledger_io";
          }
        });
      } catch {
        // A persistent write failure leaves the durable reservation outstanding.
        halt??="quarantine_not_recorded";
      }
      if(halt&&input.ownerToken)haltSpending(input.ledgerPath,input.ownerToken,halt);
      throw new SpendError(`factory_spend_${code}`,halt);
    }finally{clearTimeout(timer);}
  };
  return {complete,finish:()=>guard(()=>transaction(input.ledgerPath,ledger=>{
    assertOwner(ledger);
    const allocation=ledger.allocations[input.requestId];
    if(!spendable(input.ledgerPath,ledger)||allocation.status!=="CLAIMED"||Object.values(ledger.calls).some(c=>c.requestId===input.requestId&&c.status!=="SETTLED"))fail("unfinished_or_unknown");
    allocation.status="COMPLETED";
  }))};
}
