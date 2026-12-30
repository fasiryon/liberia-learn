// Living surfaces for HIGH/STANDARD (imports `three`, so LOW and FALLBACK_2D never load it). Everything is computed in
// the shader: no textures to download. A finished part also paints its own cut face, so it needs no section cap.
import * as THREE from "three";
import type { RenderItem } from "@/lib/interactive-labs/v2/fidelity/renderList";
import type { BuiltFinish, SurfaceFinish } from "@/lib/interactive-labs/v2/fidelity/types";
import { threeTransparent } from "@/lib/interactive-labs/v2/fidelity/framePlan";
import { HIGHLIGHT_COLOR, mixHexColor } from "@/lib/interactive-labs/v2/fidelity/palette";

const LOOK: Readonly<Record<SurfaceFinish, { roughness: number; clearcoat: number; metalness?: number }>> = {
  timber: { roughness: 0.78, clearcoat: 0 }, concrete: { roughness: 0.92, clearcoat: 0 }, steel: { roughness: 0.38, clearcoat: 0, metalness: 0.82 }, earth: { roughness: 1, clearcoat: 0 },
   muscle: { roughness: 0.44, clearcoat: 0.5 }, vessel: { roughness: 0.44, clearcoat: 0.3 }, valve: { roughness: 0.55, clearcoat: 0.3 } };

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

// RX-008 built surfaces. Positions are scaled to scene units in the vertex shader, so grain is the same size on every
// part and parts can still share one material and one instanced draw.
const NOISE = `float h3(vec3 p){return fract(sin(dot(p,vec3(12.9898,78.233,37.719)))*43758.5453);}
float n3(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z);}`;
// Each sets `tone` (a brightness factor near 1) and may set the colour. L is the long axis of the part.
const BUILT: Readonly<Record<BuiltFinish, string>> = {
  timber: `vec3 q=vL>1.5?vS.zxy:vL>.5?vS.yxz:vS;float w=n3(vec3(q.x*.9,q.y*5.,q.z*5.));float ring=.5+.5*sin((length(q.yz+vec2(.31,.17))*34.)+w*7.+q.x*.6);
    float fibre=n3(vec3(q.x*2.2,q.y*62.,q.z*62.));tone=.74+.2*ring+.2*fibre-.16*smoothstep(.72,.9,n3(vec3(q.x*1.1,q.y*24.,q.z*24.)));`,
  concrete: `float a=n3(vS*3.2),b=n3(vS*19.),c=n3(vS*64.);tone=.82+.16*a+.12*b+.08*c-.42*smoothstep(.83,.9,n3(vS*27.+4.));tone*=1.-.16*smoothstep(.0,.35,.35-abs(fract(vS.y*.9)-.5)*2.);`,
  steel: `tone=.86+.2*n3(vec3(vS.x*4.,vS.y*46.,vS.z*4.));diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.38,.2,.11),.55*smoothstep(.6,.82,n3(vS*7.)));`,
  earth: `float a=n3(vS*.55),b=n3(vS*3.4),c=n3(vS*17.);float yard=length(vS.xz*vec2(.8,1.15));float grass=smoothstep(4.4,7.4,yard+a*2.6-1.);
    diffuseColor.rgb=mix(diffuseColor.rgb,mix(vec3(.16,.27,.075),vec3(.33,.38,.13),b),grass);tone=.72+.24*a+.18*b+.22*c-.2*smoothstep(.8,.9,n3(vS*9.));`,
};
function builtShader(shader: { vertexShader: string; fragmentShader: string }, finish: BuiltFinish): void {
  shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vS;varying float vL;")
    .replace("#include <begin_vertex>", `#include <begin_vertex>
  mat4 toScene=modelMatrix;
  #ifdef USE_INSTANCING
  toScene=modelMatrix*instanceMatrix;
  #endif
  vec3 size=vec3(length(toScene[0].xyz),length(toScene[1].xyz),length(toScene[2].xyz));vS=position*size;vL=size.y>size.x&&size.y>=size.z?1.:size.z>size.x?2.:0.;`);
  shader.fragmentShader = shader.fragmentShader.replace("#include <common>", `#include <common>\nvarying vec3 vS;varying float vL;\n${NOISE}`)
    .replace("#include <color_fragment>", `#include <color_fragment>\nfloat tone=1.;{${BUILT[finish]}}\ndiffuseColor.rgb*=tone;`)
    .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor=clamp(roughnessFactor*(1.5-.5*tone),.05,1.);");
}

export function finishMaterial(item: RenderItem, finish: SurfaceFinish): THREE.MeshPhysicalMaterial {
  const { roughness, clearcoat, metalness = 0 } = LOOK[finish], faded = threeTransparent(item);
  const material = new THREE.MeshPhysicalMaterial({
    color: item.highlighted ? mixHexColor(item.color, HIGHLIGHT_COLOR, 0.5) : item.color, emissive: item.highlighted ? HIGHLIGHT_COLOR : item.color, emissiveIntensity: item.highlighted ? 0.16 : item.emissive * 0.5,
    roughness, metalness, clearcoat, clearcoatRoughness: 0.32, side: THREE.DoubleSide, forceSinglePass: true, transparent: faded, depthWrite: !faded, opacity: faded ? item.alpha : 1,
    clippingPlanes: item.clip ? [new THREE.Plane(new THREE.Vector3(...item.clip.normal), -item.clip.offset)].map((plane) => plane.negate()) : [],
  });
  const muscle = finish === "muscle", cut = !!item.clip;
  material.onBeforeCompile = (shader) => {
    if (finish in BUILT) return builtShader(shader, finish as BuiltFinish);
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
