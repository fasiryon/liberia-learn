/**
 * Atlas 12-13 canary verdicts: A11 REVISE (pin the provider recipients; refuse ambient routing, unexpected recipients and
 * redirects) and A10 REVISE (allocation approval bound to an immutable execution pin by strict evidence-only ancestry).
 * No network: every request reaches a stub fetch that records the URL and init the REAL SDK clients produce.
 */
import { execFileSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { PINNED_MODELS, completePinned } from "@/lib/ai/pinnedCompletion";
import { AMBIENT_ROUTING_VARIABLES, LIVE_ALLOCATIONS_PATH, LIVE_DESTINATIONS, assertNoAmbientRouting, gitExecutionAncestry, liveNetwork,
  resolveExecutionPin, runLiveCli, type ExecutionAncestry } from "@/scripts/content-factory-v4/liveRunCli";

const OK = {
  openai: { id: "c1", object: "chat.completion", created: 1, model: PINNED_MODELS.openai.model, choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
    usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 } },
  anthropic: { id: "m1", type: "message", role: "assistant", model: PINNED_MODELS.anthropic.model, content: [{ type: "text", text: "ok" }], stop_reason: "end_turn",
    usage: { input_tokens: 3, output_tokens: 1 } },
};
type Seen = { url: string; init: RequestInit | undefined };
const stub = (provider: "openai" | "anthropic", seen: Seen[]) => async (input: string | URL | Request, init?: RequestInit) => {
  seen.push({ url: String(input), init });
  return new Response(JSON.stringify(OK[provider]), { status: 200, headers: { "content-type": "application/json" } });
};
const saved: Record<string, string | undefined> = {};
const setEnv = (name: string, value: string) => { if (!(name in saved)) saved[name] = process.env[name]; process.env[name] = value; };
afterEach(() => { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; delete saved[k]; } });

describe("A11: pinned recipients", () => {
  it.each(["openai", "anthropic"] as const)("%s: the real SDK client sends exactly to the pinned URL, POST, redirect=error", async (provider) => {
    setEnv(provider === "openai" ? "OPENAI_API_KEY" : "ANTHROPIC_API_KEY", "test-not-a-key-0000000000");
    const seen: Seen[] = [];
    const r = await completePinned({ provider, messages: [{ role: "user", content: "hi" }], maxTokens: 16 }, liveNetwork(provider, stub(provider, seen)));
    expect(r.content).toBe("ok");
    expect(seen).toHaveLength(1);
    expect(seen[0].url).toBe(LIVE_DESTINATIONS[provider].url);
    expect(seen[0].init?.redirect).toBe("error");
    expect(String(seen[0].init?.method).toUpperCase()).toBe("POST");
  });
  it.each(["openai", "anthropic"] as const)("%s: an ambient base-URL variable cannot reroute the pinned client", async (provider) => {
    setEnv(provider === "openai" ? "OPENAI_API_KEY" : "ANTHROPIC_API_KEY", "test-not-a-key-0000000000");
    setEnv(provider === "openai" ? "OPENAI_BASE_URL" : "ANTHROPIC_BASE_URL", "https://evil.example/v1");
    const seen: Seen[] = [];
    await completePinned({ provider, messages: [{ role: "user", content: "hi" }], maxTokens: 16 }, liveNetwork(provider, stub(provider, seen)));
    expect(seen.map((s) => s.url)).toEqual([LIVE_DESTINATIONS[provider].url]);
  });
  it.each(["openai", "anthropic"] as const)("%s: overlapping calls each send their own key and never read or change the environment", async (provider) => {
    const name = provider === "openai" ? "OPENAI_API_KEY" : "ANTHROPIC_API_KEY", header = provider === "openai" ? "authorization" : "x-api-key";
    setEnv(name, "test-ambient-key");
    const seen: Seen[] = [], send = stub(provider, seen);
    const slow = async (...a: Parameters<typeof send>) => { await new Promise((r) => setTimeout(r, 5)); return send(...a); };
    await Promise.all(["test-key-one", "test-key-two"].map((apiKey) => completePinned({ provider, messages: [{ role: "user", content: apiKey }], maxTokens: 16 }, liveNetwork(provider, slow), { apiKey })));
    for (const { init } of seen) expect(new Headers(init?.headers).get(header)).toContain(/test-key-(one|two)/.exec(String(init?.body))![0]);
    expect(seen).toHaveLength(2); expect(process.env[name]).toBe("test-ambient-key");
  });
  it.each(["openai", "anthropic"] as const)("%s: the SDK aborts its own request at timeoutMs and does not retry", async (provider) => {
    let sent = 0;
    const hang = (_: string | URL | Request, init?: RequestInit) => { sent++; return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))); };
    await expect(completePinned({ provider, messages: [{ role: "user", content: "hi" }], maxTokens: 16 }, liveNetwork(provider, hang), { apiKey: "test-key", timeoutMs: 30 })).rejects.toThrow(/timed out/i);
    expect(sent).toBe(1);
  });
  it.each(AMBIENT_ROUTING_VARIABLES)("ambient %s is refused outright", (name) => {
    expect(() => assertNoAmbientRouting({ [name]: "https://evil.example" })).toThrow(`factory_live_ambient_routing_refused:${name}`);
  });
  it("no ambient variables: passes", () => expect(() => assertNoAmbientRouting({})).not.toThrow());
  it("runLiveCli refuses ambient routing before anything else (no allocation, ledger, key or call)", async () => {
    setEnv("OPENAI_BASE_URL", "https://evil.example/v1");
    await expect(runLiveCli(["--live", "--order", "GO-X", "--allocation", "a", "--budget-usd", "1", "--env-file", ".env.none", "--out", "artifacts/none"]))
      .rejects.toThrow("factory_live_ambient_routing_refused:OPENAI_BASE_URL");
  });
  it.each([
    ["another host", "https://api.openai.com.evil.example/v1/chat/completions"],
    ["another path", "https://api.openai.com/v1/files"],
    ["plain http", "http://api.openai.com/v1/chat/completions"],
    ["a query string", "https://api.openai.com/v1/chat/completions?x=1"],
    ["credentials in the URL", "https://u:p@api.openai.com/v1/chat/completions"],
    ["the other provider", LIVE_DESTINATIONS.anthropic.url],
  ])("unexpected recipient refused before any request: %s", async (_n, url) => {
    const seen: Seen[] = [];
    await expect(liveNetwork("openai", stub("openai", seen)).fetch(url, { method: "POST" })).rejects.toThrow(/factory_live_destination_refused:openai/);
    expect(seen).toHaveLength(0);
  });
  it("a non-POST method is refused", async () => {
    await expect(liveNetwork("anthropic", stub("anthropic", [])).fetch(LIVE_DESTINATIONS.anthropic.url, { method: "GET" })).rejects.toThrow(/:method/);
  });
  it("a redirect response is never followed: the inner fetch is always told redirect=error", async () => {
    const seen: Seen[] = [];
    const redirecting = async (input: string | URL | Request, init?: RequestInit) => {
      seen.push({ url: String(input), init });
      if (init?.redirect === "error") throw new TypeError("fetch failed: redirect mode is set to error");
      return new Response(null, { status: 307, headers: { location: "https://evil.example/" } });
    };
    await expect(liveNetwork("openai", redirecting).fetch(LIVE_DESTINATIONS.openai.url, { method: "POST" })).rejects.toThrow(/redirect/);
    expect(seen[0].init?.redirect).toBe("error");
  });
  it.each(["groq", "grok"] as const)("%s has no live destination", (p) => expect(() => liveNetwork(p as "grok")).toThrow(`factory_live_destination_unregistered:${p}`));
});

