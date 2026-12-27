# Runtime extension: scanned specimens

Adds what a lab needs to show one real object well. Every feature is optional, and older labs are unchanged.

| Feature | Where | Rule |
| --- | --- | --- |
| Scanned shape | `{ kind: "scan", asset, part }` in `fidelity/geometry/scans.ts` | Bounds, counts and the 2D outline are always available. Surfaces load as one file per detail before the renderer starts (`ScanGate.tsx`). A scan that is not loaded throws. |
| Finish | `finish: "muscle" \| "vessel" \| "valve"` | HIGH and STANDARD only, no textures. The part paints its own cut face, so it needs no section cap. |
| Pulse | `pulses` | The simulation gives the rate. At most 20% of size. Reduced motion stops it. |
| Slice | `slicesComponentIds` on a cutaway | The part is cut but stays selectable. The 2D view fades it instead. |
| Scene view | `view` on a guided step or mode start | Opens or closes a cutaway, takes parts apart and shows flows. |
| Backdrop | `environment: "SPECIMEN"` | Warm and light, no floor. HIGH adds room reflections and shadows. |
| Side names | `fidelity/callouts.ts`, with SPECIMEN | Names sit at the sides with a line to the part. Only parts that can be seen are named, on the spot that shows. |
| Curved path | `path` on a flow, from `curveThrough` | Passes through every node as a smooth curve; worked out once. |
| Credit | `credit` | Required with a scan and always on screen. |

A specimen scene shows no control parts, lamps, spin marks or cue arrows.

Most labs use none of this, so the renderers hold only a small socket (`fidelity/extensions.ts`). The scan, pulse and name code loads with the lab that needs it.

Clicking a scanned part goes by its surface, because boxes of wrapped parts overlap everywhere.
