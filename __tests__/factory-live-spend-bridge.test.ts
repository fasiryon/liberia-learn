import { PINNED_MODELS } from "@/lib/ai/pinnedCompletion";
import * as fs from "node:fs";
import * as path from "node:path";
import * as crypto from "node:crypto";
import {readFileSync} from "node:fs";
import {afterEach,describe,expect,it,vi} from "vitest";
import ts from "typescript";
import {buildFactoryLiveSpendBridge} from "@/scripts/content-factory-v4/liveSpendBridge";
import * as spendStop from "@/lib/content-factory/v2/spendStop";
import {canonicalizeJson} from "@/lib/curriculum/provenance/hash";
const base="__tests__/fixtures/factory-live-base/";
const input={entry:readFileSync(base+"entry.ts","utf8"),workflow:readFileSync(base+"factory-live.yml","utf8"),allocations:readFileSync(base+"allocations.json","utf8"),spendStop:readFileSync("lib/content-factory/v2/spendStop.ts","utf8")};
const currentBase="__tests__/fixtures/factory-live-current/";
const current={entry:readFileSync(currentBase+"entry.mts","utf8"),workflow:readFileSync(currentBase+"factory-live.yml","utf8"),allocations:readFileSync(currentBase+"allocations.json","utf8"),spendStop:input.spendStop};
const adoptedBase="__tests__/fixtures/factory-live-adopted/";
const adopted={entry:readFileSync(adoptedBase+"entry.ts","utf8"),workflow:readFileSync(adoptedBase+"factory-live.yml","utf8"),allocations:readFileSync(adoptedBase+"allocations.json","utf8"),spendStop:readFileSync(adoptedBase+"spend-stop.ts","utf8")};
describe("existing private factory-live workflow spending bridge",()=>{
  it("keeps CoS allocations as the sole aggregate authority and preserves factory-live environment/key scope",()=>{
    const output=buildFactoryLiveSpendBridge(input);
    expect(output.allocations).toBe(input.allocations);
    expect(output.workflow).toContain("environment: factory-live");
    expect(output.workflow).not.toContain("secrets.XAI_API_KEY");
    for(const name of ["ANTHROPIC_API_KEY","OPENAI_API_KEY","GROQ_API_KEY"])expect(output.workflow).toContain(`secrets.${name}`);
    expect(output.workflow).toContain("cancel-in-progress: false");
    expect(output.workflow).toContain('refs/heads/allocation/$id');
  });
  it("adds only an allocation-bound call journal to the existing accepted executor invocation",()=>{
    const output=buildFactoryLiveSpendBridge(input);
    expect(output.entry).toContain("runModelFactory");expect(output.entry).toContain("completePinned");
    expect(output.entry).toContain("createSpendStoppedCompletion");expect(output.entry).toContain("spending.finish()");
    expect(output.entry).toContain("capUsd: plan.budget_usd");
    expect(output.entry).toContain("upstream.validOn");
    expect(output.spendStop).toBe(input.spendStop);
    const compiled=ts.transpileModule(output.entry,{reportDiagnostics:true,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}});
    expect((compiled.diagnostics??[]).filter(d=>d.category===ts.DiagnosticCategory.Error)).toEqual([]);
  });
  it("wires the same helper and immutable allocation metadata into mock and live processes",()=>{
    const output=buildFactoryLiveSpendBridge(input);
    expect(output.workflow.split("{entry,spend-stop}.ts").length-1).toBe(2);
    expect(output.workflow.split('allocations.json .factory-live/allocations.json').length-1).toBe(2);
    expect(output.workflow).toContain(".factory-live/spend-stop.ts");
  });
  it("refuses a changed workflow baseline rather than silently editing another reviewed control",()=>{
    expect(()=>buildFactoryLiveSpendBridge({...input,workflow:input.workflow.replace("environment: factory-live","environment: wrong-environment")})).toThrow(/baseline/);
  });
});

