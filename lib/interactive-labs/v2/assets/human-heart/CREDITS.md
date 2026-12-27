# Human heart scan

- Work: Human Reference Atlas 3D reference organs, male heart v1.3 and male blood vasculature v1.3 (HuBMAP).
- Makers: Kristen Browne and Heidi Schlehlein.
- Sources: https://purl.humanatlas.io/ref-organ/heart-male/v1.3 and https://purl.humanatlas.io/ref-organ/blood-vasculature-male/v1.3
- Licence: Creative Commons Attribution 4.0, https://creativecommons.org/licenses/by/4.0/ (read from the atlas metadata on 24 December 2026).
- Changes by LiberiaLearn: fewer triangles at three levels of detail, parts joined into groups, colour, surface, fat, movement and blood paths. Those additions are teaching aids, not part of the scan.

The credit must stay visible wherever the heart is shown. The engine refuses a lab that uses a scan without one.
Rebuild: `node scripts/labs/bake-human-heart.mjs <heart.glb> <vessels.glb>`.
