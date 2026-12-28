// Turns the Human Reference Atlas male heart and vessels (CC BY 4.0, see lib/interactive-labs/v2/assets/human-heart/
// CREDITS.md) into the lab engine's scan files. Usage: node scripts/labs/bake-human-heart.mjs <heart.glb> <vessels.glb>
import fs from "node:fs";
import { MeshoptSimplifier as Simplifier } from "three/examples/jsm/libs/meshopt_simplifier.module.js";
await Simplifier.ready;
const [, , heartFile, vesselFile] = process.argv, OUT = "lib/interactive-labs/v2/assets/human-heart/";
const SCALE = 30, CENTRE = [0.015, 0.492, 0.025];

function readGlb(file) {
  const bytes = fs.readFileSync(file), jsonLength = bytes.readUInt32LE(12), json = JSON.parse(bytes.toString("utf8", 20, 20 + jsonLength)), bin = bytes.subarray(28 + jsonLength), meshes = {};
  const view = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const accessor = (index) => {
    const a = json.accessors[index], v = json.bufferViews[a.bufferView], size = { SCALAR: 1, VEC3: 3 }[a.type], width = { 5126: 4, 5125: 4, 5123: 2 }[a.componentType];
    const read = { 5126: "getFloat32", 5125: "getUint32", 5123: "getUint16" }[a.componentType], start = (v.byteOffset || 0) + (a.byteOffset || 0), stride = v.byteStride || size * width;
    return Array.from({ length: a.count * size }, (_, i) => view[read](start + Math.floor(i / size) * stride + (i % size) * width, true));
  };
  for (const node of json.nodes) if (node.mesh != null) {
    const points = [], indices = [];
    for (const part of json.meshes[node.mesh].primitives) { const base = points.length / 3; for (const x of accessor(part.attributes.POSITION)) points.push(x); for (const x of accessor(part.indices)) indices.push(x + base); }
    meshes[node.name.replace("VH_M_", "")] = { points, indices };
  }
  return meshes;
}
const source = { ...readGlb(heartFile), ...readGlb(vesselFile) };

// part: [[atlas names, share of triangles, tint]]. Tint 0 = the part itself, 1 = small vein, 2 = cords and papillary muscle.
const PARTS = {
  ra: [[["right_cardiac_atrium"], 9]], la: [[["left_cardiac_atrium"], 9], [["coronary_sinus"], 0.9, 1]],
  rv: [[["heart_right_ventricle"], 11], [["anterior_cardiac_vein", "small_cardiac_vein"], 1.5, 1], [["papillary_muscle_of_heart_anterior", "papillary_muscle_of_heart_medial", "papillary_muscle_of_heart_posterior"], 0.9, 2]],
  lv: [[["heart_left_ventricle"], 9], [["great_cardiac_vein", "middle_cardiac_vein"], 1.2, 1], [["papillary_muscle_of_heart_anterolateral", "papillary_muscle_of_heart_posteromedial"], 0.9, 2]],
  sep: [[["interventricular_septum"], 5]], tri: [[["tricuspid_valve"], 3.5]], mit: [[["mitral_valve"], 3]], aov: [[["aortic_valve"], 2.2]], pul: [[["pulmonary_valve"], 2.5]],
  svc: [[["superior_vena_cava"], 2.2]], ivc: [[["inferior_vena_cava_a"], 1.6]], pa: [[["pulmonary_trunk", "pulmonary_artery_L", "pulmonary_artery_R"], 6]],
  pv: [[["pulmonary_vein_R_inf", "pulmonary_vein_R_sup", "pulmonary_vein_L_inf", "pulmonary_vein_L_sup"], 4]],
  ao: [[["ascending_aorta", "aortic_arch", "descending_aorta_a", "brachiocephalic_artery_a", "left_common_carotid_artery_a", "left_subclavian_artery_a"], 7]],
  corL: [[["left_coronary_artery", "diagonal_branch_of_anterior_descending_branch_of_left_coronary_artery"], 4.6]], corR: [[["right_coronary_artery"], 5]],
};

