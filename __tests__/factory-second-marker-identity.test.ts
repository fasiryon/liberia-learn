/**
 * Atlas Package V2 REVISE P2-1 (ATLAS-PACKAGE-V2-SOURCE-REVIEW-20261113): the second-marker manifest must bind EXACT item
 * identity. `secondMarkerText.includes(itemId)` let "required-id0" or "required-id-unrelated" satisfy "required-id".
 * The first block is Atlas's prepared probe (artifacts/atlas-security-review-20261111/factory-v2-manifest-probe.test.ts),
 * copied verbatim except for import aliases. The second block pins the structured manifest built from the protected
 * marking specs (exact itemId + itemVersion against the form) and the teacher-guide text rendered from it.
 */
import { describe, expect, it } from "vitest";
import { sealBlueprint } from "@/lib/content-factory/v2/blueprint";
import { renderSecondMarkerSection, secondMarkerManifest } from "@/lib/content-factory/v2/packageCheck";
import { contractCompletePlan } from "./fixtures/factory/contractCompletePlan";
import { contractCompletePackage, g4Base } from "./fixtures/factory/contractCompletePackage";

function plan(){const p=contractCompletePlan(g4Base());const{contentHash,...body}=p;return sealBlueprint({...body,packageRequirements:{
 sourceSpec:body.sources[0],generationState:'SPEC_ONLY',demoOnly:true,humanApproved:false,mode:'TRADITIONAL_45',durationMinutes:45,
 phases:[{phase:'TEACH',minutes:45,what:'fixture pacing'}],answerValidation:{keyedItemsMin:1,solverFamilyMustDifferFromAuthor:true},
 assessments:[{id:'homework',resourceId:body.resources.find(r=>r.kind==='HOMEWORK')!.id,items:4,keyRequired:true,rubricRequired:true,
 onlineScoring:true,teacherObservationOnly:false,secondMarkerRequired:true,tolerancePoints:1}],safety:[],misconceptions:[],integrationRequirements:{},standardsStatus:'UNREVIEWED_NOT_CLAIMED'} as never});}
describe('Atlas exact second-marker manifest identity',()=>{
 for(const suffix of ['', '0', '-unrelated'])it(suffix?'refuses a different item whose id merely contains the required id: '+suffix:'preserves legitimate exact manifest entry',async()=>{
  const b=plan(),item=b.resources.find(r=>r.kind==='HOMEWORK')!.id+'-reasoning-item-1';
  const result=await contractCompletePackage(b,{
   editAssessment:(kind,items,specs)=>({items,specs:kind==='HOMEWORK'?specs.map(s=>s.key.kind==='RUBRIC'?{...s,marking:{secondMarker:'REQUIRED_QUALIFIED_HUMAN',autoPublish:false,tolerancePoints:1}}:s):specs}),
   editDocument:(kind,sections)=>kind==='TEACHER_GUIDE'?[...sections,{heading:'Second marker',text:'A second qualified teacher independently marks only item '+item+suffix+'. Differences above tolerance require reconciliation.'}]:sections,
  });
  if(suffix)expect(result.check.problems).toContain('second_marker_manifest_missing:'+item);
  else expect(result.check.problems).toEqual([]);
 });
});

describe("structured manifest from the protected marking specs, and guide text rendered from it", () => {
  const flagAll = { editAssessment: (kind: string, items: never[], specs: { key: { kind: string } }[]) => ({ items, specs: kind === "HOMEWORK"
    ? specs.map((s) => s.key.kind === "RUBRIC" ? { ...s, marking: { secondMarker: "REQUIRED_QUALIFIED_HUMAN", autoPublish: false, tolerancePoints: 1 } } : s) : specs }) };
  it("lists exactly the flagged human-scored items with their exact form version and tolerance", async () => {
    const b = plan();
    const base = await contractCompletePackage(b, flagAll as never);
    const manifest = secondMarkerManifest(base.artifacts);
    const hw = b.resources.find((r) => r.kind === "HOMEWORK")!.id;
    expect(manifest.length).toBeGreaterThan(0);
    for (const m of manifest) {
      expect(m.itemId.startsWith(hw)).toBe(true);
      expect(m).toEqual({ resourceId: hw, itemId: m.itemId, itemVersion: "1.0.0", tolerancePoints: 1 });
    }
  });
  it("the rendered section satisfies the check; the same section with one item renamed by a suffix does not", async () => {
    const b = plan();
    const manifest = secondMarkerManifest((await contractCompletePackage(b, flagAll as never)).artifacts);
    const rendered = renderSecondMarkerSection(manifest);
    expect(rendered.heading).toBe("Second marker");
    for (const m of manifest) expect(rendered.text).toContain(`${m.itemId} (version ${m.itemVersion})`);
    const ok = await contractCompletePackage(b, { ...flagAll, editDocument: (k: string, s: { heading: string; text: string }[]) => k === "TEACHER_GUIDE" ? [...s, rendered] : s } as never);
    expect(ok.check.problems).toEqual([]);
    const first = manifest[0].itemId;
    const tampered = { heading: rendered.heading, text: rendered.text.split(first).join(`${first}-other`) };
    const bad = await contractCompletePackage(b, { ...flagAll, editDocument: (k: string, s: { heading: string; text: string }[]) => k === "TEACHER_GUIDE" ? [...s, tampered] : s } as never);
    expect(bad.check.problems).toContain(`second_marker_manifest_missing:${first}`);
  });
});
