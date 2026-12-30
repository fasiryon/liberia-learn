# RX-007: Parts placed by the model

- **Status:** IMPLEMENTED. Independent review **not done**.
- **Filed by:** T1 on 2026-12-28 for `g9-lifting-lever`.

## Why
A pose blends a part between two fixed places. A beam that tilts about a pivot the pupil can move has no two fixed places: blending would bend the beam and lift it off its pivot.

## API
`HighFidelitySpec.stateMotion?: { quantityIds: string[]; place(quantities): Record<componentId, Partial<Transform>> }`

- `quantityIds` names the model quantities that ease on screen. `place` turns them into transforms.
- The numbers ease, not the transforms, so a rigid part stays rigid in every frame.
- The eased copy (`FidelityState.shown`) is display only. It is never stored, sent or checked. Checks read the settled model.
- Reduced motion goes straight to the end.

## Authoring gate
Rejects an unknown quantity, an unknown part, and a transform that is not three finite numbers per axis.

## Files
`fidelity/placedParts.ts` holds the code and plugs into `fidelity/extensions.ts`, as `pulse.ts` does. A lab that places parts calls `withPlacedParts()`. The renderers hold two calls: `easeShown` in `presentation.ts` and `placeParts` in `renderList.ts`. `boundary.ts` holds the gate. A lab without `stateMotion` takes the old path.

## Size
The LOW renderer chunk had 4 bytes left under its ceiling of 72,000. Three repeated checks and one repeated matrix in `renderList.ts` became two small helpers with the same limits, and the chunk is now 71,980 bytes. No ceiling was raised.
