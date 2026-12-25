/**
 * Gives a first PIN from one page of this site to the card page it opened, in memory only.
 * The address carries a random name that works once. It never carries the PIN, and nothing is stored.
 */
const PATH = "/admin/credential-card";
const WAIT_FOR_CARD_MS = 2 * 60_000;
const WAIT_FOR_PIN_MS = 4_000;
const channel = (name: string) => new BroadcastChannel(`sign-in-card:${name}`);

/** Opens the card for one person and answers it once. Nobody asking within two minutes ends it. */
export function openSignInCard({ userId, pin }: { userId: string; pin: string }) {
  const name = crypto.randomUUID();
  const line = channel(name);
  const end = setTimeout(() => line.close(), WAIT_FOR_CARD_MS);
  line.onmessage = (event: MessageEvent) => {
    if (event.data?.ready !== userId) return;
    line.postMessage({ userId, pin });
    clearTimeout(end); line.close();
  };
  window.open(`${PATH}?userId=${encodeURIComponent(userId)}#${name}`, "_blank", "noopener,noreferrer");
}

/** Asks for the PIN. Answers null when nobody has it any more, as after a reload. Returns a way to stop asking. */
export function askForPin(userId: string, answer: (pin: string | null) => void) {
  const name = window.location.hash.slice(1);
  if (!name) { answer(null); return () => {}; }
  const line = channel(name);
  const stop = () => { clearTimeout(ask); clearTimeout(giveUp); line.close(); };
  line.onmessage = (event: MessageEvent) => {
    if (event.data?.userId !== userId || typeof event.data.pin !== "string") return;
    stop(); answer(event.data.pin);
  };
  // Asked a moment later, so a page that is set up twice in development asks once.
  const ask = setTimeout(() => line.postMessage({ ready: userId }), 0);
  const giveUp = setTimeout(() => { stop(); answer(null); }, WAIT_FOR_PIN_MS);
  return stop;
}