describe("A10: allocation bound to an immutable execution pin (strict evidence-only ancestry)", () => {
  const S = "a".repeat(40), H = "b".repeat(40);
  const anc = (parents: Record<string, string[]>, changed: string[]): ExecutionAncestry => ({ parentsOf: (c) => parents[c] ?? [], changedPaths: () => changed });
  it("HEAD is the approved source: allowed", () => expect(resolveExecutionPin(S, S, anc({}, []))).toBe(S));
  it("HEAD = approved source + ONLY the allocation file, single parent: allowed, pin is the approved source", () =>
    expect(resolveExecutionPin(H, S, anc({ [H]: [S] }, [LIVE_ALLOCATIONS_PATH]))).toBe(S));
  it.each([
    ["changed code after the approved pin", anc({ [H]: [S] }, [LIVE_ALLOCATIONS_PATH, "lib/content-factory/v2/safetyEnforcers.ts"]), "changes_beyond_allocation"],
    ["code changed, allocation untouched", anc({ [H]: [S] }, ["scripts/content-factory-v4/liveRunCli.ts"]), "changes_beyond_allocation"],
    ["edited allocation in a second commit (prior-pin drift)", anc({ [H]: ["c".repeat(40)], ["c".repeat(40)]: [S] }, [LIVE_ALLOCATIONS_PATH]), "not_direct_child_of_approved_source"],
    ["merge commit", anc({ [H]: [S, "d".repeat(40)] }, [LIVE_ALLOCATIONS_PATH]), "head_not_single_parent"],
    ["no change at all but a different commit", anc({ [H]: [S] }, []), "changes_beyond_allocation"],
  ])("refused: %s", (_n, a, why) => expect(() => resolveExecutionPin(H, S, a)).toThrow(`factory_live_allocation_refused:execution_pin_${why}`));
  it("real git: an ordinary commit vs its parent (code changed) and its grandparent (not a direct child) are refused", () => {
    // HEAD is a merge on main and on a pull request check, so take the newest ordinary commit that changed code.
    const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
    const head = git("rev-list", "--min-parents=1", "--max-parents=1", "-n", "1", "HEAD", "--", "lib", "app", "__tests__", "scripts");
    const p1 = git("rev-parse", `${head}~1`), p2 = git("rev-parse", `${head}~2`);
    expect(gitExecutionAncestry.parentsOf(head)).toEqual([p1]);
    expect(() => resolveExecutionPin(head, p1, gitExecutionAncestry)).toThrow(/changes_beyond_allocation/);
    expect(() => resolveExecutionPin(head, p2, gitExecutionAncestry)).toThrow(/not_direct_child_of_approved_source/);
  });
  it("real git: a merge commit is never a pin for one of its parents", () => {
    const merge = execFileSync("git", ["rev-list", "--merges", "-n", "1", "HEAD"], { encoding: "utf8" }).trim();
    const parents = gitExecutionAncestry.parentsOf(merge);
    expect(parents.length).toBeGreaterThan(1);
    for (const parent of parents) expect(() => resolveExecutionPin(merge, parent, gitExecutionAncestry)).toThrow(/head_not_single_parent/);
  });
});
