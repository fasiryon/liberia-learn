import Anthropic from "@anthropic-ai/sdk";
import { logger } from "@/lib/logger";
import { recordDirectCall, requireAiLimit, type SpendContext } from "@/lib/ai/directSpend";
import { estimateModelCostUsd } from "@/lib/ai/modelRegistry";
import { CANVA_MCP_URL, hasAnthropicApiKey } from "@/lib/canva/config";
import { resolveCanvaMcpAuthorizationToken } from "@/lib/canva/canvaOAuth";

const DEFAULT_MODEL = "claude-sonnet-5-6";
const CANVA_DESIGN_URL_RE = /https:\/\/www\.canva\.com\/design\/[^\s")]+/;

type CanvaGenerationResult = {
  canvaUrl: string;
  designId: string;
  text: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  tokensUsed: number;
};

function getAnthropicClient() {
  if (!hasAnthropicApiKey()) {
    logger.warn("[CANVA_MCP] Anthropic API key missing", {
      provider: "anthropic",
      canvaMcpConfigured: true,
      reason: "missing_server_env",
    });
    throw Object.assign(new Error("Anthropic API key is not configured"), {
      status: 503,
      code: "ANTHROPIC_ENV_MISSING",
    });
  }
  // The library repeats by itself after a timeout or a server error. A repeat may be charged again and make a second design.
  return new Anthropic({ maxRetries: 0 });
}

function extractDesignId(canvaUrl: string): string {
  const match = canvaUrl.match(/\/design\/([^/?#\s]+)/);
  return match?.[1] ?? "";
}

export async function generateCanvaAsset(prompt: string, spend: SpendContext = {}): Promise<CanvaGenerationResult> {
  const client = getAnthropicClient();
  await requireAiLimit(spend);
  const model = process.env.ANTHROPIC_CANVA_MODEL ?? DEFAULT_MODEL;
  const authorizationToken = await resolveCanvaMcpAuthorizationToken();
  const response = await client.beta.messages.create({
    betas: ["mcp-client-2025-11-20"],
    model,
    // Thinking is always on for this model and uses this limit too.
    max_tokens: 16000,
    output_config: { effort: "low" },
    mcp_servers: [
      {
        type: "url",
        url: CANVA_MCP_URL,
        name: "canva",
        ...(authorizationToken ? { authorization_token: authorizationToken } : {}),
      },
    ],
    tools: [{ type: "mcp_toolset", mcp_server_name: "canva" }],
    messages: [
      {
        role: "user",
        content: prompt,
      },
    ],
  } as any);

  const inputTokens = Number((response as any).usage?.input_tokens ?? 0), outputTokens = Number((response as any).usage?.output_tokens ?? 0);
  await recordDirectCall({ ...spend, route: "lib/canva", requestType: "canva_design", provider: "anthropic", model, inputTokens, outputTokens, costUsd: estimateModelCostUsd(model, inputTokens, outputTokens) });

  const text = response.content
    .filter((block: any) => block.type === "text")
    .map((block: any) => block.text)
    .join("");
  const canvaUrl = text.match(CANVA_DESIGN_URL_RE)?.[0] ?? "";

  if (!canvaUrl) {
    throw Object.assign(new Error("Canva URL not returned"), { status: 502 });
  }

  return {
    canvaUrl,
    designId: extractDesignId(canvaUrl),
    text,
    model,
    inputTokens,
    outputTokens,
    tokensUsed: inputTokens + outputTokens,
  };
}
