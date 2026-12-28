/** The AR1 reference package run through the real factory path (mock transport; provenance FIXTURE). Shared by C6/C7. */
import { readFileSync } from "node:fs";
import { buildGovernedOrder } from "@/lib/content-factory/v2/governedOrder";
import { FACTORY_ROLES } from "@/lib/content-factory/v2/blueprint";
import { runModelFactory } from "@/lib/content-factory/v2/modelExecutors";
import { mockProviders } from "../mockProviders";
import { AR1_REFERENCE_AUTHORED } from "./ar1ReferenceAuthored";
import { ar1ReferenceLessonCandidate } from "./ar1ReferenceLesson";
import { ar1ReferenceDocuments } from "./ar1ReferenceDocuments";

const ORDER = "curriculum/factory-orders/g4-fractions-obj4/order-ret3-ar1.json";
export const runReference = async () => {
  const { blueprint } = buildGovernedOrder({ orderPath: ORDER, repositoryCommit: "0".repeat(40), orderBytes: readFileSync(ORDER, "utf8") });
  const roleProviders = Object.fromEntries(FACTORY_ROLES.map((r) => [r, r === "INDEPENDENT_QUALITY_REVIEWER" ? "openai" : "anthropic"])) as never;
  const proof = await runModelFactory({ manifestProvenance: "FIXTURE", blueprint, roleProviders, critiqueProvider: "grok", recordedAt: "2026-12-14T00:00:00.000Z",
    complete: mockProviders(blueprint, { authored: AR1_REFERENCE_AUTHORED, lessonCandidate: ar1ReferenceLessonCandidate(),
      documents: ar1ReferenceDocuments(blueprint) }),
    budget: { usd: 25, tokens: 6_000_000, calls: 30, maxOutputTokens: 8000 } });
  return { blueprint, proof };
};

