/**
 * The third paid lesson run (2026-12-25) lost both drafts to one label, CONCRETE_TO_PICTORIAL_ABSTRACT. The provider now
 * enforces our labels and block types while it writes, a refused label comes back with the labels allowed there, and the
 * owner's practice budget buys the lesson step only.
 */
import { describe, expect, it, vi } from "vitest";
import Ajv from "ajv";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { initializeSpendLedger } from "@/lib/content-factory/v2/spendStop";
import { allowedValues, enforceable, enforcedLessonFormat, withoutNulls } from "@/lib/curriculum/v2/enforcedFormat";
import { generateCurriculumLessonV2 } from "@/lib/curriculum/v2/pipeline";
import { completePinned, PINNED_MODELS } from "@/lib/ai/pinnedCompletion";
import { buildGovernedOrder } from "@/lib/content-factory/v2/governedOrder";
import { FACTORY_ROLES } from "@/lib/content-factory/v2/blueprint";
import { replayModelProof, RUN_TIME_LIMIT_MS, runModelFactory } from "@/lib/content-factory/v2/modelExecutors";
import { checkLiveAllocation, createLiveCompletion, parseLiveArguments, replyJournalPath } from "../scripts/content-factory-v4/liveRunCli";
import { ar1ReferenceLessonCandidate } from "./fixtures/factory/reference/ar1ReferenceLesson";

type Node = Record<string, any>;
const context = { grade: 4, subject: "MATH", sourceBindingHash: "a".repeat(64), brief: { grade: 4, subject: "MATH" } } as never;
const request = async (extra: Record<string, unknown> = {}) => {
  let sent: Node = {};
  await generateCurriculumLessonV2({ context, assembly: "CANDIDATE_ONLY", enforceFormat: true, ...extra, complete: async (options) => { sent = options; return { content: "{}", model: "m" }; } } as never);
  const text = sent.messages[1].content as string;
  return { sent, brief: JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)) as Node };
};
/** Writes null wherever the enforced schema wants a field the lesson leaves out, as the provider would. */
const filled = (value: any, node: Node, root: Node): any => {
  if (node.$ref) return filled(value, root.$defs.block, root);
  if (node.anyOf) {
    if (value === undefined) return null;
    const branch = node.anyOf.find((b: Node) => b.type !== "null" && (!b.properties?.type?.enum || b.properties.type.enum.includes(value?.type)) && (!b.properties?.kind?.enum || b.properties.kind.enum.includes(value?.kind)));
    return branch ? filled(value, branch, root) : value;
  }
  if (node.type === "array") return value.map((v: any) => filled(v, node.items, root));
  if (node.type === "object") return Object.fromEntries(node.required.map((k: string) => [k, filled(value[k], node.properties[k], root)]));
  return value;
};
/** Follows references, so a block counts at the depth where the lesson uses it. Blocks never hold blocks, so this ends. */
const walk = (node: Node, visit: (n: Node, depth: number) => void, depth = 0, defs: Node = node.$defs ?? {}): void => {
  if (node.$ref) return walk(defs[node.$ref.replace("#/$defs/", "")], visit, depth, defs);
  visit(node, depth);
  for (const child of Object.values(node.properties ?? {})) walk(child as Node, visit, depth + 1, defs);
  if (node.items) walk(node.items, visit, depth + 1, defs);
  for (const child of node.anyOf ?? []) walk(child as Node, visit, depth, defs);
};

