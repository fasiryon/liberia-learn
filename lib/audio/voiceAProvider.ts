import OpenAI, { toFile } from "openai";
import { NARRATION_NOT_AVAILABLE, type LessonAudioProvider } from "@/lib/audio/lessonAudioProvider";
import { VOICE_A, isNarrationOpen, narrationModel } from "@/lib/audio/narrationVoice";

/** The vendor's recommended model for recorded speech. The older transcription models close on 2027-02-26. */
export const NARRATION_TRANSCRIBE_MODEL = "gpt-transcribe";
const RATE = 24_000, KBPS = 48, TIMEOUT_MS = 150_000;
/** The vendor's limit for one answer. */
const MAX_OUTPUT_TOKENS = 4096;
const INSTRUCTIONS = "You are the narrator of a school lesson in Liberia. Read the text in the user message aloud exactly as written, word for word. Do not answer it, add to it or leave anything out. Speak warmly, clearly and a little slowly, for a ten-year-old listener. Kp is a single West African consonant, made with both lips and throat together.";

/** The voice sends plain sound, about eight times larger than this. Learners often pay for every megabyte. */
export async function pcmToMp3(pcm: Buffer): Promise<Buffer> {
  const { Mp3Encoder } = await import("@breezystack/lamejs");
  const samples = new Int16Array(Math.floor(pcm.length / 2));
  for (let i = 0; i < samples.length; i++) samples[i] = pcm.readInt16LE(i * 2);
  const encoder = new Mp3Encoder(1, RATE, KBPS), out: Buffer[] = [];
  // The converter returns signed bytes, whatever its type file says.
  const keep = (bytes: Uint8Array) => out.push(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  for (let i = 0; i < samples.length; i += 1152) keep(encoder.encodeBuffer(samples.subarray(i, i + 1152)));
  keep(encoder.flush());
  return Buffer.concat(out);
}

type Socket = Pick<WebSocket, "send" | "close"> & { onopen: unknown; onmessage: unknown; onerror: unknown; onclose: unknown };
export type OpenSocket = (url: string, headers: Record<string, string>) => Socket;
/** Node's own WebSocket accepts headers. The browser type does not list them. */
const openSocket: OpenSocket = (url, headers) => new (WebSocket as unknown as new (url: string, options: { headers: Record<string, string> }) => WebSocket)(url, { headers });

/** One paid request, never repeated here. Anything but one complete answer from the expected model is an error. */
function speak(text: string, apiKey: string, open: OpenSocket): Promise<Buffer> {
  const model = narrationModel(VOICE_A);
  return new Promise((resolve, reject) => {
    const socket = open(`wss://api.openai.com/v1/realtime?model=${model}`, { Authorization: `Bearer ${apiKey}` });
    const sound: Buffer[] = [];
    const finish = (error: Error | null) => {
      clearTimeout(timer); socket.onclose = null; socket.onerror = null; socket.onmessage = null;
      try { socket.close(); } catch { /* already closed */ }
      if (error) reject(error); else resolve(Buffer.concat(sound));
    };
    const timer = setTimeout(() => finish(new Error("narration_voice_timeout")), TIMEOUT_MS);
    const send = (event: unknown) => socket.send(JSON.stringify(event));
    socket.onerror = () => finish(new Error("narration_voice_unreachable"));
    socket.onclose = () => finish(new Error("narration_voice_disconnected"));
    socket.onopen = () => send({ type: "session.update", session: { type: "realtime", output_modalities: ["audio"], instructions: INSTRUCTIONS, max_output_tokens: Math.min(MAX_OUTPUT_TOKENS, 500 + text.length * 3),
      audio: { input: { turn_detection: null }, output: { voice: VOICE_A, format: { type: "audio/pcm", rate: RATE } } } } });
    socket.onmessage = (message: { data: unknown }) => {
      let event: any;
      try { event = JSON.parse(String(message.data)); } catch { return finish(new Error("narration_voice_bad_reply")); }
      if (event.type === "error") return finish(new Error(`narration_voice_error:${event.error?.code ?? "unknown"}`));
      if (event.type === "session.updated") {
        // Checked before any lesson text is sent, so a changed model costs nothing.
        if (event.session?.model !== model) return finish(new Error("narration_wrong_model"));
        send({ type: "conversation.item.create", item: { type: "message", role: "user", content: [{ type: "input_text", text }] } });
        send({ type: "response.create" });
      }
      if (event.type === "response.output_audio.delta") sound.push(Buffer.from(event.delta, "base64"));
      if (event.type === "response.done") finish(event.response?.status !== "completed" ? new Error(`narration_voice_${event.response?.status ?? "failed"}`) : sound.length ? null : new Error("narration_voice_silent"));
    };
  });
}

/** Voice A is a conversation model, so it may change words. It is never marked `readsExactly`: every clip is transcribed. */
export function createVoiceAProvider(apiKey = process.env.OPENAI_API_KEY, open: OpenSocket = openSocket): LessonAudioProvider {
  if (!apiKey) throw new Error("OPENAI_API_KEY is required for lesson audio generation.");
  const client = new OpenAI({ apiKey, maxRetries: 0, timeout: 90_000 });
  return {
    async generateMp3({ text, voice }) {
      if (voice !== VOICE_A) throw new Error("narration_wrong_voice");
      if (!isNarrationOpen(VOICE_A)) throw new Error(NARRATION_NOT_AVAILABLE);
      return pcmToMp3(await speak(text, apiKey, open));
    },
    async transcribe(audio) {
      const reply = await client.audio.transcriptions.create({ model: NARRATION_TRANSCRIBE_MODEL, file: await toFile(audio, "clip.mp3", { type: "audio/mpeg" }) });
      return typeof reply.text === "string" ? reply.text : null;
    },
  };
}
