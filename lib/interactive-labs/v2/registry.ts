import { circuitDefinition } from "./definitions/circuit";
import { leverDefinition } from "./definitions/lever";
import { liftingLeverDefinition } from "./definitions/liftingLever";
import { solidsDefinition } from "./definitions/solids";
import { heartG4Definition, heartG9Definition } from "./definitions/heart";
import { controlRoomDefinition } from "./definitions/controlRoom";
import { countyDefinition, waterDefinition, fractionsDefinition } from "./definitions/firstThree";
import type { InteractiveLabDefinition, LabState } from "./types";

export const interactiveLabDefinitions = Object.freeze({ [solidsDefinition.id]: solidsDefinition, [leverDefinition.id]: leverDefinition, [liftingLeverDefinition.id]: liftingLeverDefinition, [circuitDefinition.id]: circuitDefinition, [controlRoomDefinition.id]: controlRoomDefinition, [countyDefinition.id]: countyDefinition, [waterDefinition.id]: waterDefinition, [fractionsDefinition.id]: fractionsDefinition, [heartG9Definition.id]: heartG9Definition, [heartG4Definition.id]: heartG4Definition });
export function getInteractiveLabDefinition(id: string): InteractiveLabDefinition<LabState> | null { return interactiveLabDefinitions[id as keyof typeof interactiveLabDefinitions] as InteractiveLabDefinition<LabState> | undefined ?? null; }
