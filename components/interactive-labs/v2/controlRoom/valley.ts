/**
 * The Mount Coffee valley: river, dam, machine hall and city, drawn with three.js. It only draws. It is told what to show
 * through `sync`, and reports which place was tapped through `onPick`; it knows no rules and keeps no lab state.
 * One unit is about one metre. The look was approved by the owner on 26 December 2026; compare pictures before changing it.
 */
import * as T from "three";
import { Water } from "three/examples/jsm/objects/Water.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { drawnByProcessor, stallCounter } from "./pace";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { IMAGES } from "./images";

/** Size and foot of each baked tree picture, in the tree's own units. */
const TREE_FOOT: Record<string, number> = { palm: 0.8192430854803787, island_tree_02: 0.5704644093919043, pachira_aquatica_01: 0.2689435867137639 };
const V = (x, y, z) => new T.Vector3(x, y, z), clamp = T.MathUtils.clamp, ss = T.MathUtils.smoothstep, mix = T.MathUtils.lerp;
const DRY_SKY_TURN = 2.2, WET_SKY_TURN = 1.1;
let seed = 11;
const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
const h2 = (x, y) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
const vn = (x, y) => {
  const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v);
  return mix(mix(h2(i, j), h2(i + 1, j), a), mix(h2(i, j + 1), h2(i + 1, j + 1), a), b);
};
const fbm = (x, y) => vn(x, y) * 0.5 + vn(x * 2.1 + 5, y * 2.1) * 0.27 + vn(x * 4.3, y * 4.3 + 9) * 0.15 + vn(x * 9, y * 9) * 0.08;
// The river's middle line and half width, and the height of the water behind the dam.
const RIVER = [[-80, -20, 100], [-78, 60, 96], [-58, 145, 76], [5, 220, 62], [110, 268, 58], [260, 292, 58], [500, 312, 62], [1e3, 350, 70]], LAKE = 23;
const river = (x, z) => {
  let best = 1e9;
  for (let i = 0; i < RIVER.length - 1; i++) {
    const [a, b, w] = RIVER[i], [c, d, e] = RIVER[i + 1], t = clamp(((x - a) * (c - a) + (z - b) * (d - b)) / ((c - a) ** 2 + (d - b) ** 2), 0, 1);
    best = Math.min(best, Math.hypot(x - a - t * (c - a), z - b - t * (d - b)) - mix(w, e, t));
  }
  return best;
};
const town = (x, z) => ss(x, 95, 150) * (1 - ss(x, 520, 620)) * ss(z, -5, 35) * (1 - ss(z, 205, 235));
export const ground = (x, z) => {
  const n = fbm(x / 130 + 7, z / 130 + 3), n2 = fbm(x / 34, z / 34);
  let h;
  if (z < -2) {
    const e = Math.max(Math.abs(x + 60) - 232 - 50 * fbm(z / 90, 4), -(z + 620)), up = ss(e, -26, 22);
    h = mix(4, 27 + n2 * 6, up) + ss(e, 10, 420) * (120 * n + 25) * mix(1, ss(-z, -10, 330), ss(x, 40, 170));
  } else {
    const d = river(x, z);
    h = mix(-9, 6 + n2 * 2.2, ss(d, -18, 30)) + ss(d, 15, 150) * (12 * n + 7) + ss(d, 130, 620) * (125 * n + 10);
  }
  const t = town(x, z);
  if (t > 0) h = mix(h, 8.5 + (205 - z) * 0.115 + n2 * 1.1, t);
  const taper = 1 - ss(Math.abs(x + 60), 225, 290);
  const conc = x > -222 && x < -48 || x > -32 && x < 73;
  if (z > -14 && z < 62 && !conc && x < 175 && x > -300) h = Math.max(h, (z < 0 ? 25.5 : 25.5 - z * 0.47) * (x > 73 ? 1 : 1) * Math.max(taper, 0.92));
  if (x > -36 && x < 78 && z > 0 && z < 66) h = z > 58 ? Math.min(h, 1) : 2.2;
  if (conc && x < -40 && z > -3 && z < 30) h = -5;
  return h;
};
export type ValleyView = "valley" | "station" | "machines" | "city";
/** What the scene shows. Places: h0-h3 neighbourhoods, s0-s3 markets, hosp hospital, fact factory. */
export type ValleyState = Readonly<{ flow: number; run: readonly number[]; out: number; dark: number; spill: number; rain: number; dry: number }>;
export type ValleyOptions = Readonly<{ small: boolean; calm: boolean; onPick: (place: string, index: number) => void; onLost: () => void; onSlow?: () => void; /** The device cannot draw this at all: no smaller 3D picture helps. */ onStalled?: () => void }>;
export type Valley = ReturnType<typeof startValley>;

