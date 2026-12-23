/** Two runs at once against real PostgreSQL. Needs LL_VOICE_CLAIM_DB_TEST=1 and a disposable loopback database with connection_limit=1. */
import { AsyncLocalStorage } from "node:async_hooks";
import { PrismaClient, type LessonAudio } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
const run = vi.hoisted(() => ({ client: undefined as unknown as () => unknown }));
vi.mock("@/lib/db", () => ({ get prisma() { return run.client(); } }));
import { RECORDING_STALE_MS, claimRecording, queueRecording } from "@/lib/audio/recordingClaim";

const wanted = process.env.LL_VOICE_CLAIM_DB_TEST === "1";
let admitted = false;
try {
  const url = new URL(process.env.DATABASE_URL ?? "");
  admitted = wanted && url.hostname === "127.0.0.1" && /^\/t1_voice_claim_test_\d+$/.test(url.pathname) && url.searchParams.get("connection_limit") === "1";
} catch { /* No disposable database. */ }
if (wanted && !admitted) throw new Error("needs a disposable loopback database with connection_limit=1");

describe.skipIf(!admitted)("one recording for two runs at once", () => {
  const als = new AsyncLocalStorage<PrismaClient>(), key = { lessonId: "synthetic", contentVersion: "v1", voice: "marin" };
  let one: PrismaClient, two: PrismaClient, holder: PrismaClient, watcher: PrismaClient;
  beforeAll(async () => {
    [one, two, holder, watcher] = Array.from({ length: 4 }, () => new PrismaClient());
    run.client = () => als.getStore() ?? watcher;
    // Only this table, without its link to lessons: the claim uses nothing else.
    await watcher.$executeRawUnsafe(`CREATE TABLE "LessonAudio" ("id" TEXT PRIMARY KEY, "lessonId" TEXT NOT NULL, "storageUrl" TEXT, "audioParts" JSONB, "voice" TEXT NOT NULL DEFAULT 'alloy', "durationSeconds" INTEGER, "generatedAt" TIMESTAMP(3), "contentVersion" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'PENDING', "estimatedCostUsd" DOUBLE PRECISION NOT NULL DEFAULT 0, UNIQUE ("lessonId", "contentVersion", "voice"))`);
  });
  afterAll(async () => { for (const client of [one, two, holder, watcher]) await client?.$disconnect(); });
  beforeEach(async () => { await watcher.lessonAudio.deleteMany(); });
  const waiting = async () => Number((await watcher.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)[0].n);
  /** Locks the table's writes until both runs are waiting, so they always overlap. */
  async function together<A, B>(a: () => Promise<A>, b: () => Promise<B>): Promise<[A, B]> {
    let both!: Promise<[A, B]>;
    await holder.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('LOCK TABLE "LessonAudio" IN SHARE MODE');
      both = Promise.all([als.run(one, async () => await a()), als.run(two, async () => await b())]);
      both.catch(() => {});
      await vi.waitFor(async () => expect(await waiting()).toBe(2), { timeout: 8000, interval: 50 });
    }, { timeout: 10_000 });
    return both;
  }
  const stopped = () => new Date(Date.now() - RECORDING_STALE_MS - 60_000);
  const add = (status: string, generatedAt: Date | null) => watcher.lessonAudio.create({ data: { ...key, status, generatedAt } });
  const queue = (seen: LessonAudio | null) => () => queueRecording({ key, seen, data: { estimatedCostUsd: 0.01 } });

  it.each([["a waiting lesson", "PENDING", () => null], ["a stopped lesson", "PROCESSING", stopped]])("%s is claimed by one run only", async (_name, status, at) => {
    const row = await add(status, at());
    expect((await together(() => claimRecording(row), () => claimRecording(row))).sort()).toEqual([false, true]);
    expect(await watcher.lessonAudio.findFirst()).toMatchObject({ status: "PROCESSING" });
  });
  it("a claim and a request that saw the same stopped lesson cannot both win", async () => {
    const row = await add("PROCESSING", stopped());
    const [claimed, queued] = await together(() => claimRecording(row), queue(row));
    expect(claimed).toBe(queued === null);
    expect((await watcher.lessonAudio.findFirst())!.status).toBe(claimed ? "PROCESSING" : "PENDING");
  });
  it("a request that read the lesson before a run claimed it leaves the run alone", async () => {
    const row = await add("PROCESSING", stopped());
    expect(await claimRecording(row)).toBe(true);
    expect(await queue(row)()).toBeNull();
    expect(await watcher.lessonAudio.findFirst()).toMatchObject({ status: "PROCESSING" });
  });
  it("two first requests make one record, and one of them queues it", async () => {
    const results = await together(queue(null), queue(null));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await watcher.lessonAudio.count()).toBe(1);
  });
});
