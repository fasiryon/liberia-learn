import { CHAT_ROUTE, OTHER_MODELS, findModel, modelLifecycleWarnings, type LifecycleWarning } from "@/lib/ai/modelRegistry";

/** Free endpoints that list the models our account can call. They send no content and generate nothing. */
const LISTS = {
  openai: { key: "OPENAI_API_KEY", url: "https://api.openai.com/v1/models", headers: (key: string) => ({ Authorization: `Bearer ${key}` }) },
  groq: { key: "GROQ_API_KEY", url: "https://api.groq.com/openai/v1/models", headers: (key: string) => ({ Authorization: `Bearer ${key}` }) },
  grok: { key: "XAI_API_KEY", url: "https://api.x.ai/v1/models", headers: (key: string) => ({ Authorization: `Bearer ${key}` }) },
  anthropic: { key: "ANTHROPIC_API_KEY", url: "https://api.anthropic.com/v1/models?limit=1000", headers: (key: string) => ({ "x-api-key": key, "anthropic-version": "2023-06-01" }) },
  elevenlabs: { key: "ELEVENLABS_API_KEY", url: "https://api.elevenlabs.io/v1/models", headers: (key: string) => ({ "xi-api-key": key }) },
} as const satisfies Record<string, { key: string; url: string; headers: (key: string) => Record<string, string> }>;

export type AvailabilityReport = { missing: string[]; unchecked: string[]; warnings: LifecycleWarning[] };

/** Asks each provider in use which models it still serves. A failed question is reported, never read as "available". */
export async function checkModelAvailability(now: Date = new Date()): Promise<AvailabilityReport> {
  const used = [...CHAT_ROUTE.map(name => ({ name: name as string, provider: findModel(name)!.provider as string })), ...Object.entries(OTHER_MODELS).map(([name, m]) => ({ name, provider: m.provider as string }))];
  const missing: string[] = [], unchecked: string[] = [];
  await Promise.all([...new Set(used.map(m => m.provider))].map(async provider => {
    const names = used.filter(m => m.provider === provider).map(m => m.name);
    const list = Object.hasOwn(LISTS, provider) ? LISTS[provider as keyof typeof LISTS] : null;
    const key = list && process.env[list.key];
    if (!list || !key) { unchecked.push(...names); return; }
    try {
      const response = await fetch(list.url, { headers: list.headers(key), signal: AbortSignal.timeout(15_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body = await response.json() as { data?: Array<{ id?: string }> } | Array<{ model_id?: string }>;
      const ids = new Set(Array.isArray(body) ? body.map(m => m.model_id) : body.data?.map(m => m.id));
      if (!ids.size) throw new Error("empty list");
      missing.push(...names.filter(name => !ids.has(name)));
    } catch { unchecked.push(...names); }
  }));
  return { missing, unchecked, warnings: modelLifecycleWarnings(now.toISOString().slice(0, 10), missing) };
}
