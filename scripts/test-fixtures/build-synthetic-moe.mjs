#!/usr/bin/env node
/**
 * Builds __tests__/fixtures/moe/moe-structured-synthetic.json (CoS 12-06, owner provenance rule): the real MOE structure file
 * is NOT exported to the cloud sandbox (usage rights undocumented). This fixture keeps ONLY the item identities and
 * structural fields the tests read (Grade 4 Mathematics, plus the ids the V4 reference lessons cite:
 * scripts/test-fixtures/moe-fixture-extra-ids.json), with every text-bearing field replaced by synthetic text and every
 * source reference replaced by a synthetic placeholder. No MOE wording, URI, archive name or checksum is copied.
 *
 * Usage (local, where the real file exists): node scripts/test-fixtures/build-synthetic-moe.mjs
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const SOURCE = "curriculum/structured/moe-structured-v1.json";
const OUT = "__tests__/fixtures/moe/moe-structured-synthetic.json";
const real = JSON.parse(readFileSync(SOURCE, "utf8"));

const EXTRA = new Set(JSON.parse(readFileSync("scripts/test-fixtures/moe-fixture-extra-ids.json", "utf8")).ids);
const items = real.items
  .filter((item) => (item.grade === 4 && item.subject === "MATH") || EXTRA.has(item.id))
  .map((item) => ({
    id: item.id,
    kind: item.kind,
    grade: item.grade,
    subject: item.subject,
    sourceSubject: item.sourceSubject,
    semester: item.semester,
    period: item.period,
    unit: item.unit === null ? null : "Synthetic unit",
    topic: "Synthetic topic",
    topicKey: item.topicKey,
    ordinal: item.ordinal,
    text: `Identify the synthetic ${String(item.kind).toLowerCase()} ${item.ordinal} (test fixture, not MOE wording).`,
    confidence: item.confidence,
    qualityFlags: item.qualityFlags,
    provenance: {
      ...Object.fromEntries(Object.keys(item.provenance).map((k) => [k, typeof item.provenance[k] === "string" ? "synthetic-fixture" : item.provenance[k]])),
      sourceAuthority: item.provenance.sourceAuthority, // enum value the reader requires; the fixture itself is synthetic
      extractionMethod: item.provenance.extractionMethod,
      sourceMember: "synthetic-fixture",
      archiveChecksum: "0".repeat(64),
      pages: [1],
    },
    liberiaLearnReviewState: item.liberiaLearnReviewState,
    moeApprovalState: item.moeApprovalState,
    moeApprovalEvidence: item.moeApprovalEvidence === null ? null : { synthetic: true },
  }));

const fixture = {
  reportVersion: "synthetic-fixture-1",
  parser: "synthetic",
  authorityNote: "SYNTHETIC TEST FIXTURE. Identifiers and structure only; no Liberia MOE text, files or checksums. Not curriculum authority.",
  counts: { items: items.length },
  cells: [], members: [], ocrPagesUsed: [], reviewQueue: [], triage: [], suppressed: [],
  items,
};
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(fixture, null, 1) + "\n");
console.log(`wrote ${OUT}: ${items.length} synthetic items`);
