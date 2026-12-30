import { isAiTutorFlagEnabled } from "@/lib/flags";
import { isRagTutorEnabled } from "@/lib/serverFlags";

/** The one question every page and route asks before it shows or runs the AI helper. */
export async function isAiHelperOpen(): Promise<boolean> {
  return isRagTutorEnabled() && await isAiTutorFlagEnabled();
}