const temporary: string[]=[];
afterEach(()=>{vi.useRealTimers();for(const directory of temporary.splice(0)){
  if(!directory.startsWith(path.resolve(process.cwd(),".bridge-test-")))throw Error("unsafe cleanup");
  fs.rmSync(directory,{recursive:true,force:true});
}});
async function execute(mode:"mock"|"live",options:{date?:string;allocation?:string;budget?:number;sha?:string;bridge?:typeof input;revision?:"V1"|"CURRENT";entry?:string}={}){
  vi.useFakeTimers();vi.setSystemTime(new Date(options.date??"2026-11-08T12:00:00Z"));
  const directory=fs.mkdtempSync(path.resolve(process.cwd(),".bridge-test-"));temporary.push(directory);
  const out=path.join(directory,"output"),planPath=path.join(directory,"plan.json");
  const plan={mode,sha:options.sha??"d8cb8036b9653897dab9a780de81f59fd2a1d7d3",allocation_id:options.allocation??"LIVE1-A",
    request:"synthetic.json",order_id:"GO-G04-P1-MATH-U1",providers:{author:"anthropic",evaluate:"openai",critique:"groq"},
    budget_usd:options.budget??1,max_calls:30,max_output_tokens:1000,out,secrets:[],expires_at_utc:"2026-11-17T05:00:00Z"};
  fs.writeFileSync(planPath,JSON.stringify(plan));fs.writeFileSync(path.join(directory,"allocations.json"),(options.bridge??input).allocations);
  const transport=vi.fn(async()=>({content:"synthetic",model:PINNED_MODELS.anthropic.model,tier:"smart",inputTokens:10,outputTokens:10,estimatedCostUSD:0.00012}));
  const runModelFactory=vi.fn(async({complete})=>({receipts:[await complete({provider:"anthropic",maxTokens:1000,messages:[{role:"user",content:"synthetic"}]})]}));
  const modules:Record<string,unknown>={fs,path,"node:crypto":crypto,"./spend-stop":spendStop,
    "@/lib/ai/pinnedCompletion":{completePinned:transport},"@/lib/curriculum/provenance/hash":{canonicalizeJson},
    "@/lib/content-factory/v2/modelExecutors":{runModelFactory},"@/lib/content-factory/v4/generation":{referenceBlueprint:(v:unknown)=>v},
    "@/lib/content-factory/v4/primaryMath/batch":{PRIMARY_MATH_RECIPES:[{spec:{orderId:plan.order_id}}]},
    "@/lib/content-factory/v4/support/lessonAuthor":{supportLesson:(v:unknown)=>v}};
  let entry=options.entry??buildFactoryLiveSpendBridge(options.bridge??input,options.revision??"V1").entry;
  // Await the exact existing async main in the test harness, rather than racing its production fire-and-catch invocation.
  if(options.entry){const index=entry.lastIndexOf("\nmain().catch(");if(index<0)throw Error("expected_async_main_fixture");entry=entry.slice(0,index)+"\nawait main();";}
  const compiled=ts.transpileModule(entry,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText;
  const evaluate=new Function("require","process","exports",`return (async()=>{${compiled}\n})()`);
  const result=evaluate((name:string)=>{if(!(name in modules))throw Error("unmocked dependency:"+name);return modules[name];},
    {argv:["node","entry",planPath],env:{},exit:(code:number)=>{throw Error("exit:"+code);}},{});
  return {result,transport,runModelFactory,out};
}
describe("generated entry with deterministic transport only",()=>{
  it("executes the existing factory through the durable journal and records its hash",async()=>{
    const run=await execute("mock");await run.result;
    expect(run.transport).toHaveBeenCalledTimes(1);expect(run.runModelFactory).toHaveBeenCalledTimes(1);
    const ledger=spendStop.readSpendLedger(path.join(run.out,"spending-stop.json"));
    expect(Object.values(ledger.allocations)[0].status).toBe("COMPLETED");
    expect(JSON.parse(fs.readFileSync(path.join(run.out,"summary.json"),"utf8")).spendingJournalHash).toBe(ledger.hash);
  });
  it("refuses the expired November 6 grant before any executor or transport call",async()=>{
    const run=await execute("live");await expect(run.result).rejects.toThrow(/authorization_expired/);
    expect(run.transport).not.toHaveBeenCalled();expect(run.runModelFactory).not.toHaveBeenCalled();
  });
  it.each([{allocation:"LIVE1-B"},{budget:11},{sha:"f".repeat(40)}])("refuses blocked, enlarged or unaccepted allocations: %j",async(options)=>{
    const run=await execute("live",{date:"2026-11-06T12:00:00Z",...options});
    await expect(run.result).rejects.toThrow(/allocation_refused/);expect(run.transport).not.toHaveBeenCalled();
    expect(run.runModelFactory).not.toHaveBeenCalled();
  });
});
describe("corrected CoS harness spending adapter",()=>{
  it("preserves the ESM startup repair and every other workflow byte except helper copy/hash wiring",()=>{
    const output=buildFactoryLiveSpendBridge(current,"CURRENT");
    expect(output.allocations).toBe(current.allocations);
    const restored=output.workflow.replace("cp ../wf/.github/validation/factory-live/{entry.mts,spend-stop.ts} .factory-live/; cp ../wf/.github/validation/factory-live/allocations.json .factory-live/allocations.json",
      "cp ../wf/.github/validation/factory-live/entry.mts .factory-live/entry.mts")
      .replace("sha256sum .factory-live/entry.mts .factory-live/spend-stop.ts .factory-live/allocations.json | tee","sha256sum .factory-live/entry.mts | tee");
    expect(restored).toBe(current.workflow);
    expect(output.entry).toContain('outcome: "PROOF_SEALED"');expect(output.entry).toContain("factoryStatus: proof.result?.status");
    expect(output.entry).toContain('clock >= Date.parse(plan.expires_at_utc)');
    expect(output.workflow).toContain('group: factory-live-${{ inputs.request }}');
  });
  it("settles a synthetic transport call within LIVE-2 without changing its allocation metadata",async()=>{
    const run=await execute("live",{bridge:current,revision:"CURRENT",allocation:"LIVE2-A",date:"2026-11-10T12:00:00Z"});await run.result;
    expect(run.transport).toHaveBeenCalledTimes(1);
    const ledger=spendStop.readSpendLedger(path.join(run.out,"spending-stop.json"));
    expect(ledger.validOn).toBe("2026-11-10");expect(ledger.capMicros).toBe(1000000);
    expect(JSON.parse(fs.readFileSync(path.join(run.out,"summary.json"),"utf8")).outcome).toBe("PROOF_SEALED");
  });
  it.each([{allocation:"LIVE2-A",date:"2026-11-08T12:00:00Z"},{allocation:"LIVE2-B",date:"2026-11-10T12:00:00Z"},{allocation:"LIVE2-RESERVE",date:"2026-11-10T12:00:00Z"}])("refuses pre-window, blocked and held allocations: %j",async(options)=>{
    const run=await execute("live",{bridge:current,revision:"CURRENT",...options});await expect(run.result).rejects.toThrow(/allocation_refused/);
    expect(run.transport).not.toHaveBeenCalled();expect(run.runModelFactory).not.toHaveBeenCalled();
  });
});
describe("CoS adopted spending stop on corrected async-main harness",()=>{
  it("retains the accepted stop exactly apart from line endings and preserves existing wiring",()=>{
    expect(adopted.spendStop.replace(/\r\n/g,"\n").trim()).toBe(input.spendStop.replace(/\r\n/g,"\n").trim());
    expect(adopted.entry).toContain("async function main()");expect(adopted.entry).toContain("main().catch(");
    expect(adopted.workflow).toContain('"$NODE_BIN" node_modules/tsx/dist/cli.mjs .factory-live/entry.ts');
    expect(adopted.workflow).toContain("sha256sum .factory-live/entry.ts .factory-live/spend-stop.ts .factory-live/allocations.json");
  });
  it("uses only a synthetic transport to settle the adopted allocation and preserve proof status",async()=>{
    const run=await execute("live",{entry:adopted.entry,bridge:adopted,allocation:"LIVE2-A",date:"2026-11-10T12:00:00Z"});await run.result;
    expect(run.transport).toHaveBeenCalledTimes(1);
    const summary=JSON.parse(fs.readFileSync(path.join(run.out,"summary.json"),"utf8"));
    expect(summary.outcome).toBe("PROOF_SEALED");expect(summary.actualSpendUsd).toBe(0.00012);
    expect(summary.spendingJournalHash).toBe(spendStop.readSpendLedger(path.join(run.out,"spending-stop.json")).hash);
  });
  it.each([{date:"2026-11-08T12:00:00Z",allocation:"LIVE2-A"},{date:"2026-11-10T12:00:00Z",allocation:"LIVE2-B"}])("refuses before provider dispatch for %j",async(options)=>{
    const run=await execute("live",{entry:adopted.entry,bridge:adopted,...options});await expect(run.result).rejects.toThrow("exit:6");
    expect(run.transport).not.toHaveBeenCalled();expect(run.runModelFactory).not.toHaveBeenCalled();
  });
});
