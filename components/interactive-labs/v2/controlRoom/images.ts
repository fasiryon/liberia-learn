// The valley's own pictures. They are built into files of their own, so the app keeps them on the device after the first visit.
// Ground, walls, trees and skies: Poly Haven, CC0. See docs/labs/mount-coffee-control-room/DESIGN.md.
import concreteC from "./images/concrete_c.webp";
import concreteN from "./images/concrete_n.webp";
import concreteR from "./images/concrete_r.webp";
import dirtC from "./images/dirt_c.webp";
import dirtN from "./images/dirt_n.webp";
import dirtR from "./images/dirt_r.webp";
import islandTree02 from "./images/island_tree_02.webp";
import landC from "./images/land_c.webp";
import landN from "./images/land_n.webp";
import landR from "./images/land_r.webp";
import leafC from "./images/leaf_c.webp";
import pachiraAquatica01 from "./images/pachira_aquatica_01.webp";
import palm from "./images/palm.webp";
import plasterC from "./images/plaster_c.webp";
import plasterN from "./images/plaster_n.webp";
import plasterR from "./images/plaster_r.webp";
import rockC from "./images/rock_c.webp";
import skyDry from "./images/sky_dry.webp";
import skyWet from "./images/sky_wet.webp";
import zincC from "./images/zinc_c.webp";
import zincN from "./images/zinc_n.webp";
import zincR from "./images/zinc_r.webp";

/** Next gives a picture as an object with its address; a plain bundler gives the address itself. */
const address = (file: unknown): string => typeof file === "string" ? file : (file as { src: string }).src;

export const IMAGES: Readonly<Record<string, string>> = Object.freeze({
  concrete_c: address(concreteC),
  concrete_n: address(concreteN),
  concrete_r: address(concreteR),
  dirt_c: address(dirtC),
  dirt_n: address(dirtN),
  dirt_r: address(dirtR),
  island_tree_02: address(islandTree02),
  land_c: address(landC),
  land_n: address(landN),
  land_r: address(landR),
  leaf_c: address(leafC),
  pachira_aquatica_01: address(pachiraAquatica01),
  palm: address(palm),
  plaster_c: address(plasterC),
  plaster_n: address(plasterN),
  plaster_r: address(plasterR),
  rock_c: address(rockC),
  sky_dry: address(skyDry),
  sky_wet: address(skyWet),
  zinc_c: address(zincC),
  zinc_n: address(zincN),
  zinc_r: address(zincR),
});