export function startValley(host: HTMLElement, { small, calm: startCalm, onPick, onLost, onSlow, onStalled }: ValleyOptions) {
  seed = 11;
  let calm = startCalm, stopped = false, raf = 0, awakeUntil = Infinity, active = true;
  /** With motion off the picture is drawn only while something changes. */
  const wake = () => { awakeUntil = performance.now() + 2500; };
  const R = new T.WebGLRenderer({ antialias: false, powerPreference: "high-performance", failIfMajorPerformanceCaveat: true });
  if (drawnByProcessor(R.getContext())) { R.dispose(); R.forceContextLoss(); throw new Error("no_graphics_card"); } // the pupil gets the simple picture at once
  R.setPixelRatio(Math.min(devicePixelRatio, small ? 1.25 : 1.5));
  R.toneMapping = T.ACESFilmicToneMapping;
  R.toneMappingExposure = 0.95;
  R.shadowMap.enabled = true;
  R.shadowMap.type = T.PCFShadowMap;
  R.localClippingEnabled = true;
  R.shadowMap.autoUpdate = false;
  R.info.autoReset = false;
  host.append(R.domElement);
  const S = new T.Scene(), cam = new T.PerspectiveCamera(36, 1.9, 1, 4e3), ctl = new OrbitControls(cam, R.domElement);
  Object.assign(ctl, { enableDamping: true, dampingFactor: 0.06, enablePan: false, maxPolarAngle: 1.5, minDistance: 40, maxDistance: 720, zoomSpeed: 0.6, rotateSpeed: 0.5 });
  const files = new T.LoadingManager(), load = new T.TextureLoader(files);
  const filesReady = new Promise<void>((done, failed) => { files.onLoad = () => { wake(); done(); }; files.onError = (url) => failed(new Error(`valley_file_missing: ${url}`)); });
  const pictures: T.Texture[] = [];
  /** Good picture keeps no picture wider than this in the graphics memory. */
  const widest = small ? 1024 : 2048;
  const tx = (k: string, rep = 1, srgb = false) => {
    const t = load.load(IMAGES[k], (one) => {
      const i = one.image as HTMLImageElement;
      if (i.width <= widest) return;
      const c = document.createElement("canvas");
      c.width = widest;
      c.height = Math.round(i.height * widest / i.width);
      c.getContext("2d")!.drawImage(i, 0, 0, c.width, c.height);
      (one as T.Texture).image = c;
      one.needsUpdate = true;
    });
    t.wrapS = t.wrapT = T.RepeatWrapping;
    t.repeat.set(rep, rep);
    t.anisotropy = 8;
    if (srgb) t.colorSpace = T.SRGBColorSpace;
    pictures.push(t);
    return t;
  };
  const pbr = (k: string, rep: number, o: T.MeshStandardMaterialParameters = {}) => new T.MeshStandardMaterial({ map: tx(k + "_c", rep, true), normalMap: tx(k + "_n", rep), roughnessMap: tx(k + "_r", rep), ...o });
  const pm = new T.PMREMGenerator(R), skies: Record<string, { bg: T.Texture; env: T.Texture }> = {};
  // The skies are ordinary pictures that hold the square root of the light, so 9 MB of light data travels as 0.2 MB.
  const hdr = async (k: string) => {
    const i = new Image();
    i.src = IMAGES[k];
    await i.decode();
    const c = document.createElement("canvas");
    c.width = Math.min(i.width, widest);
    c.height = Math.round(i.height * c.width / i.width);
    const g = c.getContext("2d", { willReadFrequently: true });
    g.translate(0, c.height);
    g.scale(1, -1);
    g.drawImage(i, 0, 0, c.width, c.height);
    const p = g.getImageData(0, 0, c.width, c.height).data, d = new Uint16Array(p.length), lut = Uint16Array.from({ length: 256 }, (_, v) => T.DataUtils.toHalfFloat(3.8 * (v / 255) ** 2)), one = T.DataUtils.toHalfFloat(1);
    for (let j = 0; j < p.length; j += 4) {
      d[j] = lut[p[j]];
      d[j + 1] = lut[p[j + 1]];
      d[j + 2] = lut[p[j + 2]];
      d[j + 3] = one;
    }
    const t = new T.DataTexture(d, c.width, c.height, T.RGBAFormat, T.HalfFloatType);
    t.minFilter = t.magFilter = T.LinearFilter;
    t.mapping = T.EquirectangularReflectionMapping;
    t.needsUpdate = true;
    return { bg: t, env: pm.fromEquirectangular(t).texture };
  };
  const sun = new T.DirectionalLight("#ffc48a", 2.2);
  sun.position.set(-380, 190, 210);
  sun.target.position.set(60, 0, 60);
  sun.castShadow = true;
  sun.shadow.mapSize.set(widest, widest);
  Object.assign(sun.shadow.camera, { left: -420, right: 480, top: 330, bottom: -330, near: 10, far: 1200 });
  sun.shadow.bias = -6e-4;
  sun.shadow.normalBias = 0.9;
  S.add(sun, sun.target);
  const onlyInMirror: T.Object3D[] = [], notInMirror: T.Object3D[] = [];
  const haze = S.fog = new T.FogExp2("#8794a0", 85e-5);
  {
    /**
     * Ground points stand close together where pupils look (dam, river, city) and further apart on the far hills. `near` and `far`
     * are counted in steps of one even grid, so the points that stay are exactly the points of that grid.
     */
    const land = (N: number, near: number, far: number) => {
    const M = Math.round(N * 0.8), line = (n: number, start: number, length: number, from: number, to: number) => {
      const o = [];
      for (let i = 0; i < n;) { const at = start + i / n * length; o.push(at); i += at >= from && at <= to ? near : far; }
      return [...o, start + length];
    };
    const xs = line(N, -810, 1900, -330, 600), zs = line(M, -830, 1500, -40, 330), W = xs.length - 1, H = zs.length - 1;
    const g = new T.PlaneGeometry(1, 1, W, H), p = g.attributes.position, m = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const x = xs[i % (W + 1)], z = zs[Math.floor(i / (W + 1))];
      p.setXYZ(i, x, 0, z);
      g.attributes.uv.setXY(i, (x + 810) / 1900, 1 - (z + 830) / 1500);
    }
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i), y = ground(x, z);
      p.setY(i, y);
      const t = town(x, z), d = z > 0 ? river(x, z) : 99;
      m[i * 3] = Math.max(t * (0.45 + 0.55 * vn(x / 14, z / 14)), z > -14 && z < 62 && x < 175 && x > -300 ? 0.25 : 0);
      m[i * 3 + 1] = Math.max((1 - ss(d, -2, 9)) * 0.8, z < 0 ? 1 - ss(y, 22, 26) : 0);
      m[i * 3 + 2] = vn(x / 60, z / 60);
    }
    g.setAttribute("m", new T.BufferAttribute(m, 3));
    g.computeVertexNormals();
    return g;
    };
    const mat = pbr("land", 1, { color: "#c2cda0" });
    for (const k of ["map", "normalMap", "roughnessMap"]) mat[k].repeat.set(62, 49);
    const dirt = tx("dirt_c", 1, true), rock = tx("rock_c", 1, true), leaf = tx("leaf_c", 1, true);
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { dirt: { value: dirt }, rock: { value: rock }, leaf: { value: leaf } });
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute vec3 m;varying vec3 vm;varying vec3 wp;varying float sl;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvm=m;wp=position;sl=normal.y;");
      s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nuniform sampler2D dirt,rock,leaf;varying vec3 vm;varying vec3 wp;varying float sl;").replace("#include <map_fragment>", "vec3 g1=texture2D(map,vMapUv).rgb,g2=texture2D(leaf,wp.xz/17.).rgb,d1=texture2D(dirt,wp.xz/38.).rgb*texture2D(dirt,wp.xz/9.).rgb*2.6,r1=texture2D(rock,vec2(wp.x+wp.z,wp.y*1.6)/30.).rgb;vec3 c=mix(g1,g2*vec3(.75,.85,.5),smoothstep(.35,.75,vm.z)*.7);c=mix(c,d1*vec3(1.12,.86,.62),smoothstep(.3,.75,vm.x));c=mix(c,r1*.8,max(smoothstep(.72,.55,sl)*.8,vm.y*.85));c*=mix(1.,.5,smoothstep(3.,-1.,wp.y));diffuseColor.rgb*=c*1.25;");
    };
    const seen = new T.Mesh(land(small ? 220 : 340, 1, small ? 4 : 3), mat);
    // The river shows the land small, blurred and moving. Its mirror therefore draws a much lighter copy.
    const mirrored = new T.Mesh(land(small ? 110 : 170, 1, 5), mat);
    seen.receiveShadow = mirrored.receiveShadow = true;
    mirrored.visible = false;
    S.add(seen, mirrored);
    onlyInMirror.push(mirrored);
    notInMirror.push(seen);
  }
  const trees = (k, list, tint, lift = 0) => {
    const tex = tx(k, 1, true);
    tex.wrapS = tex.wrapT = T.ClampToEdgeWrapping;
    tex.anisotropy = 4;
    const g = new T.PlaneGeometry(2, 2), mat = new T.MeshStandardMaterial({ map: tex, alphaTest: 0.3, alphaToCoverage: true, roughness: 0.95, side: T.DoubleSide, color: tint, envMapIntensity: 0.75 });
    mat.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute vec4 tr;attribute vec2 tv;varying vec2 cu;varying float shade;").replace("#include <beginnormal_vertex>", "vec2 q=position.xy;vec3 tc=cameraPosition-tr.xyz;float ay=atan(tc.x,tc.z);vec3 rt=vec3(cos(ay),0.,-sin(ay)),fw=vec3(sin(ay),0.,cos(ay));vec3 objectNormal=normalize(rt*q.x*.95+vec3(0.,1.,0.)*(q.y*.8+.35)+fw*.55);").replace("#include <begin_vertex>", `vec3 transformed=tr.xyz+(rt*q.x+vec3(0.,1.,0.)*(q.y+${(TREE_FOOT[k] + lift).toFixed(3)}))*tr.w;float fr=floor(mod(ay/6.28318*8.+tv.x*8.+.5,8.));cu=(vec2(mod(fr,4.),1.-floor(fr/4.))+uv)/vec2(4.,2.);shade=tv.y*mix(.5,1.08,uv.y);`);
      s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec2 cu;varying float shade;").replace("#include <map_fragment>", "vec4 tt=texture2D(map,cu);diffuseColor*=tt;diffuseColor.rgb*=shade;").replace("faceDirection = gl_FrontFacing ? 1.0 : - 1.0", "faceDirection = 1.0");
    };
    const G = new T.InstancedBufferGeometry();
    G.index = g.index;
    G.attributes = { ...g.attributes };
    G.instanceCount = list.length;
    const a = new Float32Array(list.length * 4), b = new Float32Array(list.length * 2);
    list.forEach(([x, y, z, s], i) => {
      a.set([x, y, z, s], i * 4);
      b.set([rnd(), 0.72 + rnd() * 0.5], i * 2);
    });
    G.setAttribute("tr", new T.InstancedBufferAttribute(a, 4));
    G.setAttribute("tv", new T.InstancedBufferAttribute(b, 2));
    const o = new T.Mesh(G, mat);
    o.frustumCulled = false;
    S.add(o);
  };
  {
    const big = [], pal = [], bush = [], want = small ? 5e3 : 12e3;
    for (let i = 0; i < want * 4 && big.length < want; i++) {
      const x = -760 + rnd() * 1750, z = -760 + rnd() * 1220, y = ground(x, z), t = town(x, z);
      if (z > -40 && z < 72 && x > -245 && x < 98) continue;
      if (z > -20 && z < 66 && x > -300 && x < 175) continue;
      if (z < 0 ? y < 26 : river(x, z) < 11) continue;
      if (t > 0.02) continue;
      if (z > 300 && x < 60 && z > 395) continue;
      if (vn(x / 45, z / 45) < 0.2) continue;
      const s = 7 + rnd() * 6 + (rnd() < 0.06 ? 7 : 0);
      (rnd() < 0.13 ? pal : big).push([x, y - 1.6, z, s]);
    }
    for (let i = 0; i < 900; i++) {
      const x = -330 + rnd() * 950, z = 20 + rnd() * 330, d = river(x, z);
      if (d > 3 && d < 24 && !(x > -45 && x < 88 && z < 70)) bush.push([x, ground(x, z) - 0.3, z, 1.6 + rnd() * 2.4]);
    }
    for (let i = 0; i < 260; i++) {
      const x = 100 + rnd() * 470, z = 8 + rnd() * 190;
      if (vn(x / 30, z / 30) > 0.45) big.push([x, ground(x, z) - 0.9, z, 3.4 + rnd() * 3]);
    }
    trees("island_tree_02", big, "#b4c98c", -0.22);
    trees("palm", pal.concat(TOWN_PALMS()), "#6d7f55");
    trees("pachira_aquatica_01", bush, "#c3cf9a", -0.1);
  }
  function TOWN_PALMS() {
    const o = [];
    for (let i = 0; i < 80; i++) {
      const x = 115 + rnd() * 430, z = 25 + rnd() * 185;
      o.push([x, ground(x, z) - 0.2, z, 6.5 + rnd() * 2.5]);
    }
    return o;
  }
  const wn = (() => {
    const n = 512, c = document.createElement("canvas");
    c.width = c.height = n;
    const g = c.getContext("2d"), im = g.createImageData(n, n), w = [];
    for (let i = 0; i < 46; i++) {
      const a = rnd() * 6.283, f = 3 + rnd() * rnd() * 44;
      w.push([Math.round(Math.cos(a) * f), Math.round(Math.sin(a) * f), rnd() * 6.283, 1 / Math.pow(f, 0.3)]);
    }
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      let dx = 0, dy = 0;
      for (const [a, b, p, k] of w) {
        const s = Math.cos((a * x + b * y) / n * 6.28318 + p) * k;
        const l = Math.hypot(a, b) || 1;
        dx += s * a / l;
        dy += s * b / l;
      }
      const i = (y * n + x) * 4, L = Math.hypot(dx * 0.32, dy * 0.32, 1);
      im.data[i] = 127 + dx * 0.32 / L * 127;
      im.data[i + 1] = 127 + dy * 0.32 / L * 127;
      im.data[i + 2] = 127 + 127 / L;
      im.data[i + 3] = 255;
    }
    g.putImageData(im, 0, 0);
    const t = new T.CanvasTexture(c);
    t.wrapS = t.wrapT = T.RepeatWrapping;
    return t;
  })();
  const low = new Water(new T.PlaneGeometry(1700, 620), { textureWidth: 512, textureHeight: 512, waterNormals: wn, sunDirection: V(-0.8, 0.35, 0.4).normalize(), sunColor: 16756848, waterColor: 4868659, distortionScale: 1.1, fog: true });
  low.material.fragmentShader = low.material.fragmentShader.replace(/noise\.xzy \* vec3\( 1\.5, 1\.0, 1\.5 \)/, "noise.xzy * vec3( 0.5, 1.0, 0.5 )");
  if (!low.material.fragmentShader.includes("0.5, 1.0, 0.5")) console.error("water shader changed");
  low.rotation.x = -Math.PI / 2;
  low.position.set(420, 0, 300);
  low.material.uniforms.size.value = 5.5;
  S.add(low);
  {
    const draw = low.onBeforeRender;
    low.onBeforeRender = function (...a) {
      const hidden = notInMirror.filter((o) => o.visible);
      hidden.forEach((o) => o.visible = false);
      onlyInMirror.forEach((o) => o.visible = true);
      try { draw.apply(this, a); } finally {
        hidden.forEach((o) => o.visible = true);
        onlyInMirror.forEach((o) => o.visible = false);
      }
    };
  }
  const wn2 = wn.clone();
  wn2.repeat.set(26, 20);
  wn2.needsUpdate = true;
  const lake = new T.Mesh(new T.PlaneGeometry(900, 660), new T.MeshPhysicalMaterial({ color: "#2f3a2c", roughness: 0.16, normalMap: wn2, normalScale: new T.Vector2(0.16, 0.16), envMapIntensity: 0.7 }));
  lake.rotation.x = -Math.PI / 2;
  lake.position.set(-60, LAKE, -332);
  S.add(lake);
  const con = pbr("concrete", 1, { color: "#b9b4a6", envMapIntensity: 0.8 }), conD = pbr("concrete", 1, { color: "#8b887d" }), steel = new T.MeshStandardMaterial({ color: "#5b6a70", metalness: 0.75, roughness: 0.42 }), rail = new T.MeshStandardMaterial({ color: "#c9b04a", metalness: 0.4, roughness: 0.5 }), dark = new T.MeshStandardMaterial({ color: "#1b1f20", roughness: 0.7 });
  const box = (w, h, d, x, y, z, m, uv = 9, o: T.Object3D = S) => {
    const g = new T.BoxGeometry(w, h, d), u = g.attributes.uv, n = g.attributes.normal;
    for (let i = 0; i < u.count; i++) {
      const a = Math.abs(n.getX(i)) > 0.5 ? [d, h] : Math.abs(n.getY(i)) > 0.5 ? [w, d] : [w, h];
      u.setXY(i, u.getX(i) * a[0] / uv, u.getY(i) * a[1] / uv);
    }
    const e = new T.Mesh(g, m);
    e.position.set(x, y, z);
    e.castShadow = e.receiveShadow = true;
    o.add(e);
    return e;
  };
  const falls = [], gates = [], gateX = (i) => -212 + 8 + i * 17;
  const ogee = (z) => z < 0 ? 17.5 : z < 24 ? 17.5 - 17.5 * Math.pow(z / 24, 1.35) : -0.2;
  {
    const prof = (off, w, seg = 40) => {
      const g = new T.PlaneGeometry(w, 1, 1, seg), p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const t = 0.5 - p.getY(i), z = -5 + t * 34;
        p.setXYZ(i, p.getX(i), ogee(z) + off, z);
      }
      g.computeVertexNormals();
      return g;
    };
    const body = prof(0, 172);
    {
      const u = body.attributes.uv;
      for (let i = 0; i < u.count; i++) u.setXY(i, u.getX(i) * 19, u.getY(i) * 5);
    }
    const b = new T.Mesh(body, conD);
    b.position.set(-135, 0, 0);
    b.receiveShadow = true;
    b.material.side = T.DoubleSide;
    S.add(b);
    const fm = () => new T.ShaderMaterial({ transparent: true, depthWrite: false, side: T.DoubleSide, uniforms: { t: { value: 0 }, a: { value: 0 }, light: { value: new T.Color("#cfd6d8") }, s: { value: rnd() * 50 } }, vertexShader: "varying vec2 u;void main(){u=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}", fragmentShader: "varying vec2 u;uniform float t,a,s;uniform vec3 light;float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}void main(){float d=1.-u.y;float y=pow(d,.7)*7.-t*2.6;float k=n(vec2(u.x*26.+s,y*1.1))*.5+n(vec2(u.x*60.+s,y*2.7))*.3+n(vec2(u.x*9.+s,y*.6))*.35;float foam=smoothstep(.25,.95,k+d*.35);vec3 c=mix(vec3(.16,.2,.17),vec3(1.),foam)*light;float e=smoothstep(0.,.05,u.x)*smoothstep(1.,.95,u.x);gl_FragColor=vec4(c,a*e*mix(.75,1.,foam)*smoothstep(1.02,.86,d));}" });
    for (let i = 0; i < 10; i++) {
      const x = gateX(i);
      const f = new T.Mesh(prof(0.75, 12.6), fm());
      f.position.x = x;
      f.renderOrder = 2;
      S.add(f);
      falls.push(f);
      const g = new T.Group();
      const pl = new T.Mesh(new T.CylinderGeometry(11, 11, 12.6, 20, 1, true, 0, 0.62), steel);
      pl.rotation.z = Math.PI / 2;
      pl.rotation.y = 0;
      pl.material.side = T.DoubleSide;
      pl.castShadow = true;
      g.add(pl);
      for (let k = -2; k < 3; k++) box(0.4, 6.5, 0.5, k * 2.6, 3.2, -10.6, steel, 9, g);
      g.position.set(x, 17, 8);
      S.add(g);
      gates.push(g);
    }
    for (let i = 0; i <= 10; i++) {
      const x = gateX(0) - 8.5 + i * 17;
      box(4, 14, 26, x, 19, 4, con);
      box(4, 18, 10, x, 8, 20, con);
      const c = new T.Mesh(new T.CylinderGeometry(2, 2, 14, 16), con);
      c.position.set(x, 19, -9);
      S.add(c);
    }
    box(182, 1.6, 7, -132, 26.8, 1, con);
    box(108, 6, 9, 20, 23.6, -1, con);
    box(182, 0.15, 0.15, -132, 28.9, 4.4, rail);
    box(182, 0.15, 0.15, -132, 28.2, 4.4, rail);
    for (let i = 0; i < 61; i++) box(0.14, 1.5, 0.14, -222 + i * 3, 28.2, 4.4, rail);
    for (let i = 0; i < 10; i++) {
      box(3, 2.4, 3, gateX(i), 28.8, -1, new T.MeshStandardMaterial({ color: "#c8a23c", roughness: 0.5, metalness: 0.3 }));
    }
    box(5, 30, 42, -45, 12, 18, con);
    box(5, 30, 30, -220, 12, 12, con);
    box(6, 24, 62, 73, 11, 28, con);
  }
  box(100, 28, 14, 21, 12, -4, con);
  for (let i = 0; i < 4; i++) {
    const x = -12 + i * 22;
    box(12, 9, 3, x, 29, -7, conD);
    box(2.2, 7, 2.2, x - 5, 30, -1, steel);
    box(2.2, 7, 2.2, x + 5, 30, -1, steel);
    box(13, 1.6, 3, x, 34, -1, new T.MeshStandardMaterial({ color: "#c8a23c", roughness: 0.5, metalness: 0.3 }));
    const c = new T.CatmullRomCurve3([V(x, 15, 2), V(x, 14, 10), V(x, 7.5, 26), V(x, 6.2, 38)]), m = new T.Mesh(new T.TubeGeometry(c, 40, 3.1, 28), new T.MeshStandardMaterial({ color: "#7f9296", metalness: 0.55, roughness: 0.38 }));
    m.castShadow = m.receiveShadow = true;
    S.add(m);
    for (let k = 1; k < 7; k++) {
      const q = c.getPointAt(k / 7.2), t = c.getTangentAt(k / 7.2), r = new T.Mesh(new T.TorusGeometry(3.25, 0.28, 8, 32), steel);
      r.position.copy(q);
      r.lookAt(q.clone().add(t));
      S.add(r);
    }
    box(8, 5, 2.5, x, 5, 22, con);
  }
  const front = new T.Group(), hall = new T.Group(), winLit = new T.MeshStandardMaterial({ color: "#2a2f2e", emissive: "#ffcf86", emissiveIntensity: 1.6, roughness: 0.25 }), wall = pbr("plaster", 1, { color: "#c9c3b1" });
  S.add(front, hall);
  {
    box(104, 19, 1.2, 21, 12.5, 36, wall, 8);
    box(1.2, 19, 24, -30.5, 12.5, 48, wall, 8);
    box(1.2, 19, 24, 72.5, 12.5, 48, wall, 8);
    box(104, 1.1, 25, 21, 2.4, 48, conD);
    const rf = pbr("zinc", 1, { color: "#8d9895", metalness: 0.35 });
    const roof = box(108, 0.9, 14, 21, 23.7, 42, rf, 10, S);
    roof.rotation.x = -0.09;
    const roof2 = box(108, 0.9, 14, 21, 23.7, 55.4, rf, 10, front);
    roof2.rotation.x = 0.09;
    for (let i = 0; i < 9; i++) {
      const x = -30 + i * 12.75;
      box(2.4, 21, 1.8, x, 12, 60, con, 9, front);
      if (i < 8) {
        box(10.4, 4.2, 1.1, x + 6.4, 4.2, 60, wall, 8, front);
        box(10.4, 3, 1.1, x + 6.4, 21, 60, wall, 8, front);
        const w = box(10.2, 12.2, 0.3, x + 6.4, 13, 59.8, winLit, 9, front);
        w.castShadow = false;
        for (let k = 1; k < 5; k++) box(0.22, 12.2, 0.5, x + 1.2 + k * 2.1, 13, 60, steel, 9, front);
        for (let k = 0; k < 4; k++) box(10.2, 0.22, 0.5, x + 6.4, 8 + k * 3.2, 60, steel, 9, front);
      }
    }
    box(108, 1.6, 9, 21, 2.2, 64.5, con);
    for (let i = 0; i < 4; i++) {
      const x = -12 + i * 22;
      box(2, 8, 9, x - 9, -2, 64.5, con);
      box(8, 7, 1, x, 9, 66.5, steel, 9, front).visible = false;
    }
    box(108, 0.14, 0.14, 21, 4.5, 68.7, rail);
    box(108, 0.14, 0.14, 21, 3.8, 68.7, rail);
    const cr = new T.MeshStandardMaterial({ color: "#d9a92c", roughness: 0.45, metalness: 0.35 });
    for (const z of [38.5, 57]) box(101, 1, 0.9, 21, 19.4, z, steel, 9, hall);
    box(2.2, 1.8, 19, 52, 20.6, 47.7, cr, 9, hall);
    box(2.2, 1.8, 19, 57, 20.6, 47.7, cr, 9, hall);
    box(6, 2, 3, 54.5, 21.8, 46, cr, 9, hall);
    box(0.14, 5, 0.14, 54.5, 17.5, 46, dark, 9, hall);
  }
  {
    const cab = new T.MeshStandardMaterial({ color: "#aeb6b4", roughness: 0.45, metalness: 0.3 }), scr = new T.MeshStandardMaterial({ color: "#0b1a1c", emissive: "#3fd6c1", emissiveIntensity: 0.9 }), dado = new T.MeshStandardMaterial({ color: "#2f5a57", roughness: 0.55 }), lampW = new T.MeshStandardMaterial({ color: "#fff", emissive: "#fff1d8", emissiveIntensity: 2.2 });
    box(103, 3.4, 0.2, 21, 12, 36.75, dado, 9, hall);
    for (let i = 0; i < 30; i++) {
      const x = -27 + i * 3.3;
      if ((i + 1) % 7 === 0) continue;
      box(2.7, 4.6, 1.8, x, 12.6, 38, cab, 9, hall);
      box(1.5, 0.8, 0.1, x, 13.9, 38.95, scr, 9, hall);
      box(0.08, 1.1, 0.12, x + 1, 12.4, 38.95, dark, 9, hall);
    }
    for (let i = 0; i < 9; i++) {
      box(0.9, 9.4, 0.7, -28 + i * 12.4, 14.6, 37, steel, 9, hall);
      box(7, 0.3, 0.5, -22 + i * 12, 20.9, 43, lampW, 9, hall);
    }
    for (let i = 0; i < 4; i++) {
      const g = new T.Mesh(new T.RingGeometry(5.3, 5.75, 64, 1, 0, Math.PI), new T.MeshStandardMaterial({ color: "#d8b32f", roughness: 0.5 }));
      g.rotation.x = -Math.PI / 2;
      g.position.set(-12 + i * 22, 10.33, 48);
      hall.add(g);
    }
  }
  const floorM = new T.MeshStandardMaterial({ color: "#2b4642", roughness: 0.3, metalness: 0.05 });
  for (let i = 0; i < 4; i++) {
    const x = -12 + i * 22;
    const q = [[-11, -0.2], [-5.2, -0.2]];
    for (let k = 0; k <= 40; k++) {
      const a = Math.PI - k / 40 * Math.PI;
      q.push([Math.cos(a) * 5.2, Math.max(-0.2, Math.sin(a) * 5.2)]);
    }
    q.push([11, -0.2], [11, 11.4], [-11, 11.4]);
    const sh = new T.Shape(q.map((a) => new T.Vector2(...a)));
    const f = new T.Mesh(new T.ExtrudeGeometry(sh, { depth: 0.7, bevelEnabled: false, curveSegments: 40 }), floorM);
    f.rotation.x = -Math.PI / 2;
    f.position.set(x, 9.6, 48);
    f.receiveShadow = f.castShadow = true;
    hall.add(f);
  }
  const cutP = new T.Plane(V(0, 0, -1), 48.2), green = new T.MeshPhysicalMaterial({ color: "#3e7f86", metalness: 0.25, roughness: 0.3, clearcoat: 0.6, side: T.DoubleSide }), caseM = new T.MeshPhysicalMaterial({ color: "#5f7f93", metalness: 0.5, roughness: 0.32, clearcoat: 0.4, side: T.DoubleSide, clippingPlanes: [cutP], clipShadows: true }), bronze = new T.MeshStandardMaterial({ color: "#c08a45", metalness: 0.9, roughness: 0.27, side: T.DoubleSide }), shaftM = new T.MeshStandardMaterial({ color: "#c9d0d2", metalness: 0.95, roughness: 0.2 }), copper = new T.MeshStandardMaterial({ color: "#b8622c", metalness: 0.85, roughness: 0.33 }), genCut = green.clone();
  genCut.clippingPlanes = [cutP];
  const spiral = () => {
    const N = 90, M = 22, p = [], ix = [];
    for (let i = 0; i <= N; i++) {
      const a = -Math.PI / 2 + i / N * Math.PI * 1.94, r = 2.25 * (1 - i / N * 0.72), c = 3.7 + r * 0.92;
      for (let j = 0; j <= M; j++) {
        const b = j / M * Math.PI * 2;
        const q = c + Math.cos(b) * r;
        p.push(Math.cos(a) * q, Math.sin(b) * r, Math.sin(a) * q);
        if (i < N && j < M) {
          const k = i * (M + 1) + j;
          ix.push(k, k + 1, k + M + 1, k + 1, k + M + 2, k + M + 1);
        }
      }
    }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(p, 3));
    g.setIndex(ix);
    g.computeVertexNormals();
    return g;
  };
  const runner = () => {
    const gs = [], n = 13;
    for (let b = 0; b < n; b++) {
      const p = [], ix = [], U = 10, W = 8;
      for (let i = 0; i <= U; i++) for (let j = 0; j <= W; j++) {
        const u = i / U, v = j / W, r = mix(3.1, 1 + v * 1.5, u), y = mix(1.05 - v * 1.5, -0.5 - v * 1.5, u * u), a = b / n * 6.28318 + u * 1.15 + v * 0.12 * u;
        p.push(Math.cos(a) * r, y, Math.sin(a) * r);
        if (i < U && j < W) {
          const k = i * (W + 1) + j;
          ix.push(k, k + 1, k + W + 1, k + 1, k + W + 2, k + W + 1);
        }
      }
      const g = new T.BufferGeometry();
      g.setAttribute("position", new T.Float32BufferAttribute(p, 3));
      g.setIndex(ix);
      g.computeVertexNormals();
      gs.push(g);
    }
    const m = mergeGeometries(gs), o = new T.Group();
    o.add(new T.Mesh(m, bronze), new T.Mesh(new T.LatheGeometry([[0, 1.5], [1, 1.5], [3.15, 1.15], [3.15, 1], [1.2, 0.2], [0.9, -0.6], [0, -1.3]].map((a) => new T.Vector2(...a)), 48), bronze), new T.Mesh(new T.LatheGeometry([[3.2, -0.42], [3.35, -0.5], [2.9, -1.4], [2.6, -2.05], [2.5, -2]].map((a) => new T.Vector2(...a)), 48), bronze));
    return o;
  };
  const cutM = pbr("concrete", 1, { color: "#a7a39a" });
  for (const k of ["map", "normalMap", "roughnessMap"]) cutM[k].repeat.set(0.14, 0.14);
  const discs = [], wMat = () => new T.MeshPhysicalMaterial({ color: "#2f8fb8", emissive: "#0d4a66", emissiveIntensity: 0.8, roughness: 0.12, clearcoat: 1, normalMap: wn });
  const units = [];
  for (let i = 0; i < 4; i++) {
    const u = new T.Group();
    u.position.set(-12 + i * 22, 0, 48);
    hall.add(u);
    const sc = new T.Mesh(spiral(), caseM);
    sc.position.y = 5.6;
    u.add(sc);
    for (let k = 0; k < 20; k++) {
      const a = k / 20 * 6.283, v = new T.Mesh(new T.BoxGeometry(0.9, 1.5, 0.14), shaftM);
      v.position.set(Math.cos(a) * 3.65, 5.6, Math.sin(a) * 3.65);
      v.rotation.y = -a + 0.9;
      if (v.position.z < 0.4) u.add(v);
    }
    for (const sd of [1, -1]) {
      const c = sd > 0 ? 5.38 : 4.62, q = sd > 0 ? 1.95 : 1.12, p = [[11, 2.7], [11, 9.6], [3.7, 9.6], [3.7, 5.6 + q * 0.5]];
      for (let k = 0; k <= 24; k++) {
        const a = 2.62 - k / 24 * 5.24;
        p.push([c + Math.cos(a) * q, 5.6 + Math.sin(a) * q]);
      }
      p.push([3.5, 4.4], [2.75, 3.6], [3.4, 2.7]);
      const g = new T.ExtrudeGeometry(new T.Shape(p.map(([a, b]) => new T.Vector2(a * sd, b))), { depth: 10.5, bevelEnabled: false });
      const m = new T.Mesh(g, cutM);
      m.position.z = -10.4;
      u.add(m);
      const w = new T.Mesh(new T.CircleGeometry(q - 0.22, 40), wMat());
      w.position.set(c * sd, 5.6, 0.1);
      u.add(w);
      discs.push([i, w]);
    }
    {
      const w = new T.Mesh(new T.CylinderGeometry(2.4, 3.2, 1.6, 40), wMat());
      w.position.set(0, 3, 0);
      u.add(w);
      discs.push([i, w]);
    }
    const rot = new T.Group();
    rot.add(runner());
    rot.children[0].position.y = 5.6;
    const s = new T.Mesh(new T.CylinderGeometry(0.62, 0.62, 9, 32), shaftM);
    s.position.y = 10.6;
    rot.add(s);
    const core = new T.Mesh(new T.CylinderGeometry(2.7, 2.7, 2.5, 48), new T.MeshStandardMaterial({ color: "#33393c", metalness: 0.7, roughness: 0.4 }));
    core.position.y = 12.3;
    rot.add(core);
    for (let k = 0; k < 18; k++) {
      const a = k / 18 * 6.283, m = new T.Mesh(new T.BoxGeometry(0.5, 2.1, 0.6), copper);
      m.position.set(Math.cos(a) * 2.9, 12.3, Math.sin(a) * 2.9);
      m.rotation.y = -a;
      rot.add(m);
    }
    u.add(rot);
    const st2 = new T.Mesh(new T.CylinderGeometry(4.5, 4.5, 4, 64, 1, true), genCut);
    st2.position.y = 12.2;
    const st22 = new T.Mesh(new T.CylinderGeometry(3.35, 3.35, 3, 64, 1, true), new T.MeshStandardMaterial({ color: "#a65a2a", metalness: 0.8, roughness: 0.4, side: T.DoubleSide, clippingPlanes: [cutP] }));
    st22.position.y = 12.3;
    for (let k = 0; k < 36; k++) {
      const a = Math.PI + k / 35 * Math.PI, m = new T.Mesh(new T.TorusGeometry(0.33, 0.09, 6, 12), copper);
      m.position.set(Math.cos(a) * 3.7, 14, Math.sin(a) * 3.7);
      u.add(m);
    }
    const cap = new T.Mesh(new T.CylinderGeometry(4.6, 4.6, 0.5, 64), genCut);
    cap.position.y = 14.4;
    const top = new T.Mesh(new T.CylinderGeometry(1.5, 1.8, 1.7, 40), new T.MeshPhysicalMaterial({ color: "#d9a92c", roughness: 0.35, clearcoat: 0.5 }));
    top.position.y = 15.4;
    const lamp = new T.Mesh(new T.SphereGeometry(0.42, 16, 12), new T.MeshStandardMaterial({ color: "#111", emissive: "#57e08a", emissiveIntensity: 1.5 }));
    lamp.position.y = 16.7;
    u.add(st2, st22, cap, top, lamp);
    u.traverse((o) => {
      if ((o as T.Mesh).isMesh) o.castShadow = o.receiveShadow = true;
    });
    units.push({ rot, lamp, sp: 0 });
  }
  const hallL = [0, 1, 2, 3].map((i) => {
    const l = new T.PointLight("#fff0dc", 0, 60, 1.5);
    l.position.set(-3 + i * 22, 18.2, 58);
    S.add(l);
    return l;
  });
  const beam = (a, b, r, gs) => {
    const d = b.clone().sub(a), g = new T.CylinderGeometry(r, r, d.length(), 5, 1, true);
    g.translate(0, d.length() / 2, 0);
    g.applyQuaternion(new T.Quaternion().setFromUnitVectors(V(0, 1, 0), d.normalize()));
    g.translate(a.x, a.y, a.z);
    gs.push(g);
  };
  const towers = [[104, 34], [128, 62], [250, 14], [395, 12], [520, 20]], tops = [], tg = [];
  for (const [x, z] of towers) {
    const y = ground(x, z), H = 34, w = (t) => mix(3.4, 0.7, Math.min(1, t * 1.25));
    for (let k = 0; k < 9; k++) {
      const t = k / 9, u = (k + 1) / 9, c = (t2, i) => V(x + w(t2) * [1, 1, -1, -1][i], y + H * t2, z + w(t2) * [1, -1, -1, 1][i]);
      for (let i = 0; i < 4; i++) {
        beam(c(t, i), c(u, i), 0.17, tg);
        beam(c(t, i), c(u, (i + 1) % 4), 0.09, tg);
        beam(c(t, (i + 1) % 4), c(u, i), 0.09, tg);
      }
    }
    const arm = [25, 29, 33].flatMap((k) => [-1, 1].map((s) => {
      const e = V(x, y + k, z + s * 6.4);
      beam(V(x, y + k + 1, z), e, 0.16, tg);
      beam(V(x, y + k - 1, z), e, 0.12, tg);
      beam(e, e.clone().add(V(0, -1.6, 0)), 0.2, tg);
      return e.clone().add(V(0, -1.6, 0));
    }));
    tops.push(arm);
  }
  const tw = new T.Mesh(mergeGeometries(tg), new T.MeshStandardMaterial({ color: "#8f9a9e", metalness: 0.7, roughness: 0.45 }));
  tw.castShadow = true;
  S.add(tw);
  {
    const w = [];
    const sag = (a, b, d) => {
      let q = a;
      for (let i = 1; i <= 12; i++) {
        const t = i / 12, p = a.clone().lerp(b, t);
        p.y -= 4 * d * t * (1 - t);
        beam(q, p, 0.075, w);
        q = p;
      }
    };
    for (let i = 0; i < tops.length - 1; i++) for (let k = 0; k < 6; k++) sag(tops[i][k], tops[i + 1][k], 6);
    for (let k = 0; k < 4; k++) sag(V(60 - k * 6, 24, 40), tops[0][k], 3);
    const wires = new T.Mesh(mergeGeometries(w), new T.MeshStandardMaterial({ color: "#23292b", roughness: 0.6, metalness: 0.5 }));
    wires.userData.alone = true;
    notInMirror.push(wires);
    S.add(wires);
  }
  for (let i = 0; i < 3; i++) {
    const x = 86 + i * 9, z = 74, y = ground(x, z);
    box(8, 1, 7, x, y + 0.3, z, con);
    box(5.4, 4, 3.6, x, y + 2.8, z, steel);
    for (let k = -1; k < 2; k++) {
      box(0.5, 2.4, 0.5, x + k * 1.6, y + 6, z, new T.MeshStandardMaterial({ color: "#7a3b26", roughness: 0.3 }));
    }
  }
  const PL = ["h0", "h1", "h2", "h3", "s0", "s1", "s2", "s3", "hosp", "fact"], glowM: Record<string, T.MeshStandardMaterial> = {}, lampM: Record<string, T.PointsMaterial> = {}, poolM: Record<string, T.MeshBasicMaterial> = {}, level: Record<string, number> = {}, target: Record<string, number> = {};
  const soft = (() => {
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const g = c.getContext("2d"), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, "rgba(255,255,255,1)");
    r.addColorStop(0.25, "rgba(255,255,255,.42)");
    r.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = r;
    g.fillRect(0, 0, 64, 64);
    return new T.CanvasTexture(c);
  })();
  for (const k of PL) {
    level[k] = 0;
    target[k] = 0;
    glowM[k] = new T.MeshStandardMaterial({ color: "#20282b", roughness: 0.25, emissive: k === "hosp" ? "#e8f1ff" : k === "fact" ? "#ffdca0" : "#ffb45e", emissiveIntensity: 0 });
    lampM[k] = new T.PointsMaterial({ map: soft, color: k === "hosp" ? "#dfeaff" : "#ffb869", size: k[0] === "s" ? 5 : 6.5, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending });
    poolM[k] = new T.MeshBasicMaterial({ map: soft, color: k === "hosp" ? "#aebfdc" : "#c77a35", transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  }
  const lamps = Object.fromEntries(PL.map((k) => [k, []])), glow = Object.fromEntries(PL.map((k) => [k, []])), walls = {}, roofs = [], poles = [], hits = [];
  const put = (g, x, y, z, r) => g.rotateY(r).translate(x, y, z), quad = (w, h, x, y, z, ry = 0) => new T.PlaneGeometry(w, h).rotateY(ry).translate(x, y, z), uvs = (g, k) => {
    const p = g.attributes.position, n = g.attributes.normal, u = g.attributes.uv;
    for (let i = 0; i < p.count; i++) u.setXY(i, (Math.abs(n.getX(i)) > 0.6 ? p.getZ(i) : p.getX(i)) / k, (Math.abs(n.getY(i)) > 0.6 ? p.getZ(i) : p.getY(i)) / k);
    return g;
  };
  const COL = ["#c7b08a", "#b9826a", "#8fa79a", "#c9c2b2", "#7f94a5", "#b89a5e"], house = (k, x, z, r, s, c) => {
    const y = Math.min(...[-5, 5].flatMap((a) => [-4, 4].map((b) => ground(x + a, z + b)))) - 0.3, w = 10 * s, d = 7.5 * s, h = 4;
    (walls[c] ||= []).push(put(uvs(new T.BoxGeometry(w, h, d).toNonIndexed().translate(0, h / 2, 0), 4), x, y, z, r));
    const rise = 2.1 * s, ov = 0.8, L = Math.hypot(d / 2 + ov, rise + 0.4), an = Math.atan2(rise + 0.4, d / 2 + ov);
    const age = new T.Color(["#c9c6bd", "#b9a48c", "#9c6248", "#8a4a34", "#a8b3b5", "#8f3f33", "#4f7a86", "#5f7d5a"][Math.floor(rnd() * rnd() * 8)]).multiplyScalar(0.75 + rnd() * 0.4);
    const paint = (g) => {
      const n = g.attributes.position.count, c2 = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) c2.set([age.r, age.g, age.b], i * 3);
      g.setAttribute("color", new T.BufferAttribute(c2, 3));
      return g;
    };
    for (const q of [-1, 1]) roofs.push(paint(put(uvs(new T.BoxGeometry(w + 1.8, 0.14, L).toNonIndexed().rotateX(q * an).translate(0, h + rise / 2, q * (d / 4 + ov / 2)), 5), x, y, z, r)));
    {
      const g = new T.BufferGeometry(), pts = [];
      for (const q of [-1, 1]) pts.push(q * w / 2, h, -d / 2 * q, q * w / 2, h, d / 2 * q, q * w / 2, h + rise, 0);
      g.setAttribute("position", new T.Float32BufferAttribute(pts, 3));
      g.setAttribute("uv", new T.Float32BufferAttribute(new Array(12).fill(0.3), 2));
      g.computeVertexNormals();
      walls[c].push(put(g, x, y, z, r));
    }
    for (const q of [1, -1]) {
      const zz = q * (d / 2 + 0.04), ry = q > 0 ? 0 : Math.PI;
      glow[k].push(put(quad(1.7 * s, 1.5, -w * 0.3, 2.3, zz, ry), x, y, z, r), put(quad(1.7 * s, 1.5, w * 0.3, 2.3, zz, ry), x, y, z, r));
    }
    glow[k].push(put(quad(1.2, 2.3, 0, 1.3, d / 2 + 0.05), x, y, z, r));
    for (const q of [1, -1]) glow[k].push(put(quad(1.5, 1.4, q * (w / 2 + 0.04), 2.3, 0, q * Math.PI / 2), x, y, z, r));
    lamps[k].push([x + Math.sin(r) * (d / 2 + 0.8), y + 3.4, z + Math.cos(r) * (d / 2 + 0.8)]);
  };
  const HOODS = [[128, 100, 5, 6], [236, 108, 5, 6], [344, 112, 6, 6], [262, 22, 7, 4]];
  HOODS.forEach(([ox, oz, nx, nz], i) => {
    for (let a = 0; a < nx; a++) for (let b = 0; b < nz; b++) {
      if (rnd() < 0.1) continue;
      const x = ox + a * 17.5 + rnd() * 7, z = oz + b * 14.5 + rnd() * 6;
      house("h" + i, x, z, (rnd() - 0.5) * 1.1 + (rnd() < 0.3 ? 1.57 : 0), 0.85 + rnd() * 0.5, Math.floor(rnd() * 6));
    }
    hits.push(["homes", i, V(ox + nx * 8, ground(ox + nx * 8, oz + nz * 7) + 4, oz + nz * 7), V(nx * 17, 14, nz * 15)]);
  });
  const uni = pbr("plaster", 1, {});
  const cloth = ["#c4553f", "#d99a3a", "#3f8d84", "#b0526b"];
  for (let i = 0; i < 4; i++) {
    const cx = 132 + i * 52, cz = 208;
    for (let a = 0; a < 5; a++) for (let b = 0; b < 2; b++) {
      const x = cx + a * 7.6, z = cz + b * 9 - 3, y = ground(x, z);
      for (const [u, v] of [[-2.6, -2.4], [2.6, -2.4], [-2.6, 2.4], [2.6, 2.4]]) box(0.18, 3.6, 0.18, x + u, y + 1.7, z + v, dark);
      const c = new T.Mesh(new T.BoxGeometry(6.4, 0.16, 6), new T.MeshStandardMaterial({ color: new T.Color(cloth[(i + a) % 4]).multiplyScalar(0.8 + rnd() * 0.3), roughness: 0.9 }));
      c.position.set(x, y + 3.6, z);
      c.rotation.x = 0.16;
      c.castShadow = true;
      S.add(c);
      box(5, 1, 1.8, x, y + 0.6, z + 1.2, new T.MeshStandardMaterial({ color: "#6d4d33", roughness: 0.8 }));
      for (let k = 0; k < 7; k++) {
        const m = new T.Mesh(new T.SphereGeometry(0.34, 6, 4), new T.MeshStandardMaterial({ color: ["#d8842b", "#b7342a", "#6f9a35", "#d9c33e"][(k + a) % 4], roughness: 0.6 }));
        m.position.set(x - 2 + k * 0.66, y + 1.35, z + 1.2 + rnd() * 0.5);
        S.add(m);
      }
      glow["s" + i].push(new T.SphereGeometry(0.28, 10, 8).toNonIndexed().translate(x, y + 2.9, z));
      lamps["s" + i].push([x, y + 2.8, z]);
    }
    hits.push(["shops", i, V(cx + 15, ground(cx + 15, cz) + 3, cz + 1), V(42, 9, 22)]);
  }
  {
    const x = 178, z = 58, y = ground(x, z) - 1, w = new T.MeshStandardMaterial({ map: uni.map, normalMap: uni.normalMap, color: "#e6e8e2", roughness: 0.8 });
    box(58, 15, 17, x, y + 7.5, z, w, 8);
    box(17, 20, 26, x, y + 10, z + 3, w, 8);
    box(60, 0.9, 19, x, y + 15.3, z, con);
    box(19, 0.9, 28, x, y + 20.3, z + 3, con);
    for (let f = 0; f < 3; f++) for (let k = 0; k < 13; k++) {
      const u = -26.4 + k * 4.4;
      if (Math.abs(u) < 9.5) continue;
      glow.hosp.push(quad(2.7, 2.2, x + u, y + 3 + f * 4.7, z + 8.56));
    }
    for (let f = 1; f < 4; f++) for (let k = 0; k < 3; k++) if (f < 3) glow.hosp.push(quad(3.2, 2.2, x - 4.8 + k * 4.8, y + 3 + f * 4.7, z + 16.06));
    glow.hosp.push(quad(9, 3.4, x, y + 2.2, z + 16.07));
    const red = new T.MeshStandardMaterial({ color: "#c4261d", emissive: "#ff2a1c", emissiveIntensity: 0 });
    glowM.cross = red;
    box(6.4, 2, 0.5, x, y + 24.6, z + 15, red, 9);
    box(2, 6.4, 0.5, x, y + 24.6, z + 15, red, 9);
    box(12, 3.4, 7, x, y + 5.2, z + 19, w, 8).scale.y = 0.12;
    for (let k = 0; k < 9; k++) lamps.hosp.push([x - 32 + k * 8, y + 4.6, z + 24]);
    hits.push(["hosp", 0, V(x, y + 10, z + 3), V(62, 26, 30)]);
  }
  {
    const x = 478, z = 76, y = ground(x, z) - 1, m = pbr("zinc", 1, { color: "#93a09f", metalness: 0.4 });
    box(66, 13, 36, x, y + 6.5, z, m, 9);
    for (let k = 0; k < 4; k++) {
      const g = new T.Shape([[0, 0], [16, 0], [16, 6]].map((a) => new T.Vector2(...a))), r = new T.Mesh(new T.ExtrudeGeometry(g, { depth: 36, bevelEnabled: false }), m);
      r.position.set(x - 32 + k * 16, y + 13, z - 18);
      r.castShadow = true;
      S.add(r);
      glow.fact.push(quad(5, 33, 0, 0, 0).rotateZ(0).rotateX(Math.PI / 2).rotateZ(Math.PI / 2).translate(x - 16 + k * 16 + 0.05, y + 16.2, z));
    }
    for (let k = 0; k < 10; k++) glow.fact.push(quad(4, 3, x - 29 + k * 6.4, y + 7, z + 18.06));
    for (let k = 0; k < 3; k++) {
      const c = new T.Mesh(new T.CylinderGeometry(5, 5, 20, 32), steel);
      c.position.set(x - 46, y + 10, z - 12 + k * 12);
      c.castShadow = true;
      S.add(c);
      const t = new T.Mesh(new T.ConeGeometry(5.2, 3, 32), steel);
      t.position.set(x - 46, y + 21.5, z - 12 + k * 12);
      S.add(t);
    }
    const st2 = new T.Mesh(new T.CylinderGeometry(1.7, 2.6, 38, 24), con);
    st2.position.set(x + 24, y + 19, z - 12);
    st2.castShadow = true;
    S.add(st2);
    for (let k = 0; k < 8; k++) lamps.fact.push([x - 34 + k * 9.5, y + 9.5, z + 20]);
    hits.push(["fact", 0, V(x - 4, y + 12, z), V(90, 30, 42)]);
  }
  const road = (pts, k) => {
    const c = new T.CatmullRomCurve3(pts.map(([x, z]) => V(x, 0, z))), n = Math.round(c.getLength() / 3), p = [], ix = [], uv = [];
    for (let i = 0; i <= n; i++) {
      const q = c.getPointAt(i / n), t = c.getTangentAt(i / n);
      for (const s of [-1, 1]) {
        const x = q.x - t.z * 3 * s, z = q.z + t.x * 3 * s;
        p.push(x, Math.max(ground(x, z), ground(q.x, q.z)) + 0.35, z);
        uv.push(s * 0.5 + 0.5, i * 0.5);
      }
      if (i < n) ix.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
      if (k && i % 8 === 4) {
        const x = q.x - t.z * 4, z = q.z + t.x * 4, y = ground(x, z);
        beam(V(x, y, z), V(x, y + 7, z), 0.12, poles);
        beam(V(x, y + 7, z), V(x + t.z * 1.8, y + 7.3, z - t.x * 1.8), 0.09, poles);
        lamps[k(q)].push([x + t.z * 1.8, y + 7.1, z - t.x * 1.8]);
      }
    }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(p, 3));
    g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
    g.setIndex(ix);
    g.computeVertexNormals();
    const m = new T.Mesh(g, roadM);
    m.receiveShadow = true;
    S.add(m);
  }, roadM = pbr("dirt", 1, { color: "#a98a6c", side: T.DoubleSide });
  const near = (q) => "h" + (q.z < 92 ? 3 : q.x < 226 ? 0 : q.x < 336 ? 1 : 2);
  road([[84, 92], [115, 196], [200, 200], [330, 201], [470, 196], [560, 170]], near);
  road([[108, 88], [190, 94], [300, 95], [420, 98], [540, 110]], near);
  road([[227, 196], [226, 150], [228, 96], [246, 30]], near);
  road([[337, 200], [336, 150], [338, 96]], near);
  const zr = new T.Mesh(mergeGeometries(roofs), pbr("zinc", 1, { color: "#ffffff", vertexColors: true, metalness: 0.15 }));
  zr.castShadow = zr.receiveShadow = true;
  S.add(zr);
  for (const c in walls) {
    const m = new T.Mesh(mergeGeometries(walls[c].map((g) => {
      const o = new T.BufferGeometry();
      for (const a of ["position", "normal", "uv"]) o.setAttribute(a, g.attributes[a]);
      return o;
    })), new T.MeshStandardMaterial({ map: uni.map, normalMap: uni.normalMap, color: COL[c], roughness: 0.9 }));
    m.castShadow = m.receiveShadow = true;
    S.add(m);
  }
  S.add(new T.Mesh(mergeGeometries(poles), steel));
  for (const k of PL) {
    const list = glow[k].map((g2) => g2.index ? g2.toNonIndexed() : g2);
    S.add(new T.Mesh(mergeGeometries(list), glowM[k]));
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(lamps[k].flat(), 3));
    const p = new T.Points(g, lampM[k]);
    p.renderOrder = 4;
    S.add(p);
    const pools = lamps[k].map(([x, y, z]) => {
      const q = new T.PlaneGeometry(19, 19, 4, 4).rotateX(-Math.PI / 2), a = q.attributes.position;
      for (let i = 0; i < a.count; i++) {
        const X = a.getX(i) + x, Z = a.getZ(i) + z;
        a.setXYZ(i, X, ground(X, Z) + 0.5, Z);
      }
      return q;
    });
    const pm2 = new T.Mesh(mergeGeometries(pools), poolM[k]);
    pm2.renderOrder = 3;
    S.add(pm2);
  }
  const spray = (() => {
    const n = 420, g = new T.BufferGeometry(), a = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) a.set([-212 + rnd() * 168, rnd(), rnd(), rnd()], i * 4);
    g.setAttribute("position", new T.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute("a", new T.BufferAttribute(a, 4));
    const m = new T.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { t: { value: 0 }, k: { value: 0 }, map: { value: soft }, px: { value: 900 }, c: { value: new T.Color("#d5dde0") } }, vertexShader: "attribute vec4 a;uniform float t,k,px;varying float o;void main(){float l=fract(a.y+t*(.12+a.z*.1));vec3 p=vec3(a.x+sin(a.w*40.+t*.3)*3.,1.+l*(6.+9.*k)*(.5+a.w),24.+a.z*16.+l*12.);vec4 v=modelViewMatrix*vec4(p,1.);o=sin(l*3.14)*(.05+.13*k)*step(.02,k);gl_PointSize=px*(9.+a.w*13.)*(.6+l)/-v.z;gl_Position=projectionMatrix*v;}", fragmentShader: "uniform sampler2D map;uniform vec3 c;varying float o;void main(){gl_FragColor=vec4(c,texture2D(map,gl_PointCoord).a*o);}" });
    const p = new T.Points(g, m);
    p.frustumCulled = false;
    p.renderOrder = 5;
    S.add(p);
    return m;
  })();
  const rain = (() => {
    const n = small ? 1400 : 3200, p = new Float32Array(n * 6), e = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const x = rnd() * 160 - 80, y = rnd() * 90, z = rnd() * 160 - 80;
      p.set([x, y, z, x, y, z], i * 6);
      e.set([0, 1], i * 2);
    }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.BufferAttribute(p, 3));
    g.setAttribute("e", new T.BufferAttribute(e, 1));
    const m = new T.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { t: { value: 0 }, k: { value: 0 }, c: { value: new T.Vector3() } }, vertexShader: "attribute float e;uniform float t;uniform vec3 c;varying float o;void main(){vec3 p=position;p.y=mod(p.y-t*62.-c.y,90.);p.x=mod(p.x-c.x,160.)-80.;p.z=mod(p.z-c.z,160.)-80.;p+=vec3(c.x,c.y-45.,c.z);p+=e*vec3(.18,1.7,0.);vec4 v=modelViewMatrix*vec4(p,1.);o=smoothstep(4.,16.,-v.z)*smoothstep(80.,40.,-v.z);gl_Position=projectionMatrix*v;}", fragmentShader: "uniform float k;varying float o;void main(){gl_FragColor=vec4(.75,.82,.86,o*k);}" });
    const l = new T.LineSegments(g, m);
    l.frustumCulled = false;
    l.renderOrder = 6;
    S.add(l);
    return m;
  })();
  const VIEWS = { valley: [V(-30, 104, 478), V(112, 6, 74)], station: [V(-128, 46, 208), V(-20, 12, 28)], machines: [V(-24, 15.5, 80), V(-1, 8.8, 47)], city: [V(196, 62, 352), V(292, 17, 116)] };
  let view = "valley", from = null, k0 = 1;
  const place = (n) => {
    const [p, t] = VIEWS[n], a = cam.aspect, wide = Math.max(1, 1.62 / a);
    return [t.clone().add(p.clone().sub(t).multiplyScalar(wide)), t.clone()];
  };
  const go = (n, now) => {
    view = n;
    front.visible = n !== "machines";
    hall.visible = n === "machines";
    low.visible = n !== "machines";
    R.shadowMap.needsUpdate = true;
    const [p, t] = place(n);
    if (now) {
      cam.position.copy(p);
      ctl.target.copy(t);
      k0 = 1;
    } else {
      from = [cam.position.clone(), ctl.target.clone(), p, t];
      k0 = 0;
    }
  };
  const comp = new EffectComposer(R, new T.WebGLRenderTarget(4, 4, { type: T.HalfFloatType, samples: small ? 2 : 4 })), bloom = new UnrealBloomPass(new T.Vector2(4, 4), 0.16, 0.45, 1);
  comp.addPass(new RenderPass(S, cam));
  comp.addPass(bloom);
  comp.addPass(new OutputPass());
  const size = () => {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return;
    R.setSize(w, h);
    comp.setPixelRatio(R.getPixelRatio());
    comp.setSize(w, h);
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
    spray.uniforms.px.value = h * R.getPixelRatio() * 0.9;
    if (k0 >= 1) go(view, true);
  };
  const resized = new ResizeObserver(() => { size(); wake(); });
  resized.observe(host);
  const st = { flow: 303, run: [1, 1, 1, 0], out: -1, dark: 0, spill: 0, rain: 0.5, dry: 0 }, cur = { spill: 0, rain: 0.5, dry: 0, dark: 0, front: 1 };
  let sky = "";
  const setSky = (d) => {
    R.shadowMap.needsUpdate ||= sky !== (d ? "dry" : "wet");
    const k = d ? "dry" : "wet";
    if (k === sky || !skies[k]) return;
    sky = k;
    S.background = skies[k].bg;
    S.environment = skies[k].env;
    S.backgroundRotation.y = S.environmentRotation.y = d ? DRY_SKY_TURN : WET_SKY_TURN;
  };
  let last = performance.now();
  const ck = { getDelta() {
    const n = performance.now(), d = (n - last) / 1e3;
    last = n;
    return d;
  } };
  let lvl = -1, slow = 0.02, slowTurns = 0, dtLast = 0, frames = 0, tt = 0;
  const stalled = stallCounter();
  const step = (dt) => {
    tt += calm ? 0 : dt;
    const e = 1 - Math.exp(-dt * 3.2);
    for (const k of PL) {
      level[k] += (target[k] * (st.dark ? 0 : 1) - level[k]) * (st.dark ? 1 - Math.exp(-dt * 14) : e);
      const v = level[k] * (st.dark ? 0.6 + 0.4 * Math.sin(tt * 18) : 1);
      glowM[k].emissiveIntensity = v * (k === "hosp" ? 1.9 : k[0] === "s" ? 7 : 2.7);
      lampM[k].opacity = v * 0.85;
      poolM[k].opacity = v * 0.5;
    }
    glowM.cross.emissiveIntensity = level.hosp * 2.4;
    for (const k of ["spill", "rain", "dry", "dark"]) cur[k] += (st[k] - cur[k]) * (k === "dark" ? 1 - Math.exp(-dt * 9) : e);
    falls.forEach((f, i) => {
      const a = clamp(cur.spill * 10 * (cur.spill > 0.02 ? 1 : 0) - [4, 5, 3, 6, 2, 7, 1, 8, 0, 9][i], 0, 1);
      f.material.uniforms.t.value = tt;
      f.material.uniforms.a.value = a * 0.96;
      f.material.uniforms.light.value.setRGB(0.62, 0.64, 0.64).multiplyScalar(1 - cur.dry * 0.1);
      gates[i].rotation.x = -a * 0.62;
    });
    spray.uniforms.t.value = tt;
    spray.uniforms.k.value = cur.spill;
    rain.uniforms.t.value = tt;
    rain.uniforms.k.value = view === "machines" ? 0 : cur.rain * 0.3;
    rain.uniforms.c.value.copy(cam.position);
    low.material.uniforms.time.value = tt * (0.25 + st.flow / 900);
    low.position.y = lvl += (mix(-4.4, 1.1, Math.min(1, st.flow / 430)) - lvl) * e;
    wn2.offset.set(tt * 4e-3, tt * 9e-3);
    units.forEach((u, i) => {
      const want = st.dark || !st.run[i] ? 0 : 1;
      u.sp += (want - u.sp) * (1 - Math.exp(-dt * 1.4));
      u.rot.rotation.y -= calm ? 0 : u.sp * dt * 5;
      for (const [n, w] of discs) if (n === i) w.visible = !!want;
      u.lamp.material.emissive.set(st.out === i ? "#ff3b2a" : want ? "#57e08a" : "#4a4a40");
    });
    winLit.emissiveIntensity = st.dark ? 0.05 : 1.15;
    hallL.forEach((l) => l.intensity = st.dark ? 6 : view === "machines" ? 95 : 40);
    setSky(cur.dry > 0.5);
    R.toneMappingExposure = view === "machines" ? mix(0.95, 0.3, cur.dark) : mix(0.78, 0.27, cur.dark);
    haze.color.set("#6f7d86").lerp(new T.Color("#a98f86"), cur.dry);
    haze.density = mix(5e-4, 3e-4, cur.dry) + cur.rain * 3e-4;
    S.backgroundIntensity = mix(0.62, 0.5, cur.dry);
    S.environmentIntensity = mix(0.85, 0.75, cur.dry);
    sun.intensity = mix(0.9, 3.4, cur.dry);
    if (view === "machines") {
      S.environmentIntensity = 0.38;
      sun.intensity = 0;
    }
    sun.color.set("#c9d3dc").lerp(new T.Color("#ffb67e"), cur.dry);
    low.material.uniforms.sunColor.value.setRGB(0.5, 0.38, 0.28).multiplyScalar(cur.dry);
    if (k0 < 1) {
      k0 = Math.min(1, k0 + dt / (calm ? 0.01 : 1.8));
      const q = k0 * k0 * (3 - 2 * k0);
      cam.position.lerpVectors(from[0], from[2], q);
      cam.position.y += Math.sin(q * Math.PI) * 14;
      ctl.target.lerpVectors(from[1], from[3], q);
    }
    ctl.minDistance = view === "machines" ? 18 : 60;
    ctl.update();
    const gy = ground(cam.position.x, cam.position.z) + 3;
    if (cam.position.y < gy) cam.position.y = gy;
  };
  const frame = () => {
    if (stopped) return;
    raf = requestAnimationFrame(frame);
    if (!active || !host.isConnected || document.hidden || !host.clientWidth || calm && performance.now() > awakeUntil) {
      ck.getDelta();
      return;
    }
    const gap = ck.getDelta();
    if (stalled(gap)) onStalled?.();
    dtLast = Math.min(0.2, gap);
    step(Math.min(0.05, dtLast));
    R.info.reset();
    comp.render();
    frames++;
    slow = mix(slow, dtLast, 0.05);
    if (frames % 45 === 0 && slow > 0.036 && R.getPixelRatio() > 0.8) {
      R.setPixelRatio(R.getPixelRatio() * 0.85);
      comp.setPixelRatio(R.getPixelRatio());
      slowTurns = 0;
    } else if (frames % 45 === 0) {
      slowTurns = slow > 0.06 ? slowTurns + 1 : 0;
      if (slowTurns === 4) onSlow?.();
    }
    for (const [i, el] of tags.entries()) {
      const v = TAGS[i][1].clone().project(cam), on = view !== "machines" && v.z < 1 && Math.abs(v.x) < 0.95 && Math.abs(v.y) < 0.95;
      el.hidden = !on;
      if (on) {
        el.style.transform = `translate(-50%,-100%) translate(${(v.x * 0.5 + 0.5) * host.clientWidth}px,${(0.5 - v.y * 0.5) * host.clientHeight}px)`;
      }
    }
  };
  const TAGS: [string, T.Vector3][] = [["Hospital", V(178, 53, 70)], ["Factory", V(478, 62, 76)], ["Markets", V(225, 20, 214)]];
  const tags = TAGS.map(([n]) => {
    const e = document.createElement("span");
    e.className = "pointer-events-none absolute left-0 top-0 text-[15px] font-semibold text-white [text-shadow:0_1px_3px_#000,0_0_8px_#000]";
    e.setAttribute("aria-hidden", "true");
    e.textContent = n;
    e.hidden = true; // placed by the first frame
    host.append(e);
    return e;
  });
  const pick = hits.map(([k, i, c, s]) => {
    const m = new T.Mesh(new T.BoxGeometry(s.x, s.y, s.z));
    m.position.copy(c);
    m.userData = { k, i };
    m.updateMatrixWorld();
    return m;
  }), ray = new T.Raycaster();
  let dn: [number, number] | null = null;
  R.domElement.addEventListener("webglcontextlost", (e) => { e.preventDefault(); if (!stopped) onLost(); });
  ctl.addEventListener("start", wake);
  ctl.addEventListener("change", wake);
  R.domElement.addEventListener("pointerdown", (e) => dn = [e.clientX, e.clientY]);
  R.domElement.addEventListener("pointerup", (e) => {
    if (!dn || Math.hypot(e.clientX - dn[0], e.clientY - dn[1]) > 6 || view === "machines") return;
    const b = R.domElement.getBoundingClientRect();
    ray.setFromCamera(new T.Vector2((e.clientX - b.left) / b.width * 2 - 1, 1 - (e.clientY - b.top) / b.height * 2), cam);
    const h = ray.intersectObjects(pick)[0];
    if (h) onPick(h.object.userData.k, h.object.userData.i);
  });
  {
    const by = new Map<T.Material, T.Mesh[]>();
    for (const o of [...S.children] as T.Mesh<T.BufferGeometry, T.Material>[]) if (o.isMesh && o.geometry.type === "BoxGeometry" && o.visible) (by.get(o.material) || by.set(o.material, []).get(o.material)).push(o);
    for (const [m, l] of by) if (l.length > 1) {
      const g = mergeGeometries(l.map((o) => {
        o.updateMatrix();
        return o.geometry.clone().applyMatrix4(o.matrix);
      }));
      const q = new T.Mesh(g, m);
      q.castShadow = q.receiveShadow = true;
      S.add(q);
      l.forEach((o) => S.remove(o));
    }
  }
  {
    const plain = (o: any) => o.isMesh && o.visible && !o.userData.alone && o.material.type === "MeshStandardMaterial" && !o.material.map && !o.material.vertexColors && !o.material.emissive.getHex() && !o.material.clippingPlanes && !o.material.onBeforeCompile.toString().includes("uniforms"), by: Record<string, any[]> = {};
    for (const o of S.children.filter(plain) as any[]) (by[Math.round(o.material.roughness * 3) + "|" + Math.round(o.material.metalness * 2)] ||= []).push(o);
    for (const l of Object.values(by)) if (l.length > 1) {
      const g = mergeGeometries(l.map((o) => {
        o.updateMatrix();
        let q2 = o.geometry.clone().applyMatrix4(o.matrix);
        if (q2.index) q2 = q2.toNonIndexed();
        const n = q2.attributes.position.count, c = new Float32Array(n * 3), k = o.material.color, e = new T.BufferGeometry();
        for (let i = 0; i < n; i++) c.set([k.r, k.g, k.b], i * 3);
        e.setAttribute("position", q2.attributes.position);
        e.setAttribute("normal", q2.attributes.normal);
        e.setAttribute("color", new T.BufferAttribute(c, 3));
        return e;
      })), m = l[0].material.clone();
      m.color.set("#fff");
      m.vertexColors = true;
      m.side = T.DoubleSide;
      const q = new T.Mesh(g, m);
      q.castShadow = q.receiveShadow = true;
      S.add(q);
      l.forEach((o) => S.remove(o));
    }
  }
  /** The station front and the machine hall hold hundreds of small parts that never move. Parts of one material become one mesh; the look stays the same. */
  const fuse = (root: T.Object3D, moving: readonly T.Object3D[] = []) => {
    const by = new Map<string, T.Mesh<T.BufferGeometry, T.Material>[]>();
    const walk = (o: any) => {
      if (moving.includes(o) || !o.visible) return;
      if (o.isMesh && !Array.isArray(o.material) && !o.material.transparent) { const key = [o.material.uuid, o.castShadow, o.receiveShadow, o.renderOrder].join(); by.set(key, [...(by.get(key) ?? []), o]); }
      o.children.forEach(walk);
    };
    root.updateMatrixWorld(true);
    root.children.forEach(walk);
    const back = root.matrixWorld.clone().invert();
    for (const l of by.values()) {
      if (l.length < 2 || l.some((o) => o.children.length)) continue;
      const names = Object.keys(l[0].geometry.attributes).filter((a) => l.every((o) => o.geometry.attributes[a])), flat = l.some((o) => !o.geometry.index);
      if ((l[0].material as T.MeshStandardMaterial).map && !names.includes("uv")) continue;
      const joined = mergeGeometries(l.map((o) => {
        const g = (flat && o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()).applyMatrix4(back.clone().multiply(o.matrixWorld));
        for (const a of Object.keys(g.attributes)) if (!names.includes(a)) g.deleteAttribute(a);
        return g;
      }));
      if (!joined) continue;
      const q = new T.Mesh(joined, l[0].material);
      q.castShadow = l[0].castShadow; q.receiveShadow = l[0].receiveShadow; q.renderOrder = l[0].renderOrder;
      root.add(q);
      l.forEach((o) => { o.removeFromParent(); o.geometry.dispose(); });
    }
  };
  fuse(front);
  fuse(hall, units.map((u) => u.rot));
  for (const u of units) fuse(u.rot);
  size();
  go("valley", true);
  const loadSky = async (k: "wet" | "dry") => { skies[k] ??= await hdr(`sky_${k}`); if (!stopped) { setSky(cur.dry > 0.5); wake(); } };
  /** Ready when the ground and the sky of this season are here. The other sky follows by itself; without it the first one stays. */
  const ready = (async () => {
    await Promise.resolve();
    const first = st.dry ? "dry" : "wet";
    cur.dry = st.dry; cur.rain = st.rain; cur.spill = st.spill;
    await Promise.all([loadSky(first), filesReady]);
    if (stopped) return;
    last = performance.now(); wake(); frame();
    void loadSky(first === "dry" ? "wet" : "dry").catch(() => undefined);
  })();
  return {
    ready, go: (n: ValleyView, now = false) => { go(n, now); wake(); }, view: () => view as ValleyView, frames: () => frames, info: () => R.info.render, camera: () => cam.position.toArray(),
    sync(state: ValleyState, on: Readonly<Record<string, boolean>>) { Object.assign(st, state); for (const k of PL) target[k] = on[k] ? 1 : 0; wake(); },
    setCalm(next: boolean) { calm = next; wake(); },
    setActive(next: boolean) { active = next; wake(); },
    /** Turns or moves nearer from the keyboard, inside the same limits as a finger or a mouse. */
    orbit(turn: number, tilt: number, nearer: number) {
      const at = new T.Spherical().setFromVector3(cam.position.clone().sub(ctl.target));
      at.theta += turn; at.phi = clamp(at.phi + tilt, 0.2, ctl.maxPolarAngle); at.radius = clamp(at.radius * nearer, ctl.minDistance, ctl.maxDistance);
      k0 = 1; cam.position.copy(ctl.target).add(new T.Vector3().setFromSpherical(at)); wake();
    },
    /** Runs the picture forward without waiting, for tests and captures. */
    settle() { for (let i = 0; i < 60; i++) step(0.05); wake(); },
    dispose() {
      stopped = true; cancelAnimationFrame(raf); resized.disconnect(); ctl.dispose();
      const drop = (m: T.Material) => { for (const v of Object.values(m)) if (v instanceof T.Texture) v.dispose(); m.dispose(); };
      S.traverse((o) => { const mesh = o as T.Mesh; mesh.geometry?.dispose(); if (mesh.material) [mesh.material].flat().forEach(drop); });
      pictures.forEach((t) => t.dispose());
      for (const sky of Object.values(skies)) { sky.bg.dispose(); sky.env.dispose(); }
      sun.dispose(); bloom.dispose(); comp.dispose(); pm.dispose(); R.dispose(); R.forceContextLoss();
      tags.forEach((tag) => tag.remove()); R.domElement.remove();
    },
  };
}
