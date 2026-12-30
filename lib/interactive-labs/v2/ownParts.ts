import type { ComponentType, ReactNode } from "react";
import type { CapabilityProfile, LabAction, LabState } from "./types";

/**
 * RX-010: what a lab may bring of its own. The shared player still owns the state, the rules, saving, the picture quality and
 * every step down to a lighter picture. A part only reads the state and sends ordinary lab actions; it decides nothing.
 * Parts load only with their own lab, so no other lab pays for them.
 */
export type OwnSceneProps = Readonly<{
  state: LabState; profile: Extract<CapabilityProfile, "HIGH" | "STANDARD">; reducedMotion: boolean; dispatch: (action: LabAction) => void;
  /** The first full picture is on screen. */
  onReady: () => void;
  /** The scene cannot go on. The player steps down and keeps the same state. */
  onDowngrade: (reason: "context" | "performance" | "creation") => void;
}>;
export type OwnFrameProps = Readonly<{
  state: LabState; dispatch: (action: LabAction) => void; reducedMotion: boolean; title: string;
  /** The picture at the chosen quality, with its loading view. */
  scene: ReactNode;
  /** The player's own controls, to be placed by the lab. */
  quality: ReactNode; pause: ReactNode; restart: ReactNode; notice: string | null;
}>;
export type OwnLabParts = Readonly<{
  /** Used instead of the shared detailed picture. The simple and the flat picture are always the shared ones. */
  Scene: ComponentType<OwnSceneProps>;
  Frame: ComponentType<OwnFrameProps>;
  /** A hook: the state the shared pictures should draw, for example months that have just been played. Taps wait while it differs. */
  useShown: (state: LabState) => LabState;
}>;
