# Mount Coffee Control Room: design

Status: built on a branch and tested there. Not reviewed by the lab specialists, not accepted, not released. The live site still has version 1.1.0.

**What the pupil does.** Runs the station for one year, in six turns of two months. Each turn: decide who gets power (hospital, four neighbourhoods, four markets, a factory), whether to burn backup fuel, and whether to stop the worn machine for a repair. Then run the two months. Ask for too much and everything goes dark, the hospital too. After six turns: a year table and written questions, which a teacher marks. The lab gives no mark.

**Grade 9 first.** Before each turn the pupil says whether the plan will be enough: yes, no or not sure. Working out the river's power is optional, with a calculator; a wrong number never holds a pupil back. Course places: Science unit 5 and Engineering unit 5. A Grade 4 edition waits for a unit.

**Honest words, always on screen.** "City needs, fuel and the worn machine are made up." Real: four machines of 22 MW, about 107.5 m³/s each, 23.1 m of fall, and no water kept from one season to the next.

## It stays inside the lab engine

| Need | How |
|---|---|
| A year in turns | RX-009 (built): `spec.turns`, one new action `finish-turn`. The state keeps each turn's plan, and the last 20 turns that stopped with their plans; results are always worked out again. The server refuses a saved year the rules could not give. |
| Saving, access, versions, evidence | Unchanged: `acceptLabAction`, `checkpointSession`, `restoreOwnSession`, the events route. |
| The valley the owner approved | RX-010 (built): `ownParts.ts`. A lab may bring its own scene for Best and Good picture, and its own panel, loaded only with that lab. The scene reads the state and sends ordinary actions; it decides nothing. If it cannot load, the simple picture goes on with the same year. |
| Weak devices | Simple and Flat picture use today's Mount Coffee parts, driven by the same year. |
| The plan panel and year table | Travel with this lab, like the Grade 7 work tools. |

Same id `mount-coffee-hydropower`, new version 2.0.0, so course links hold. Work saved in 1.1.0 does not open in 2.0.0, and a teacher's old link gives no questions until it is renewed. Version 1.1.0 stays until this one is tested, reviewed and released.

## Size

The sample is one 16.7 MB file; 9.4 MB of its pictures were two sky files. As ordinary pictures holding the same light they are 0.2 MB, and the page is 4.2 MB. Compared in the same scene, the mean difference is 0.28 (rain) and 0.14 (dry season) out of 255.

Loading in stages: the flat picture at once; then the valley with surfaces and one sky; then the second sky, before the dry season. Pictures are built files, so the service worker keeps them for use without a connection (`e2e/labs-offline`).

Measured on 28 December 2026: 22 pictures, 2.45 MB; the whole package for Best is 3.2 MB (limit 5 MB). Without 3D the lab is 201 KB (limit 307 KB). Good picture keeps every picture at 1,024 pixels or less in memory.

## Open

- **Drawing load.** The valley draws 614,000 triangles and 394 calls a frame at Best, and 367,000 and 394 at Good. The shared limits are 100,000 and 120, and 60,000 and 90. The budget test counts the parts of the simple picture, so it does not see this. A slow device first lowers the sharpness, then steps down by itself. Needs the performance review and real school devices.
- **The simple picture is plain** beside the valley, and many school phones will get it.
- Science wording, with the made-up solar card in the last turn, waits for T2.
- Course places in Science 5 and Engineering 5 need accepted lessons first.

## Before it may replace anything

Model checked against 1.1.0's numbers; keyboard, phone, reduced motion, both offline cases; pictures beside the sample for the owner; pedagogy, science, visual, interaction and performance reviews; Atlas and CoS on an exact commit; then the owner's yes for that commit.
