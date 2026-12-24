/**
 * Reads a chosen video file's length in the browser, in whole seconds rounded up.
 * Resolves to null when the browser cannot tell, so the caller can refuse the upload with a clear message.
 */
export function readVideoDuration(file: Blob, timeoutMs = 15000): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const el = document.createElement("video");
    let settled = false;
    const finish = (seconds: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      el.removeAttribute("src");
      URL.revokeObjectURL(url);
      resolve(seconds);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    const check = () => {
      if (Number.isFinite(el.duration) && el.duration > 0) finish(Math.ceil(el.duration));
    };
    el.preload = "metadata";
    el.onloadedmetadata = () => {
      check();
      // Recorded WebM files report an endless length until the player looks for the end.
      if (!settled && el.duration === Number.POSITIVE_INFINITY) el.currentTime = Number.MAX_SAFE_INTEGER;
    };
    el.ondurationchange = check;
    el.onerror = () => finish(null);
    el.src = url;
  });
}