function welded(names) {
  const seen = new Map(), points = [], indices = [];
  for (const name of names) {
    const mesh = source[name]; if (!mesh) throw new Error(`missing ${name}`);
    const at = [];
    for (let i = 0; i < mesh.points.length; i += 3) { const p = [0, 1, 2].map((q) => (mesh.points[i + q] - CENTRE[q]) * SCALE), key = p.map((v) => Math.round(v * 2000)).join(); if (!seen.has(key)) { seen.set(key, points.length / 3); points.push(...p); } at.push(seen.get(key)); }
    for (let i = 0; i < mesh.indices.length; i += 3) { const t = [at[mesh.indices[i]], at[mesh.indices[i + 1]], at[mesh.indices[i + 2]]]; if (new Set(t).size === 3) indices.push(...t); }
  }
  return { points, indices };
}
function simplified(mesh, triangles, error) {
  const index = new Uint32Array(mesh.indices), [kept] = index.length / 3 > triangles ? Simplifier.simplify(index, new Float32Array(mesh.points), 3, Math.round(triangles) * 3, error, []) : [index];
  const used = new Map(), points = [], indices = [];
  for (const v of kept) { if (!used.has(v)) { used.set(v, points.length / 3); points.push(...mesh.points.slice(v * 3, v * 3 + 3)); } indices.push(used.get(v)); }
  return { points, indices };
}
const base64 = (array) => Buffer.from(array.buffer, array.byteOffset, array.byteLength).toString("base64");

/** Outline of a part seen from the front, for the 2D view: fill a grid, walk its edge, keep the corners that matter. */
function outline({ points, indices }, at) {
  const N = 96, lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
  for (let i = 0; i < points.length; i += 3) for (const q of [0, 1]) { lo[q] = Math.min(lo[q], points[i + q]); hi[q] = Math.max(hi[q], points[i + q]); }
  const step = Math.max(hi[0] - lo[0], hi[1] - lo[1]) / (N - 4), grid = new Uint8Array(N * N), cell = (v, q) => (v - lo[q]) / step + 2;
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => [cell(points[indices[i + k] * 3], 0), cell(points[indices[i + k] * 3 + 1], 1)]);
    for (const [x, y] of [a, b, c]) grid[Math.floor(y) * N + Math.floor(x)] = 1;
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]); if (Math.abs(area) < 1e-9) continue;
    for (let y = Math.floor(Math.min(a[1], b[1], c[1])); y <= Math.max(a[1], b[1], c[1]); y++) for (let x = Math.floor(Math.min(a[0], b[0], c[0])); x <= Math.max(a[0], b[0], c[0]); x++) {
      const px = x + 0.5, py = y + 0.5, u = ((b[0] - px) * (c[1] - py) - (c[0] - px) * (b[1] - py)) / area, v = ((c[0] - px) * (a[1] - py) - (a[0] - px) * (c[1] - py)) / area;
      if (u >= -0.05 && v >= -0.05 && u + v <= 1.05) grid[y * N + x] = 1;
    }
  }
  // Largest connected patch, then Moore boundary walk.
  const label = new Int32Array(N * N); let best = 0, bestSize = 0, next = 0;
  for (let s = 0; s < N * N; s++) if (grid[s] && !label[s]) { next++; let size = 0; const stack = [s]; label[s] = next; while (stack.length) { const p = stack.pop(); size++; for (const d of [1, -1, N, -N, N + 1, N - 1, -N + 1, -N - 1]) if (grid[p + d] && !label[p + d]) { label[p + d] = next; stack.push(p + d); } } if (size > bestSize) { bestSize = size; best = next; } }
  const inside = (x, y) => label[y * N + x] === best, ring = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const first = label.indexOf(best); let x = first % N, y = Math.floor(first / N), dir = 0; const start = [x, y], path = [];
  for (let guard = 0; guard < 4000; guard++) { path.push([x, y]); let moved = false; for (let k = 0; k < 8; k++) { const d = (dir + 6 + k) % 8; if (inside(x + ring[d][0], y + ring[d][1])) { x += ring[d][0]; y += ring[d][1]; dir = d; moved = true; break; } } if (!moved || (x === start[0] && y === start[1] && path.length > 2)) break; }
  const keep = (line, tolerance) => { if (line.length < 3) return line; const [a, b] = [line[0], line[line.length - 1]], len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; let far = 0, at2 = 0; line.forEach((p, i) => { const d = Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-9 ? Math.hypot(p[0] - a[0], p[1] - a[1]) : Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / len; if (d > far) { far = d; at2 = i; } }); return far > tolerance ? [...keep(line.slice(0, at2 + 1), tolerance).slice(0, -1), ...keep(line.slice(at2), tolerance)] : [a, b]; };
  const half = Math.floor(path.length / 2);
  return [...keep(path.slice(0, half + 1), 0.9).slice(0, -1), ...keep([...path.slice(half), path[0]], 0.9).slice(0, -1)].map(([gx, gy]) => [+((gx + 0.5 - 2) * step + lo[0] - at[0]).toFixed(3), +((gy + 0.5 - 2) * step + lo[1] - at[1]).toFixed(3)]);
}