describe("the provider enforces the lesson's shape", () => {
  it("accepts our own complete lesson, and taking the nulls out gives it back unchanged", async () => {
    const { schema } = (await request()).sent.responseSchema, valid = new Ajv({ allErrors: true }).compile(schema);
    const lesson = JSON.parse(JSON.stringify(ar1ReferenceLessonCandidate())), reply = filled(lesson, schema, schema);
    expect(valid(reply), JSON.stringify(valid.errors?.slice(0, 5))).toBe(true);
    expect(JSON.stringify(reply)).toContain(":null");
    expect(JSON.parse(withoutNulls(JSON.stringify(reply)))).toEqual(lesson);
  });
  it("makes the two slips of the third paid run impossible", async () => {
    const { schema } = (await request()).sent.responseSchema, valid = new Ajv().compile(schema);
    const reply = () => filled(JSON.parse(JSON.stringify(ar1ReferenceLessonCandidate())), schema, schema);
    const label = reply(); label.scenes[0].pedagogy.strategy = "CONCRETE_TO_PICTORIAL_ABSTRACT"; expect(valid(label)).toBe(false);
    const block = reply(); block.scenes.find((s: Node) => s.teaching.blocks.length).teaching.blocks[0].type = "FREE_RESPONSE"; expect(valid(block)).toBe(false);
  });
  it("stays inside the provider's published limits for an enforced format", async () => {
    const { schema } = (await request()).sent.responseSchema;
    let labels = 0, properties = 0, deepest = 0;
    walk(schema, (n, depth) => {
      labels += n.enum?.length ?? 0; properties += Object.keys(n.properties ?? {}).length; deepest = Math.max(deepest, depth);
      if (n.type === "object") { expect(n.additionalProperties).toBe(false); expect(n.required).toEqual(Object.keys(n.properties)); }
      expect(Object.keys(n).filter((k) => !["type", "description", "enum", "anyOf", "$ref", "$defs", "properties", "required", "additionalProperties", "items"].includes(k))).toEqual([]);
    });
    expect(schema.type).toBe("object"); expect(labels).toBeLessThan(1000); expect(properties).toBeLessThan(5000); expect(deepest).toBe(10); // exactly the limit: one more level inside a block would be refused by the provider
  });
  it("is asked for only where it is honoured, and refuses a schema it cannot express", async () => {
    expect((await request({ enforceFormat: false })).sent.responseSchema).toBeUndefined();
    expect(() => enforceable({ type: "object", properties: {}, additionalProperties: true })).toThrow("enforced_format_open_object");
    expect(() => enforceable({ type: "string", not: {} })).toThrow("enforced_format_keyword_unsupported:not");
    expect(enforcedLessonFormat).toBeTypeOf("function");
    expect(withoutNulls("cut off {")).toBe("cut off {");
  });
  it("reaches OpenAI as a strict schema", async () => {
    const bodies: Node[] = [];
    const network = { baseURL: "https://api.openai.com/v1", fetch: vi.fn(async (_url: unknown, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ model: PINNED_MODELS.openai.model, choices: [{ message: { content: "{}" }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { headers: { "content-type": "application/json" } });
    }) };
    const responseSchema = { name: "candidate_lesson", schema: { type: "object" } };
    const base = { provider: "openai" as const, messages: [{ role: "user" as const, content: "x" }], responseFormat: "json" as const };
    await completePinned({ ...base, responseSchema }, network as never, { apiKey: "test" }); await completePinned(base, network as never, { apiKey: "test" });
    expect(bodies.map((b) => b.response_format)).toEqual([{ type: "json_schema", json_schema: { ...responseSchema, strict: true } }, { type: "json_object" }]);
  });
});

describe("a refused label comes back with the labels allowed there", () => {
  it("names our labels, never the refused text", async () => {
    const codes = ["schema_invalid_value@scenes.0.pedagogy.strategy", "block_type_unsupported@scenes.8.teaching.blocks.0", "schema_invalid_type@title"];
    const { brief } = await request({ previousRefusal: codes });
    expect(brief.previousRefusal.allowedValues[codes[0]]).toContain("CONCRETE_PICTORIAL_ABSTRACT");
    expect(brief.previousRefusal.allowedValues[codes[1]]).toContain("FRACTION_MODEL");
    expect(Object.keys(brief.previousRefusal.allowedValues)).toEqual(codes.slice(0, 2));
    expect(allowedValues(["schema_invalid_value@scenes.0.nowhere.x"], brief.candidateSchema, [])).toEqual({});
  });
});

const ORDER = "curriculum/factory-orders/g4-fractions-obj4/order-ret3-ar1.json";
const practise = async (attempts: number, goodFrom: number, tries: object = { lessonPractice: { attempts } }) => {
  const { blueprint } = buildGovernedOrder({ orderPath: ORDER, repositoryCommit: "0".repeat(40), orderBytes: readFileSync(ORDER, "utf8") });
  const roleProviders = Object.fromEntries(FACTORY_ROLES.map((role) => [role, role === "INDEPENDENT_QUALITY_REVIEWER" ? "anthropic" : "openai"])) as never;
  const keys: string[] = [];
  const proof = await runModelFactory({ manifestProvenance: "FIXTURE", refuseIncompleteLesson: true, ...tries, blueprint, roleProviders, critiqueProvider: "anthropic", recordedAt: "2026-12-25T00:00:00.000Z",
    complete: (async (req: Node) => {
      keys.push(req.aiUsage.promptKey);
      const lesson = JSON.parse(JSON.stringify(ar1ReferenceLessonCandidate())); if (keys.length < goodFrom) delete lesson.estimatedMinutes;
      const { schema } = req.responseSchema;
      const content = JSON.stringify(keys.length < goodFrom ? lesson : filled(lesson, schema, schema));
      return { content, model: PINNED_MODELS.openai.model, tier: "smart", inputTokens: 1, outputTokens: 1, estimatedCostUSD: 0, latencyMs: 1 };
    }) as never, budget: { usd: 1, tokens: 6_000_000, calls: 5, maxOutputTokens: 8000, lessonMaxOutputTokens: 16_000 } });
  return { proof, keys };
};
describe("lesson tries in a full run (T1 review, 2026-12-27)", () => {
  it("gives the lesson step the set number of tries, then goes on to the other documents", async () => {
    const { proof, keys } = await practise(0, 4, { lessonAttempts: 4 });
    expect(keys.slice(0, 4)).toEqual(Array(4).fill("curriculum.v2.lesson"));
    expect(keys.length).toBeGreaterThan(4); expect(keys.slice(4)).not.toContain("curriculum.v2.lesson");
    expect(proof.result.artifacts.map((a) => a.payload.kind)).toContain("LESSON");
    await expect(replayModelProof(proof)).resolves.toMatchObject({ proofHash: proof.proofHash });
  });
  it("keeps two tries without the setting, and refuses six or a mix with practice", async () => {
    expect((await practise(0, 99, {})).keys).toHaveLength(2);
    await expect(practise(0, 1, { lessonAttempts: 6 })).rejects.toThrow("factory_");
    await expect(practise(0, 1, { lessonAttempts: 3, lessonPractice: { attempts: 3 } })).rejects.toThrow("factory_");
  });
  it("does not buy the lesson again when a paid reply could not be saved", async () => {
    const ledgerPath = path.join(mkdtempSync(path.join(tmpdir(), "factory-record-")), "l.json"), pins = { orderId: "GO-X", sourceCommit: "a".repeat(40), requestHash: "c".repeat(64) };
    const validOn = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
    initializeSpendLedger(ledgerPath, { approvalId: "TEST", capUsd: 5, validOn, timeZone: "America/New_York", allocations: [{ requestId: "A", ...pins, maxUsd: 5 }] });
    mkdirSync(replyJournalPath(ledgerPath));
    const transport = vi.fn(async () => ({ content: "{}", model: PINNED_MODELS.openai.model, tier: "smart", inputTokens: 1, outputTokens: 1, estimatedCostUSD: 0, latencyMs: 1 }));
    const live = createLiveCompletion({ ledgerPath, requestId: "A", ...pins, transport: transport as never });
    const { blueprint } = buildGovernedOrder({ orderPath: ORDER, repositoryCommit: "0".repeat(40), orderBytes: readFileSync(ORDER, "utf8") });
    const roleProviders = Object.fromEntries(FACTORY_ROLES.map((role) => [role, role === "INDEPENDENT_QUALITY_REVIEWER" ? "anthropic" : "openai"])) as never;
    const proof = await runModelFactory({ manifestProvenance: "FIXTURE", refuseIncompleteLesson: true, lessonAttempts: 4, blueprint, roleProviders, critiqueProvider: "anthropic", recordedAt: "2026-12-27T00:00:00.000Z", complete: live,
      budget: { usd: 5, tokens: 6_000_000, calls: 39, maxOutputTokens: 8000, lessonMaxOutputTokens: 16_000 } });
    expect(proof.result.status).toBe("FAILED"); expect(transport).toHaveBeenCalledTimes(1);
    expect(() => live.finish()).toThrow("factory_live_record_failed");
  });
  it("leaves enough time for every call the order allows", () => {
    expect(RUN_TIME_LIMIT_MS).toBeGreaterThan(39 * 90_000);
  });
});
describe("lesson practice (owner, 2026-12-25)", () => {
  it("tries up to five times, keeps the lesson that passes, and pays for nothing after it", async () => {
    const { proof, keys } = await practise(5, 5);
    expect(keys).toEqual(Array(5).fill("curriculum.v2.lesson"));
    expect(proof.result.artifacts.map((a) => a.payload.kind)).toEqual(["LESSON"]);
    expect(proof.result.status).toBe("FAILED"); expect(proof.liveEligible).toBe(false); // a lesson alone is never a package
    expect(proof.result.events.at(-1)!.error).toContain("factory_lesson_practice_only");
    await expect(replayModelProof(proof)).resolves.toMatchObject({ proofHash: proof.proofHash });
  });
  it("stops after its last try, and refuses more than five", async () => {
    const { proof, keys } = await practise(3, 99);
    expect(keys).toHaveLength(3); expect(proof.result.artifacts).toEqual([]);
    await expect(practise(6, 1)).rejects.toThrow("factory_");
  });
  const row = { id: "p1", orderId: "GO-A", sourceCommit: "a".repeat(40), usd: 0.2, status: "AVAILABLE" };
  const file = (scope?: string) => ({ schemaVersion: "factory-live-allocations/1.0.0", approvalId: "OWNER", capUsd: 1, validFrom: "2026-12-25", validTo: "2026-12-26", allocations: [{ ...row, ...(scope ? { scope } : {}) }] });
  const check = (scope?: string, lessonPractice?: number) => checkLiveAllocation(file(scope), { orderId: "GO-A", allocationId: "p1", budgetUsd: 0.2, sourceCommit: "a".repeat(40), today: "2026-12-25", lessonPractice });
  it("a practice allowance never buys a full run, nor the reverse", () => {
    expect(check("LESSON_PRACTICE", 5).usd).toBe(0.2); expect(check().usd).toBe(0.2);
    expect(() => check("LESSON_PRACTICE")).toThrow("scope_mismatch"); expect(() => check(undefined, 5)).toThrow("scope_mismatch");
  });
  it("the launcher takes two to five tries only", () => {
    const args = (n: string) => ["--live", "--order", "GO-A", "--allocation", "p1", "--budget-usd", "0.2", "--env-file", "e", "--out", "o", "--lesson-practice", n];
    expect(parseLiveArguments(args("5")).lessonPractice).toBe(5);
    for (const n of ["1", "6", "2.5"]) expect(() => parseLiveArguments(args(n))).toThrow();
    const full = (n: string) => args(n).map((arg) => (arg === "--lesson-practice" ? "--lesson-attempts" : arg));
    expect(parseLiveArguments(full("4"))).toMatchObject({ lessonAttempts: 4 }); expect(parseLiveArguments(full("4")).lessonPractice).toBeUndefined();
    for (const bad of [full("1"), full("6"), [...args("3"), "--lesson-attempts", "3"]]) expect(() => parseLiveArguments(bad)).toThrow();
  });
});
