import type { InteractiveLabDefinition, LabState } from "./types";

export type LabLoader = () => Promise<InteractiveLabDefinition<LabState>>;

/**
 * Each lab, or small group of labs, in a file of its own, so a pupil downloads only the group that is opened. The server uses registry.ts, which
 * holds them all; a test keeps the two lists the same. Never import a definition here without `import()`.
 */
export const LAB_LOADERS: Readonly<Record<string, LabLoader>> = Object.freeze({
  "g4-solid-figures": () => import("./definitions/solids").then((lab) => lab.solidsDefinition),
  "fixture-lever": () => import("./definitions/lever").then((lab) => lab.leverDefinition),
  "g9-lifting-lever": () => import("./definitions/liftingLever").then((lab) => lab.liftingLeverDefinition),
  "fixture-simple-circuit": () => import("./definitions/circuit").then((lab) => lab.circuitDefinition),
  "mount-coffee-hydropower": () => import("./definitions/controlRoom").then((lab) => lab.controlRoomDefinition),
  "g7-liberia-counties": () => import("./definitions/firstThree").then((lab) => lab.countyDefinition),
  "g7-water-particles": () => import("./definitions/firstThree").then((lab) => lab.waterDefinition),
  "g7-fraction-manipulatives": () => import("./definitions/firstThree").then((lab) => lab.fractionsDefinition),
  "g9-human-heart": () => import("./definitions/heart").then((lab) => lab.heartG9Definition),
  "g4-human-heart": () => import("./definitions/heart").then((lab) => lab.heartG4Definition),
});
