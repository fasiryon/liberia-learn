"use client";
import { useEffect, useState, type ReactNode } from "react";
import { loadChunkWithRetry } from "@/lib/interactive-labs/v2/loadChunk";
import { isScanLoaded, loadScan, scanAssets, type ScanDetail } from "@/lib/interactive-labs/v2/fidelity/geometry/scans";
import { extensions } from "@/lib/interactive-labs/v2/fidelity/extensions";
import type { HighFidelitySpec } from "@/lib/interactive-labs/v2/fidelity/types";

/**
 * Holds a WebGL renderer back until the lab's scanned shapes are in memory at this detail. The 2D view of the same
 * state stays up meanwhile. A shape that cannot load throws to the scene's load boundary, which steps the lab down.
 */
export function ScanGate({ spec, detail, children }: { spec: HighFidelitySpec | undefined; detail: ScanDetail; children: ReactNode }) {
  const assets = scanAssets(spec?.components ?? []), missing = assets.filter((asset) => !isScanLoaded(asset, detail) || !extensions.overlay).join(",");
  const [, setLoads] = useState(0);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    if (!missing) return;
    let live = true;
    Promise.all([loadChunkWithRetry(() => import("./calloutOverlay")).then((names) => { extensions.overlay = names.createCalloutOverlay; }), ...missing.split(",").map((asset) => loadChunkWithRetry(() => loadScan(asset, detail)))]).then(() => { if (live) setLoads((count) => count + 1); }, (reason) => { if (live) setError(reason ?? new Error("scan_load_failed")); });
    return () => { live = false; };
  }, [missing, detail]);
  // The light surface follows in the background: names and clicks use it, and a later step down works offline.
  const all = assets.join(",");
  useEffect(() => { if (!missing && all) for (const asset of all.split(",")) void loadScan(asset, "LOW").catch(() => undefined); }, [missing, all]);
  if (error) throw error;
  return missing ? null : <>{children}</>;
}
