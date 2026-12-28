# Mount Coffee Control Room: design

Status: design, with the rules of the year built and tested. No page uses it. Specialist reviews not done.

**What the pupil does.** Runs the station for one year, in six turns of two months. Each turn: decide who gets power (hospital, four neighbourhoods, four markets, a factory), whether to burn backup fuel, and whether to stop the worn machine for a repair. Then run the two months. Ask for too much and everything goes dark, the hospital too. After six turns: a year table and written questions, which a teacher marks. The lab gives no mark.

**Grade 9 first.** The pupil works out the river's power before each turn. Course places: Science unit 5 and Engineering unit 5. A Grade 4 edition waits for a unit.

**Honest words, always on screen.** "City needs, fuel and the worn machine are made up." Real: four machines of 22 MW, about 107.5 m³/s each, 23.1 m of fall, and no water kept from one season to the next.

## It stays inside the lab engine

| Need | How |
|---|---|
| A year in turns | RX-009 (built): `spec.turns`, one new action `finish-turn`. The state keeps each turn's plan; results are always worked out again. The server refuses a saved year the rules could not give. |
| Saving, access, versions, evidence | Unchanged: `acceptLabAction`, `checkpointSession`, `restoreOwnSession`, the events route. |
| The valley the owner approved | RX-010 (next): a lab may bring its own scene for Best and Good picture, loaded only with that lab. It reads the state and sends ordinary actions; it decides nothing. |
| Weak devices | Simple and Flat picture use today's Mount Coffee parts, driven by the same year. |
| The plan panel and year table | Travel with this lab, like the Grade 7 work tools. |

Same id `mount-coffee-hydropower`, new version 2.0.0, so course links hold. Work saved in 1.1.0 does not open in 2.0.0, and a teacher's old link gives no questions until it is renewed. Version 1.1.0 stays until this one is tested, reviewed and released.

## Size

The sample is one 16.7 MB file; 9.4 MB of its pictures were two sky files. As ordinary pictures holding the same light they are 0.2 MB, and the page is 4.2 MB. Compared in the same scene, the mean difference is 0.28 (rain) and 0.14 (dry season) out of 255.

Loading in stages: the flat picture at once; then the valley with surfaces and one sky; then the second sky, before the dry season. Pictures are built files, so the service worker keeps them for use without a connection. Target: under 3 MB for Best picture, less for Good. The 300 KB limit without 3D holds for this lab too.

## Before it may replace anything

Model checked against 1.1.0's numbers; keyboard, phone, reduced motion, both offline cases; pictures beside the sample for the owner; pedagogy, science, visual, interaction and performance reviews; Atlas and CoS on an exact commit; then the owner's yes for that commit.
