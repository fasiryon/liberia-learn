"use client";
import { getInteractiveLabDefinition } from "@/lib/interactive-labs/v2/registry";
import { controlRoomParts } from "../controlRoom/ControlRoom";
import { LearningTools } from "../LearningTools";
import { LabPlayer, type LabPlayerProps } from "../LabPlayer";

/** For the review harness and tests only: it carries every lab, so nothing has to be loaded first. Pupil pages use InteractiveLabPlayer. */
export function RegistryLabPlayer({ labId, ...props }: { labId: string } & Omit<LabPlayerProps, "definition" | "tools" | "own">) {
  const definition = getInteractiveLabDefinition(labId);
  return definition ? <LabPlayer definition={definition} tools={LearningTools} own={labId === "mount-coffee-hydropower" ? controlRoomParts : undefined} {...props} /> : <p className="p-6">This lab is not available.</p>;
}
