// @vitest-environment node
/** T1 review 2026-12-24: a reply whose headers come at once and whose body comes late must still end at the call's own limit. */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { completePinned, PINNED_MODELS } from "@/lib/ai/pinnedCompletion";

const BODY_MS = 1500;
const replies = {
  anthropic: { id: "m", type: "message", role: "assistant", model: PINNED_MODELS.anthropic.model, stop_reason: "end_turn", content: [{ type: "text", text: "ok" }], usage: { input_tokens: 1, output_tokens: 1 } },
  openai: { id: "c", object: "chat.completion", model: PINNED_MODELS.openai.model, choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "ok" } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } },
};
let server: Server, base: string;
beforeAll(async () => {
  server = createServer((request, response) => {
    request.resume();
    response.writeHead(200, { "content-type": "application/json" });
    response.write(" "); // headers and a first byte at once
    setTimeout(() => response.end(JSON.stringify(request.url?.includes("chat") ? replies.openai : replies.anthropic)), BODY_MS);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.closeAllConnections(); server.close(); });

const ask = (provider: "anthropic" | "openai", timeoutMs: number) => completePinned({ provider, maxTokens: 10, messages: [{ role: "user", content: "hi" }] } as never,
  { baseURL: base, fetch: (input, init) => fetch(input, init) }, { apiKey: "not-a-key", timeoutMs });

describe.each(["anthropic", "openai"] as const)("a slow reply body from %s", (provider) => {
  it("ends at the call's own limit", async () => {
    const started = Date.now();
    await expect(ask(provider, 300)).rejects.toThrow(/timed out/i);
    expect(Date.now() - started).toBeLessThan(BODY_MS);
  });
  it("is used when it finishes in time", async () => expect((await ask(provider, 20_000)).content).toBe("ok"));
});
