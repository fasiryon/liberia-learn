/**
 * The live video class is off unless this setting is exactly "true" (owner decision 25 December 2026: hidden for the
 * pilot). Read by the screens and by every server route that sets up, starts, lists or joins one, so an old link or
 * notification cannot open a class either. Ending a class always works. The literal name lets Next.js put it in the client bundle.
 */
export const liveClassOn = (): boolean => process.env.NEXT_PUBLIC_ENABLE_LIVE_CLASS?.trim() === "true";
export const LIVE_CLASS_OFF = "Live video classes are not available.";
