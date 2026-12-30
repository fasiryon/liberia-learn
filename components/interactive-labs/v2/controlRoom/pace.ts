const TOO_SLOW_S = 0.5, ENOUGH = 4, FORGET = 0.25;

/**
 * Says once that this device cannot draw the picture. Each picture that took more than half a second counts; each quick
 * one takes a quarter back, because a computer without a graphics card mixes them. A few long gaps are normal while the
 * first pictures are prepared, or when the pupil comes back to the page.
 */
export function stallCounter() {
  let slow = 0, told = false;
  return (seconds: number): boolean => {
    slow = seconds > TOO_SLOW_S ? slow + 1 : Math.max(0, slow - FORGET);
    if (told || slow < ENOUGH) return false;
    return told = true;
  };
}

/** True when the processor would have to draw the 3D picture: there is no graphics card, or the browser may not use it. */
export function drawnByProcessor(gl: Pick<WebGLRenderingContext, "getExtension" | "getParameter">): boolean {
  const info = gl.getExtension("WEBGL_debug_renderer_info") as { UNMASKED_RENDERER_WEBGL: number } | null;
  return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : 0x1f01) ?? ""));
}
