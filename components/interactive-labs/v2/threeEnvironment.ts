// RX-005 A10/A7: environment rigs for the three.js renderer. Private to ThreeScene (imports `three`).
// Everything is procedural (0 bytes on disk) and deterministic; no textures are downloaded.
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { EnvironmentRigId } from "@/lib/interactive-labs/v2/fidelity/palette";

export const DAYLIGHT_SKY = { zenith: "#78a9d6", horizon: "#e7eef1", ground: "#b9c9b2" } as const;

const skyVertex = `varying vec3 vDir; void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const skyFragment = `uniform vec3 uZenith; uniform vec3 uHorizon; uniform vec3 uGround; varying vec3 vDir;
void main() {
  float h = vDir.y;
  vec3 colour = h > 0.0 ? mix(uHorizon, uZenith, pow(smoothstep(0.0, 0.85, h), 0.8)) : mix(uHorizon, uGround, smoothstep(0.0, 0.25, -h));
  gl_FragColor = vec4(colour, 1.0);
  #include <colorspace_fragment>
}`;

/** The sky dome mesh; its triangle count is THREE_SKY_TRIANGLES in framePlan.ts (checked by test). */
export const skyGeometry = (radius: number) => new THREE.SphereGeometry(radius, 32, 16);

function skyDome(radius: number): THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial> {
  const material = new THREE.ShaderMaterial({ vertexShader: skyVertex, fragmentShader: skyFragment, side: THREE.BackSide, depthWrite: false, fog: false, uniforms: {
    uZenith: { value: new THREE.Color(DAYLIGHT_SKY.zenith) }, uHorizon: { value: new THREE.Color(DAYLIGHT_SKY.horizon) }, uGround: { value: new THREE.Color(DAYLIGHT_SKY.ground) },
  } });
  const mesh = new THREE.Mesh(skyGeometry(radius), material);
  mesh.name = "environment-sky"; mesh.renderOrder = -10; mesh.frustumCulled = false;
  return mesh;
}

export type EnvironmentRig = { shadows: boolean; dispose: () => void };

type RigLights = { sky: THREE.HemisphereLight; key: THREE.DirectionalLight; fill: THREE.DirectionalLight; ground: THREE.Object3D };

/**
 * SPECIMEN: a warm studio for one object held up to look at. No floor and no sky; the page's light backdrop shows
 * through. A soft key, a warm light from behind for the outline, and on HIGH the reflections of a lit room and
 * shadows the object casts on itself.
 */
function specimenRig(renderer: THREE.WebGLRenderer, scene: THREE.Scene, lights: RigLights, high: boolean): EnvironmentRig {
  const { sky, key, fill, ground } = lights;
  scene.background = null; ground.visible = false;
  sky.color.set("#fff8ee"); sky.groundColor.set("#c9a58e"); sky.intensity = high ? 0 : 1.5;
  key.color.set("#fff3e4"); key.intensity = 3.1; key.position.set(-4, 6, 7);
  fill.color.set("#ffd2b0"); fill.intensity = 2.2; fill.position.set(5, 3, -6);
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.98;
  if (!high) return { shadows: false, dispose: () => {} };
  const pmrem = new THREE.PMREMGenerator(renderer), room = new RoomEnvironment(), reflections = pmrem.fromScene(room, 0.04);
  room.dispose(); pmrem.dispose();
  scene.environment = reflections.texture; scene.environmentIntensity = 0.42;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.shadowMap.autoUpdate = false; renderer.shadowMap.needsUpdate = true;
  key.castShadow = true; key.shadow.mapSize.set(1024, 1024); key.shadow.bias = -0.0008; key.shadow.normalBias = 0.03; key.shadow.radius = 5;
  Object.assign(key.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 1, far: 22 }); key.shadow.camera.updateProjectionMatrix();
  return { shadows: true, dispose: () => { scene.environment = null; reflections.dispose(); key.shadow.map?.dispose(); } };
}

/**
 * DAYLIGHT on HIGH: sky dome, image-based lighting prefiltered from that same sky (PMREM), PBR Neutral tone
 * mapping, light haze and one sun shadow map that is redrawn only when shadow casters move (A7).
 * DAYLIGHT on STANDARD: sky dome and haze only. STUDIO keeps the existing plain backdrop.
 */
export function applyEnvironmentRig(renderer: THREE.WebGLRenderer, scene: THREE.Scene, lights: RigLights, options: { rig: EnvironmentRigId; profile: "HIGH" | "STANDARD"; targetBox?: { min: readonly number[]; max: readonly number[] } }): EnvironmentRig {
  const sun = lights.key;
  if (options.rig === "SPECIMEN") return specimenRig(renderer, scene, lights, options.profile === "HIGH");
  if (options.rig !== "DAYLIGHT") return { shadows: false, dispose: () => {} };
  const sky = skyDome(140);
  scene.add(sky);
  scene.background = null;
  scene.fog = new THREE.Fog(DAYLIGHT_SKY.horizon, 34, 150);
  let environment: THREE.WebGLRenderTarget | null = null;
  const high = options.profile === "HIGH";
  if (high) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    const envSky = skyDome(10);
    envScene.add(envSky);
    environment = pmrem.fromScene(envScene, 0.02);
    scene.environment = environment.texture;
    scene.environmentIntensity = 0.55;
    envSky.geometry.dispose(); envSky.material.dispose(); pmrem.dispose();
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 1;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.shadowMap.autoUpdate = false;
    sun.castShadow = true;
    // A7 as amended (performance re-check 2026-10-06): 1024 px on every device; 2048 sat at the HIGH texture limit and,
    // with clipped cutaway materials, cost too much per frame.
    const size = 1024;
    sun.shadow.mapSize.set(size, size);
    // A7: fit the shadow camera to the lab's target box when it declares one (the region the camera can look at).
    const box = options.targetBox;
    if (box) {
      const center = new THREE.Vector3((box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2);
      const radius = Math.max(4, 0.5 * Math.hypot(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]) + 4);
      const direction = sun.position.clone().sub(sun.target.position).normalize();
      sun.target.position.copy(center); scene.add(sun.target);
      sun.position.copy(center).addScaledVector(direction, radius * 2);
      Object.assign(sun.shadow.camera, { left: -radius, right: radius, top: radius, bottom: -radius, near: 0.5, far: radius * 4 });
    } else Object.assign(sun.shadow.camera, { left: -11, right: 11, top: 9, bottom: -9, near: 1, far: 40 });
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.02;
    renderer.shadowMap.needsUpdate = true;
  }
  return {
    shadows: high,
    dispose: () => {
      sky.removeFromParent(); sky.geometry.dispose(); sky.material.dispose();
      if (environment) { scene.environment = null; environment.dispose(); }
      scene.fog = null;
      sun.shadow.map?.dispose();
    },
  };
}
