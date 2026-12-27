import { PINNED_MODELS } from "@/lib/ai/pinnedCompletion";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from "node:fs";
import {resolve,join} from "node:path";
import {initializeSpendLedger,createSpendStoppedCompletion,readSpendLedger} from "@/lib/content-factory/v2/spendStop";
const pin={sourceCommit:"a".repeat(40),requestHash:"b".repeat(64)};
const input={provider:"anthropic" as const,maxTokens:1000,messages:[{role:"user" as const,content:"Synthetic offline budget fixture"}]};
let directory:string,path:string;
beforeEach(()=>{vi.useFakeTimers();vi.setSystemTime(new Date("2026-11-06T12:00:00Z"));directory=mkdtempSync(resolve(process.cwd(),".spend-stop-test-"));path=join(directory,"ledger.json");});
afterEach(()=>{vi.useRealTimers();if(!resolve(directory).startsWith(resolve(process.cwd(),".spend-stop-test-")))throw Error("unsafe test cleanup");rmSync(directory,{recursive:true,force:true});});
function initialize(maxUsd=1){initializeSpendLedger(path,{approvalId:"LIVE-1-TEST",capUsd:50,validOn:"2026-11-06",timeZone:"America/New_York",allocations:[
  {requestId:"pilot-a",orderId:"GO-G04-P1-MATH-U1",maxUsd,...pin},{requestId:"pilot-b",orderId:"GO-G09-SCIENCE-U1-T",maxUsd,...pin}]});}
const result={content:"synthetic response",model:PINNED_MODELS.anthropic.model as string,tier:"smart" as const,inputTokens:10,outputTokens:10,estimatedCostUSD:0.00018};
function guard(complete=vi.fn(async()=>result),requestId="pilot-a",timeoutMs=1000){return createSpendStoppedCompletion({ledgerPath:path,requestId,orderId:requestId==="pilot-a"?"GO-G04-P1-MATH-U1":"GO-G09-SCIENCE-U1-T",...pin,complete,timeoutMs});}
describe("fixed-allocation factory spending stop",()=>{
  it("refuses allocations above the aggregate $50 cap and refuses ledger reset",()=>{
    expect(()=>initialize(26)).toThrow(/cap/);initialize(25);expect(()=>initialize(25)).toThrow();
    expect(readSpendLedger(path).capMicros).toBe(50000000);
  });
  it("refuses the maximum next-call reservation before dispatch when it would exceed the allocation",async()=>{
    initialize(0.01);const complete=vi.fn(async()=>result),run=guard(complete);
    await expect(run.complete(input)).rejects.toThrow(/budget/);expect(complete).not.toHaveBeenCalled();
    await expect(run.complete({...input,maxTokens:1})).rejects.toThrow();expect(complete).not.toHaveBeenCalled();
  });
  it("reserves for the text of an enforced format before the call, like any other input",async()=>{
    const reserved=async(extra:object)=>{const run=guard();await run.complete({...input,...extra});return Object.values(readSpendLedger(path).calls)[0].reservedMicros;};
    initialize();const plain=await reserved({});rmSync(path,{force:true});initialize();
    const responseSchema={name:"x",schema:{type:"object",description:"d".repeat(10_000)}};
    const extraMicros=Buffer.byteLength(JSON.stringify(responseSchema),"utf8")*PINNED_MODELS.anthropic.input;
    expect(Math.abs(await reserved({responseSchema})-plain-extraMicros)).toBeLessThanOrEqual(1);
  });
  it("keeps two pilot orders in non-overlapping durable allocations and refuses duplicate/resumed claims",async()=>{
    initialize();const a=guard();await a.complete(input);a.finish();
    expect(()=>guard()).toThrow(/claimed/);
    const b=guard(vi.fn(async()=>({...result,model:PINNED_MODELS.openai.model})),"pilot-b");
    const response=await b.complete({...input,provider:"openai"});b.finish();
    expect(response.estimatedCostUSD).toBe((10*0.1+10*0.5)/1000000);
    expect(Object.values(readSpendLedger(path).allocations).every(a=>a.status==="COMPLETED")).toBe(true);
  });
  it("bounds concurrent calls before either provider response returns",async()=>{
    initialize(0.015);let release:(value:typeof result)=>void;
    const complete=vi.fn(()=>new Promise<typeof result>(resolve=>{release=resolve;})),run=guard(complete);
    const first=run.complete(input);const second=run.complete(input);
    await expect(second).rejects.toThrow(/budget/);expect(complete).toHaveBeenCalledTimes(1);
    release!(result);await first;
  });
  it("poisons unknown usage/provider failures and stores no raw provider errors",async()=>{
    initialize();const complete=vi.fn(async()=>{throw Error("SYNTHETIC_SECRET_MUST_NEVER_BE_RECORDED");}),run=guard(complete);
    await expect(run.complete(input)).rejects.toThrow("factory_spend_provider_failed");
    expect(readFileSync(path,"utf8")).not.toContain("SYNTHETIC_SECRET");
    expect(readSpendLedger(path).state).toBe("POISONED");
    await expect(run.complete(input)).rejects.toThrow();expect(complete).toHaveBeenCalledTimes(1);
    expect(()=>guard(undefined,"pilot-b")).toThrow(/poisoned/);
  });
  it("refuses unknown prices before dispatch and wrong returned models before accepting usage",async()=>{
    initialize();const complete=vi.fn(async()=>({...result,model:"wrong-family"})),run=guard(complete);
    await expect(run.complete({...input,modelOverride:"unregistered"})).rejects.toThrow(/model/);expect(complete).not.toHaveBeenCalled();
    const other=guard(complete,"pilot-b");await expect(other.complete(input)).rejects.toThrow(/model/);
    expect(readSpendLedger(path).state).toBe("POISONED");
  });
  it("retains a reservation and stops further calls after a forced timeout",async()=>{
    vi.useFakeTimers();initialize();const complete=vi.fn(()=>new Promise<typeof result>(()=>undefined)),run=guard(complete,"pilot-a",10);
    const waiting=expect(run.complete(input)).rejects.toThrow(/timeout/);await vi.advanceTimersByTimeAsync(11);await waiting;
    await expect(run.complete(input)).rejects.toThrow();expect(complete).toHaveBeenCalledTimes(1);
    const ledger=readSpendLedger(path);expect(ledger.state).toBe("POISONED");expect(Object.values(ledger.calls)[0].status).toBe("UNKNOWN");
  });
  it("fails closed on a corrupt ledger without any provider call",()=>{
    initialize();writeFileSync(path,readFileSync(path,"utf8").replace('50000000','50000001'));expect(()=>guard()).toThrow(/integrity/);
  });
  it("stops before dispatch when the authorization day expires after the allocation is claimed",async()=>{
    initialize();const complete=vi.fn(async()=>result),run=guard(complete);
    vi.setSystemTime(new Date("2026-11-07T05:00:00Z"));
    await expect(run.complete(input)).rejects.toThrow(/authorization_expired/);expect(complete).not.toHaveBeenCalled();
  });
});
