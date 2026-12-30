import type { OwnLabParts } from "@/lib/interactive-labs/v2/ownParts";

/** Labs that bring their own scene and panel (RX-010). Each loads only with its lab. */
export const OWN_PARTS: Readonly<Record<string, () => Promise<OwnLabParts>>> = Object.freeze({
  "mount-coffee-hydropower": () => import("./controlRoom/ControlRoom").then((file) => file.controlRoomParts),
});
