// Living surfaces for HIGH/STANDARD (imports `three`, so LOW and FALLBACK_2D never load it). Everything is computed in
// the shader: no textures to download. A finished part also paints its own cut face, so it needs no section cap.
import * as THREE from "three";
import type { RenderItem } from "@/lib/interactive-labs/v2/fidelity/renderList";
import type { SurfaceFinish } from "@/lib/interactive-labs/v2/fidelity/types";
import { threeTransparent } from "@/lib/interactive-labs/v2/fidelity/framePlan";
import { HIGHLIGHT_COLOR, mixHexColor } from "@/lib/interactive-labs/v2/fidelity/palette";

const LOOK: Readonly<Record<SurfaceFinish, { roughness: number; clearcoat: number }>> = { muscle: { roughness: 0.44, clearcoat: 0.5 }, vessel: { roughness: 0.44, clearcoat: 0.3 }, valve: { roughness: 0.55, clearcoat: 0.3 } };

// Three layers of wavy grain: coarse and fine fibres, and slow patches.
const GRAIN = `vec3 grain(vec3 p){
  float a=sin(p.y*17.+p.x*9.+sin(p.z*5.+p.x*3.)*1.6);
  float b=sin(p.y*41.+p.x*23.+sin(p.x*11.+p.z*7.)*1.3);
  float c=sin(p.x*6.3+p.z*4.1)*sin(p.y*5.2-p.z*3.3);
  return vec3(a,b,c);
}`;
const MUSCLE_COLOUR = `grease=smoothstep(.38,.92,vFat+fb.z*.16+fb.x*.05);
  float outer=smoothstep(-.1,.25,vOut);
  grease*=outer;
  diffuseColor.rgb*=mix(.8,1.,outer)*(1.+fb.x*.018+fb.y*.022+fb.z*.09);
  diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.86,.62,.3),grease*.72);`;
// Raised fibres and soft fat, from the slope of the same grain.
const MUSCLE_RELIEF = `{
  float hh=(fb.x*.0016+fb.y*.0011)*(1.-grease)+grease*(.012+fb.z*.008);
  vec3 px=dFdx(-vViewPosition),py=dFdy(-vViewPosition),r1=cross(py,normal),r2=cross(normal,px);
  float de=dot(px,r1);
  vec3 slope=sign(de)*(dFdx(hh)*r1+dFdy(hh)*r2);
  normal=normalize(abs(de)*normal-slope);
}`;

export function finishMaterial(item: RenderItem, finish: SurfaceFinish): THREE.MeshPhysicalMaterial {
  const { roughness, clearcoat } = LOOK[finish], faded = threeTransparent(item);
  const material = new THREE.MeshPhysicalMaterial({
    color: item.highlighted ? mixHexColor(item.color, HIGHLIGHT_COLOR, 0.5) : item.color, emissive: item.highlighted ? HIGHLIGHT_COLOR : item.color, emissiveIntensity: item.highlighted ? 0.16 : item.emissive * 0.5,
    roughness, clearcoat, clearcoatRoughness: 0.32, side: THREE.DoubleSide, forceSinglePass: true, transparent: faded, depthWrite: !faded, opacity: faded ? item.alpha : 1,
    clippingPlanes: item.clip ? [new THREE.Plane(new THREE.Vector3(...item.clip.normal), -item.clip.offset)].map((plane) => plane.negate()) : [],
  });
  const muscle = finish === "muscle", cut = !!item.clip;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float fat;attribute float tint;varying float vFat,vOut,vTint;varying vec3 vP;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvFat=fat;vTint=tint;vP=position;vOut=dot(normalize(position),normal);");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying float vFat,vOut,vTint;varying vec3 vP;\n${GRAIN}`)
      .replace("#include <color_fragment>", `#include <color_fragment>\nvec3 fb=grain(vP);float grease=0.;\nif(vTint>1.5)diffuseColor.rgb=vec3(.68,.36,.23);else if(vTint>.5)diffuseColor.rgb=vec3(.1,.115,.3);else{${muscle ? MUSCLE_COLOUR : "diffuseColor.rgb*=1.+fb.z*.07;"}}`)
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>\n${muscle ? MUSCLE_RELIEF : ""}`)
      .replace("#include <opaque_fragment>", `${cut ? "if(!gl_FrontFacing){float g2=sin(vP.x*38.+sin(vP.y*21.)*2.)*sin(vP.y*33.);outgoingLight=vec3(.62,.20,.17)*(1.+g2*.06);}" : ""}\n#include <opaque_fragment>`);
  };
  // three.js would otherwise reuse the first compiled variant for every finish.
  material.customProgramCacheKey = () => `lab-finish:${finish}:${cut}`;
  return material;
}
