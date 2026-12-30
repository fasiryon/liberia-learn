# RX-008: Built surfaces

- **Status:** IMPLEMENTED. Independent review **not done**.
- **Filed by:** T1 on 2026-12-28 for `g9-lifting-lever`.

## What
`ComponentDefinition.finish` accepts `timber`, `concrete`, `steel` and `earth` beside the living surfaces of the heart. Each adds colour, roughness and small bumps in the shader. There are no picture files.

- The pattern is measured in scene units, so a long beam and a short leg have the same grain.
- `earth` turns to grass away from the middle of the yard.
- HIGH and STANDARD only. LOW and FALLBACK_2D keep the plain colour, so no instruction may depend on a finish.

## Files
`fidelity/types.ts`, `components/interactive-labs/v2/threeFinish.ts`.
