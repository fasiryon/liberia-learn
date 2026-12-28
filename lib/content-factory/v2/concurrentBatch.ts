import { acquireSpendOwnership, createSpendStoppedCompletion, haltSpending, readSpendLedger, releaseSpendOwnership, SPEND_LEDGER_V2, SpendError } from "./spendStop";
import type { ModelComplete } from "./modelExecutors";

/** Pins of one order; they must match the allocation the approved ledger already holds. */
export type BatchOrder = { requestId: string; orderId: string; sourceCommit: string; requestHash: string };
/**
 * SETTLED means the run ended and every call is paid for and recorded. It says nothing about package quality: the caller
 * reads that from `value`. Only AVAILABLE allocations are ever run; anything half-done is REQUIRES_RECOVERY, never replayed.
 * QUARANTINED means a payment of this order is unresolved: its full reservation stays charged until a person reconciles it.
 */
export type BatchOutcome<T> = { requestId: string; orderId: string; code: string | null } & (
  | { status: "SETTLED"; value: T }
  | { status: "ALREADY_SETTLED" | "REQUIRES_RECOVERY" | "FAILED" | "QUARANTINED" | "UNSETTLED" | "NOT_STARTED" });
export type BatchResult<T> = { halted: string | null; outcomes: BatchOutcome<T>[] };

export const MAX_BATCH_CONCURRENCY = 16;
/** Only the ledger's own codes are reported. Other error text may hold provider or lesson content, so it is never copied. */
const codeOf = (error: unknown) => (error instanceof SpendError ? error.message : "factory_batch_order_failed");

/**
 * Runs independent orders in N lanes of ONE process over one approved spend ledger (D-2; local engineering only).
 * Ledger transactions are synchronous, so lanes of one process never contend for its file lock; separate processes do.
 * This process owns the ledger from before the first order until every dispatched call has ended; a second run is refused.
 * One order's failure or unresolved payment leaves the others running (owner direction 2026-12-22). An accounting integrity
 * failure at any ledger step, or a quarantine that could not be written down, halts the batch: no new order, no new call,
 * and a marker beside the ledger refuses every later run until a person has examined it.
 * No provider, key, budget or publication authority lives here: the caller supplies the transport and the ledger.
 */
export async function runFactoryBatch<T>(input: {
  ledgerPath: string; orders: readonly BatchOrder[]; concurrency: number;
  transport: Parameters<typeof createSpendStoppedCompletion>[0]["complete"];
  /** Must persist its own evidence before returning; the allocation is completed only after it returns. */
  runOrder: (order: BatchOrder, complete: ModelComplete) => Promise<T>;
}): Promise<BatchResult<T>> {
  const { ledgerPath, concurrency } = input;
  const orders = input.orders.map(o => Object.freeze({ ...o }));
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > MAX_BATCH_CONCURRENCY) throw new Error("factory_batch_concurrency_invalid");
  if (!orders.length || new Set(orders.map(o => o.requestId)).size !== orders.length) throw new Error("factory_batch_orders_invalid");
  if (readSpendLedger(ledgerPath).schemaVersion !== SPEND_LEDGER_V2) throw new Error("factory_batch_ledger_version_unsupported");
  // Refuses a poisoned or owned ledger, and quarantines every order whose call an ended run left unresolved.
  const { token } = acquireSpendOwnership(ledgerPath);
  let halted: string | null = null;
  const outcomes = new Array<BatchOutcome<T>>(orders.length);
  try {
    const initial = readSpendLedger(ledgerPath);
    // Every order is checked before any order runs.
    for (const order of orders) {
      const allocation = Object.hasOwn(initial.allocations, order.requestId) ? initial.allocations[order.requestId] : null;
      if (!allocation || allocation.orderId !== order.orderId || allocation.sourceCommit !== order.sourceCommit || allocation.requestHash !== order.requestHash)
        throw new Error(`factory_batch_allocation_pin_mismatch:${order.requestId}`);
    }

    const runOne = async (order: BatchOrder): Promise<BatchOutcome<T>> => {
      const base = { requestId: order.requestId, orderId: order.orderId };
      const status = initial.allocations[order.requestId].status;
      if (status === "COMPLETED") return { ...base, status: "ALREADY_SETTLED", code: null };
      if (status !== "AVAILABLE") return { ...base, status: "REQUIRES_RECOVERY", code: `allocation_${status.toLowerCase()}` };
      if (halted) return { ...base, status: "NOT_STARTED", code: halted };
      const calls: Promise<unknown>[] = [];
      let unresolved: string | null = null, closed = false;
      /** No call may start once the order has ended; the ones already sent are waited for (each ends by the ledger's deadline). */
      const note = (error: unknown) => { if (error instanceof SpendError && error.haltCode) { halted ??= error.haltCode; unresolved ??= error.message; } };
      const close = () => { closed = true; return Promise.allSettled(calls); };
      try {
        const spending = createSpendStoppedCompletion({ ...order, ledgerPath, ownerToken: token, complete: input.transport });
        const complete: ModelComplete = async options => {
          // The ledger refuses calls once poisoned; this also covers a halt the ledger could not record.
          if (halted || closed) throw new Error("factory_batch_halted");
          const call = spending.complete(options);
          calls.push(call);
          try { return await call; }
          catch (error) {
            // Halt here, not when the order unwinds: the pipeline may turn this error into a result.
            note(error);
            throw error;
          }
        };
        const value = await input.runOrder(order, complete);
        await close();
        spending.finish();
        return { ...base, status: "SETTLED", code: null, value };
      } catch (error) {
        note(error); // Claiming and finishing are ledger steps too.
        await close();
        if (unresolved) return { ...base, status: "UNSETTLED", code: unresolved };
        // The allocation never becomes available again, so a rerun reports recovery instead of repeating the failure.
        try {
          const ledger = readSpendLedger(ledgerPath);
          const lost = ledger.schemaVersion === SPEND_LEDGER_V2 ? Object.values(ledger.calls).find(c => c.requestId === order.requestId && c.status === "UNKNOWN") : undefined;
          return lost ? { ...base, status: "QUARANTINED", code: `factory_spend_${lost.failureCode}` } : { ...base, status: "FAILED", code: codeOf(error) };
        } catch { halted ??= "ledger_unreadable"; haltSpending(ledgerPath, token, "ledger_unreadable"); return { ...base, status: "UNSETTLED", code: codeOf(error) }; }
      }
    };

    let next = 0;
    const lane = async () => { while (next < orders.length) { const index = next++; outcomes[index] = await runOne(orders[index]); } };
    await Promise.all(Array.from({ length: Math.min(concurrency, orders.length) }, lane));
  } finally {
    // If this fails the ledger keeps naming this process, so no other run can start until this one has ended.
    try { releaseSpendOwnership(ledgerPath, token); } catch { halted ??= "ownership_not_released"; }
  }
  return { halted, outcomes };
}
