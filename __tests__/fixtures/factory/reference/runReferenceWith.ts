/** TEST-ONLY. The AR1 reference package for a batch lane: real pipeline, fixture answers, injectable latency. $0. */
import { readFileSync } from "node:fs";
import { buildGovernedOrder } from "@/lib/content-factory/v2/governedOrder";
import { FACTORY_ROLES } from "@/lib/content-factory/v2/blueprint";
import { runModelFactory, type ModelComplete } from "@/lib/content-factory/v2/modelExecutors";
import type { BatchOrder } from "@/lib/content-factory/v2/concurrentBatch";
import { mockProviders } from "../mockProviders";
import { AR1_REFERENCE_AUTHORED } from "./ar1ReferenceAuthored";
import { ar1ReferenceLessonCandidate } from "./ar1ReferenceLesson";
import { ar1ReferenceDocuments } from "./ar1ReferenceDocuments";

const ORDER = "curriculum/factory-orders/g4-fractions-obj4/order-ret3-ar1.json";
export function referenceOrder(delay: () => Promise<void>) {
  const { blueprint } = buildGovernedOrder({ orderPath: ORDER, repositoryCommit: "0".repeat(40), orderBytes: readFileSync(ORDER, "utf8") });
  const roleProviders = Object.fromEntries(FACTORY_ROLES.map((r) => [r, r === "INDEPENDENT_QUALITY_REVIEWER" ? "openai" : "anthropic"])) as never;
  const mock = mockProviders(blueprint, { authored: AR1_REFERENCE_AUTHORED, lessonCandidate: ar1ReferenceLessonCandidate(), documents: ar1ReferenceDocuments(blueprint) });
  const transport: ModelComplete = async (options) => { await delay(); return mock(options); };
  const runOrder = (_order: BatchOrder, complete: ModelComplete) => runModelFactory({ manifestProvenance: "FIXTURE", blueprint, roleProviders, critiqueProvider: "grok",
    recordedAt: "2026-12-14T00:00:00.000Z", complete, budget: { usd: 25, tokens: 6_000_000, calls: 30, maxOutputTokens: 8000 } });
  return { transport, runOrder };
}