const meta = { parts: {}, lines: {} }, frames = {};
const vesselPoints = ["left_coronary_artery", "diagonal_branch_of_anterior_descending_branch_of_left_coronary_artery", "right_coronary_artery", "great_cardiac_vein", "middle_cardiac_vein", "anterior_cardiac_vein", "small_cardiac_vein", "coronary_sinus"].flatMap((name) => { const { points } = welded([name]), r = []; for (let i = 0; i < points.length; i += 30) r.push(points.slice(i, i + 3)); return r; });
for (const [detail, perShare, error] of [["high", 470, 0.03], ["standard", 290, 0.05], ["low", 112, 0.12]]) {
  const parts = {}; let total = 0;
  for (const [id, pieces] of Object.entries(PARTS)) {
    const points = [], indices = [], tint = [];
    for (const [names, share, kind = 0] of pieces) { const piece = simplified(welded(names), share * perShare, error), base = points.length / 3; points.push(...piece.points); indices.push(...piece.indices.map((v) => v + base)); for (let i = 0; i < piece.points.length / 3; i++) tint.push(kind); }
    if (!frames[id]) { const lo = [9, 9, 9], hi = [-9, -9, -9]; points.forEach((v, k) => { lo[k % 3] = Math.min(lo[k % 3], v); hi[k % 3] = Math.max(hi[k % 3], v); }); const at = lo.map((v, k) => +((v + hi[k]) / 2).toFixed(4)); frames[id] = { at, half: +(Math.max(...hi.map((v, k) => (v - lo[k]) / 2)) * 1.03).toFixed(4) }; meta.parts[id] = { at, box: hi.map((v, k) => +((v - lo[k]) / 2).toFixed(3)), triangles: {}, outline: outline({ points, indices }, at) }; }
    const { at, half } = frames[id];
    // Fat lies in the grooves, along the heart's own vessels. It is a surface colour, so only the detailed model has it.
    const fat = detail !== "low" && ["ra", "la", "rv", "lv"].includes(id) ? Uint8Array.from({ length: points.length / 3 }, (_, k) => { let d = 9; for (const q of vesselPoints) d = Math.min(d, (q[0] - points[k * 3]) ** 2 + (q[1] - points[k * 3 + 1]) ** 2 + (q[2] - points[k * 3 + 2]) ** 2); return tint[k] ? 0 : 255 * Math.max(0, Math.min(1, 1 - (Math.sqrt(d) - 0.06) / 0.34)); }) : null;
    parts[id] = { half, p: base64(Int16Array.from(points, (v, k) => Math.max(-32767, Math.min(32767, Math.round((v - at[k % 3]) / half * 32767))))), i: base64(Uint16Array.from(indices)), ...(fat ? { fat: base64(fat) } : {}), ...(detail !== "low" && tint.some(Boolean) ? { tint: base64(Uint8Array.from(tint)) } : {}) };
    meta.parts[id].triangles[detail] = indices.length / 3; total += indices.length / 3;
  }
  fs.writeFileSync(`${OUT}${detail}.json`, JSON.stringify({ parts })); console.log(detail, "triangles", total, "bytes", fs.statSync(`${OUT}${detail}.json`).size);
}
// Middle lines for the blood paths.
const middle = (name, axis, from, to, steps) => { const { points } = source[name], line = []; for (let s = 0; s < steps; s++) { const a = from + (to - from) * s / steps, b = from + (to - from) * (s + 1) / steps, sum = [0, 0, 0]; let n = 0; for (let i = 0; i < points.length; i += 3) if (points[i + axis] >= Math.min(a, b) && points[i + axis] <= Math.max(a, b)) { n++; for (const q of [0, 1, 2]) sum[q] += points[i + q]; } if (n) line.push(sum.map((v, q) => +((v / n - CENTRE[q]) * SCALE).toFixed(3))); } return line; };
Object.assign(meta.lines, { svc: middle("superior_vena_cava", 1, 0.566, 0.499, 5), ivc: middle("inferior_vena_cava_a", 1, 0.4, 0.457, 3), trunk: middle("pulmonary_trunk", 1, 0.508, 0.54, 3), paL: middle("pulmonary_artery_L", 0, 0.018, 0.057, 4), asc: middle("ascending_aorta", 1, 0.5, 0.538, 4), arch: middle("aortic_arch", 2, 0.034, -0.024, 6), desc: middle("descending_aorta_a", 1, 0.54, 0.402, 6), pvL: middle("pulmonary_vein_L_sup", 0, 0.047, 0.032, 3) });
fs.writeFileSync(`${OUT}meta.json`, JSON.stringify(meta)); console.log("meta bytes", fs.statSync(`${OUT}meta.json`).size, Object.entries(meta.parts).map(([k, v]) => `${k}:${v.triangles.high}/${v.triangles.low}/${v.outline.length}`).join(" "));
