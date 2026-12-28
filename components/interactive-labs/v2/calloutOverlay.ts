// DOM side of fidelity/callouts.ts, shared by both WebGL renderers. It redraws when the view or the parts change, never
// for the beat alone, and at most a few times a second while the learner turns the object.
import { placeCallouts, visibleAnchors, type Callout } from "@/lib/interactive-labs/v2/fidelity/callouts";
import type { NameOverlay } from "@/lib/interactive-labs/v2/fidelity/extensions";
import type { RenderList } from "@/lib/interactive-labs/v2/fidelity/renderList";
import type { Vec3 } from "@/lib/interactive-labs/v2/fidelity/math";

type Project = (point: Vec3) => { x: number; y: number; depth?: number } | null;
const REDRAW_MS = 160;
const SVG = "http://www.w3.org/2000/svg";

function elements(callouts: Callout[], width: number, height: number, phone: boolean): Element[] {
  const lines = document.createElementNS(SVG, "svg");
  lines.setAttribute("class", "pointer-events-none absolute inset-0"); lines.setAttribute("width", `${width}`); lines.setAttribute("height", `${height}`); lines.setAttribute("aria-hidden", "true");
  const names = callouts.map((callout) => {
    const name = document.createElement("span");
    name.textContent = callout.text; name.dataset.labSceneLabel = callout.id;
    name.className = `pointer-events-none absolute -translate-y-1/2 font-semibold leading-[1.15] ${phone ? "max-w-[25%] text-[11px]" : "max-w-[34%] text-[12px]"} ${callout.side === "right" ? `${phone ? "right-1.5" : "right-3"} text-right` : phone ? "left-1.5" : "left-3"} ${callout.highlighted ? "text-fuchsia-900 underline decoration-2 underline-offset-2" : "text-slate-800"}`;
    name.style.top = `${Math.round(callout.y)}px`;
    return name;
  });
  return [lines, ...names];
}

/** Lines need the drawn width of each name, so they are added once the names are on the page. */
function drawLines(layer: HTMLElement, callouts: Callout[]) {
  const lines = layer.querySelector("svg"), frame = layer.getBoundingClientRect();
  if (!lines) return;
  for (const callout of callouts) {
    const box = layer.querySelector(`[data-lab-scene-label="${callout.id}"]`)?.getBoundingClientRect();
    if (!box) continue;
    const from = callout.side === "left" ? box.right - frame.left + 5 : box.left - frame.left - 5, colour = callout.highlighted ? "#86198f" : "#64748b";
    const line = document.createElementNS(SVG, "path");
    line.setAttribute("d", `M${from.toFixed(1)} ${callout.y.toFixed(1)}L${callout.anchor.x.toFixed(1)} ${callout.anchor.y.toFixed(1)}`);
    line.setAttribute("stroke", colour); line.setAttribute("stroke-width", callout.highlighted ? "2" : "1"); line.setAttribute("fill", "none");
    const dot = document.createElementNS(SVG, "circle");
    dot.setAttribute("cx", callout.anchor.x.toFixed(1)); dot.setAttribute("cy", callout.anchor.y.toFixed(1)); dot.setAttribute("r", callout.highlighted ? "4" : "3"); dot.setAttribute("fill", "#fff"); dot.setAttribute("stroke", colour); dot.setAttribute("stroke-width", "1.5");
    lines.append(line, dot);
  }
}

export function createCalloutOverlay(): NameOverlay {
  let key = "", drawnAt = -Infinity, timer = 0;
  const overlay = {
    dispose: () => window.clearTimeout(timer),
    update(layer: HTMLElement, list: RenderList, project: Project, width: number, height: number) {
      const corners = ([[0, 0, 0], [1, 1, 1], [-1, 1, 2]] as Vec3[]).map(project).map((at) => at ? `${Math.round(at.x)},${Math.round(at.y)}` : "-");
      const next = [width, height, ...corners, ...list.items.map((item) => `${item.id}${+item.showLabel}${+item.inFocus}${+item.highlighted}${+!!item.clip}${(item.restMatrix ?? item.matrix).slice(12, 15).map((value) => value.toFixed(2))}`)].join("|");
      if (next === key) return;
      const wait = REDRAW_MS - (performance.now() - drawnAt);
      window.clearTimeout(timer);
      if (wait > 0) { timer = window.setTimeout(() => overlay.update(layer, list, project, width, height), wait); return; }
      key = next; drawnAt = performance.now();
      const phone = width < 500, items = phone ? list.items.map((item) => item.mobileLabel === false && !item.highlighted ? { ...item, showLabel: false } : item) : list.items;
      const callouts = placeCallouts(items, visibleAnchors(items, project, { width, height }), { width, height }, { perSide: phone ? 5 : 8, gap: phone ? 42 : 30, top: 24 });
      layer.replaceChildren(...elements(callouts, width, height, phone));
      drawLines(layer, callouts);
    },
  };
  return overlay;
}
