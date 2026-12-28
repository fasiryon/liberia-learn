// Regenerate components/public/liberiaVisionMap.data.json, the small copy of the county map for the public front page.
// Usage: npx tsx scripts/public/generate-liberia-vision-map.ts
import { writeFileSync } from "node:fs";
import { buildVisionMap } from "@/lib/learner-experience/geography/visionMap";

const data = buildVisionMap();
writeFileSync("components/public/liberiaVisionMap.data.json", JSON.stringify(data) + "\n");
console.log(data.viewBox.join(" "), JSON.stringify(data).length, data.counties.map((c) => `${c.id}@${c.step}`).join(" "));
