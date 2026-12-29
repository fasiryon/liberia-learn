/* Shared page/worker wire contract and per-operation durable outbox.
 * Package digests and device clocks never grant academic authority. */
(function (root) {
  "use strict";
  const VERSION = "dret-offline/1.0.0";
  const DB = "liberialearn-retention-offline-v1";
  const CHANNEL = "liberialearn-retention-offline-changed";
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const digest = /^sha256:[0-9a-f]{64}$/;
  const packageId = /^dret-package-v1-[0-9a-f]{64}$/;
  const receiptId = /^dret-receipt-v1-[0-9a-f]{64}$/;
  const text = (v, max = 128) => typeof v === "string" && v.length > 0 && v.length <= max;
  const iso = v => typeof v === "string" && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;

  function parse(value) {
    const fields = ["contractVersion", "operationId", "packageId", "packageIdentity", "deviceId", "answerIndex", "clientClaimedCompletedAt"];
    if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(k => !fields.includes(k)) ||
      value.contractVersion !== VERSION || !uuid.test(value.operationId) || !packageId.test(value.packageId) ||
      !digest.test(value.packageIdentity) || !text(value.deviceId) || !Number.isInteger(value.answerIndex) || value.answerIndex < 0 ||
      value.answerIndex > 1000 || (value.clientClaimedCompletedAt !== null &&
        (typeof value.clientClaimedCompletedAt !== "string" || value.clientClaimedCompletedAt.length > 64))) {
      throw new Error("retention_offline_request_invalid");
    }
    return Object.freeze(Object.fromEntries(fields.map(k => [k, value[k]])));
  }
  const fingerprint = value => {
    const v = parse(value);
    return JSON.stringify([v.contractVersion, v.operationId, v.packageId, v.packageIdentity, v.deviceId, v.answerIndex, v.clientClaimedCompletedAt]);
  };
  function matches(value, r) {
    if (!r || typeof r !== "object" || r.contractVersion !== VERSION || r.operationId !== value.operationId ||
      r.packageId !== value.packageId || r.packageIdentity !== value.packageIdentity || r.requestFingerprint !== fingerprint(value) ||
      !receiptId.test(r.receiptId) || !text(r.retentionItemId) || !text(r.reason) || !iso(r.packageIssuedAt) || !iso(r.serverReceivedAt) ||
      r.clientClaimedCompletedAt !== value.clientClaimedCompletedAt) return false;
    if (r.outcome === "PENDING_VERIFICATION") return r.retentionCredit === false && r.verifiedCompletedAt === null && r.evidenceId === null;
    return r.outcome === "RETENTION_RECORDED" && r.reason === "EXISTING_SERVER_COMPLETION" &&
      r.retentionCredit === true && iso(r.verifiedCompletedAt) && text(r.evidenceId, 256);
  }

  let opening;
  function open() {
    if (!opening) opening = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB, 1);
      request.onupgradeneeded = () => request.result.createObjectStore("records");
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); opening = null; };
        resolve(db);
      };
      request.onerror = () => { opening = null; reject(request.error || new Error("retention_outbox_unavailable")); };
      request.onblocked = () => { opening = null; reject(new Error("retention_outbox_blocked")); };
    });
    return opening;
  }
  // All read/modify/write callbacks are synchronous inside the same IDB
  // transaction. Abort/error/complete always settle; no whole-array snapshot.
  async function transaction(mode, action) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("records", mode);
      let result;
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error || new Error("retention_outbox_transaction_failed"));
      tx.onabort = () => reject(tx.error || new Error("retention_outbox_transaction_aborted"));
      try { action(tx.objectStore("records"), value => { result = value; }, tx, reject); }
      catch (error) { tx.abort(); reject(error); }
    });
  }
  const read = key => transaction("readonly", (store, done) => { const r = store.get(key); r.onsuccess = () => done(r.result); });
  const mutate = (key, update) => transaction("readwrite", (store, done, tx, fail) => {
    const r = store.get(key);
    r.onsuccess = () => {
      try { const next = update(r.result); if (next !== undefined) store.put(next, key); done(next); }
      catch (error) { tx.abort(); fail(error); }
    };
  });
  const scopeKey = s => {
    if (!s || !text(s.userId) || !text(s.schoolId) || !text(s.deviceId)) throw new Error("retention_partition_invalid");
    return [s.userId, s.schoolId, s.deviceId].map(encodeURIComponent).join(":");
  };
  const keyFor = (scope, id) => `operation:${scopeKey(scope)}:${id}`;
  function notify() {
    if (typeof window !== "undefined") window.dispatchEvent(new Event(CHANNEL));
    if (typeof BroadcastChannel !== "undefined") {
      try { const c = new BroadcastChannel(CHANNEL); c.postMessage("changed"); c.close(); } catch (_) { /* refresh on next mount */ }
    }
  }
  async function enqueue(scope, value, holdForOnline = false) {
    const request = parse(value);
    if (request.deviceId !== scope.deviceId) throw new Error("retention_device_mismatch");
    const mark = fingerprint(request);
    const record = await mutate(keyFor(scope, request.operationId), current => {
      if (current) {
        if (current.requestFingerprint !== mark) throw new Error("retention_operation_payload_conflict");
        return current;
      }
      return { kind: "operation", scope: { ...scope }, request, requestFingerprint: mark,
        state: holdForOnline ? "SENDING" : "LOCAL_PENDING", receipt: null, attempts: 0,
        lease: holdForOnline ? `online:${Date.now()}:${Math.random()}` : null,
        leaseExpiresAt: holdForOnline ? Date.now() + 60000 : null, lastError: null };
    });
    notify(); return record;
  }
  async function list(scope) {
    const partition = scopeKey(scope);
    return transaction("readonly", (store, done) => {
      const r = store.getAll();
      r.onsuccess = () => done(r.result.filter(v => v?.kind === "operation" && scopeKey(v.scope) === partition));
    });
  }
  async function retry(scope, id) {
    const record = await mutate(keyFor(scope, id), current => {
      if (!current || current.receipt || !["REFUSED_RETAINED", "AUTH_REQUIRED"].includes(current.state)) return current;
      return { ...current, state: "LOCAL_PENDING", attempts: 0, lease: null, leaseExpiresAt: null, lastError: null };
    });
    notify(); return record;
  }
  async function releaseOnline(scope, id) {
    const result = await mutate(keyFor(scope, id), current => current?.state === "SENDING" && current.lease?.startsWith("online:")
      ? { ...current, state: "LOCAL_PENDING", lease: null, leaseExpiresAt: null } : current);
    notify(); return result;
  }
  async function savePackage(scope, pkg) {
    if (!pkg || pkg.contractVersion !== VERSION || !packageId.test(pkg.id) || !digest.test(pkg.identity) ||
      pkg.userId !== scope.userId || pkg.deviceId !== scope.deviceId || pkg.item?.schoolId !== scope.schoolId || !text(pkg.item?.id)) throw new Error("retention_cached_package_scope_invalid");
    return transaction("readwrite", (store, done) => {
      store.put({ kind: "package", scope: { ...scope }, package: pkg }, `package:${scopeKey(scope)}:${pkg.id}`);
      store.put({ packageId: pkg.id }, `package-for:${scopeKey(scope)}:${pkg.item.id}`); done(pkg);
    });
  }
  async function cachedPackage(scope, itemId) {
    const index = await read(`package-for:${scopeKey(scope)}:${itemId}`);
    if (!index) return null;
    const found = await read(`package:${scopeKey(scope)}:${index.packageId}`);
    return found?.package?.userId === scope.userId && found.package.deviceId === scope.deviceId && found.package.item.schoolId === scope.schoolId ? found.package : null;
  }
  async function issuanceOperation(scope, itemId, decisionId, proposedId) {
    if (!uuid.test(proposedId)) throw new Error("retention_issuance_id_invalid");
    const record = await mutate(`issuance:${scopeKey(scope)}:${itemId}:${decisionId}`, current => current || { operationId: proposedId });
    return record.operationId;
  }
  const setActivePartition = scope => transaction("readwrite", (store, done) => {
    if (scope) { scopeKey(scope); store.put({ ...scope }, "active"); } else store.delete("active"); done(null);
  });
  async function drain(scope, fetcher = root.fetch.bind(root)) {
    const records = await list(scope);
    const counts = { recorded: 0, pendingVerification: 0, retained: 0, authRequired: 0 };
    let session;
    try { const r = await fetcher("/api/auth/session", { credentials: "include", cache: "no-store" }); session = r.ok && !r.redirected ? await r.json() : null; }
    catch (_) { counts.retained = records.filter(r => !r.receipt).length; return counts; }
    if (session?.user?.id !== scope.userId || session?.user?.schoolId !== scope.schoolId || session?.user?.role !== "STUDENT") {
      counts.authRequired = records.filter(r => !r.receipt).length; return counts;
    }
    for (const original of records) {
      const key = keyFor(scope, original.request.operationId);
      const lease = `${Date.now()}:${Math.random()}`; // coordination only, never authority
      let claimed = false;
      const record = await mutate(key, current => {
        if (!current || current.receipt || ["REFUSED_RETAINED", "AUTH_REQUIRED"].includes(current.state) ||
          (current.state === "SENDING" && current.leaseExpiresAt > Date.now() && current.leaseExpiresAt <= Date.now() + 60000)) return current;
        claimed = true;
        return { ...current, state: "SENDING", lease, leaseExpiresAt: Date.now() + 60000, attempts: current.attempts + 1 };
      });
      if (!claimed) continue;
      let response, body;
      try {
        response = await fetcher("/api/student/retention/offline/sync", { method: "POST", credentials: "include",
          headers: { "Content-Type": "application/json" }, body: JSON.stringify(record.request) });
        body = await response.json().catch(() => null);
      } catch (_) { response = null; }
      const valid = response?.ok && !response.redirected && matches(record.request, body);
      const blocked = response && (response.redirected || response.status === 401 || response.status === 403);
      const permanent = response && response.status >= 400 && response.status < 500 && ![408, 429].includes(response.status);
      await mutate(key, current => {
        if (!current || current.lease !== lease || current.requestFingerprint !== record.requestFingerprint) return current;
        if (valid) return { ...current, state: body.outcome, receipt: body, lease: null, leaseExpiresAt: null, lastError: null };
        return { ...current, state: blocked ? "AUTH_REQUIRED" : permanent || current.attempts >= 3 ? "REFUSED_RETAINED" : "RETRYABLE_FAILURE",
          lease: null, leaseExpiresAt: null, lastError: blocked ? "auth_required" : response ? "receipt_unconfirmed" : "network_unavailable" };
      });
      if (valid) { counts.recorded++; if (body.outcome === "PENDING_VERIFICATION") counts.pendingVerification++; }
      else if (blocked) counts.authRequired++;
      else counts.retained++;
      notify();
      if (!response || blocked) break;
    }
    return counts;
  }
  async function drainActive() { const scope = await read("active"); return scope ? drain(scope) : null; }
  const api = { VERSION, parse, fingerprint, matches, enqueue, list, retry, releaseOnline, savePackage, cachedPackage, issuanceOperation, setActivePartition, drain, drainActive };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.DretOfflineSyncV1 = api;
})(typeof globalThis !== "undefined" ? globalThis : self);
