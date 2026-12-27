// The human heart, once for Grade 9 (Science unit 6, The heart and circulation) and once for Grade 4 (Science unit 1,
// Digestion and the human body). Same scanned heart and same engine; the words, parts and questions fit the grade.
// The labs give no grade: checks stay RAW_OBSERVATION and a teacher marks what the pupil writes.
import type { InteractiveLabDefinition, LabAction, LabState, LearningCheck } from "../types";
import { HIGH_FIDELITY_SPEC_VERSION, type FlowDefinition, type FlowNode, type HighFidelitySpec, type SurfaceFinish } from "../fidelity/types";
import { composeHighFidelity } from "../fidelity/engine";
import { curveThrough } from "../fidelity/curve";
import { withPulses } from "../fidelity/pulse";
import { scanGeometry, scanPosition } from "../fidelity/geometry/scans";
import type { Vec3 } from "../fidelity/math";
import meta from "../assets/human-heart/meta.json";

export const HEART_G9_LAB_ID = "g9-human-heart";
export const HEART_G4_LAB_ID = "g4-human-heart";
export const HEART_LAB_VERSION = "1.0.0";
/** Blood one lower room pushes out in one beat of a resting adult. Held constant, and the lab says so. */
export const MILLILITRES_PER_BEAT = 70;

withPulses();

const CREDIT: HighFidelitySpec["credit"] = {
  text: "Real human heart: Kristen Browne and Heidi Schlehlein, Human Reference Atlas (HuBMAP), CC BY 4.0. We simplified it, coloured it and added the movement.",
  links: [
    { label: "The heart", href: "https://purl.humanatlas.io/ref-organ/heart-male/v1.3" },
    { label: "The blood vessels", href: "https://purl.humanatlas.io/ref-organ/blood-vasculature-male/v1.3" },
    { label: "The licence", href: "https://creativecommons.org/licenses/by/4.0/" },
  ],
};

const POOR = "#4a6fb8", RICH = "#c93a30", WALL = "#8f2f29", ATRIUM = "#7e2c30", VALVE = "#efdcb0", CORONARY = "#e0563f";
type Words = { label: string; job: string };
type Part = { id: string; color: string; finish: SurfaceFinish; apart: Vec3; g9: Words; /** Absent: drawn for Grade 4, but not named or asked about. */ g4?: Words };
/** The heart faces the pupil, so the person's left is on the right of the screen. */
const PARTS: readonly Part[] = [
  { id: "ra", color: ATRIUM, finish: "muscle", apart: [-1.5, 0.5, 0], g9: { label: "Right atrium", job: "Collects blood low in oxygen from the body, then passes it to the right ventricle." }, g4: { label: "Upper room, right side", job: "Blood comes back from the body and waits here." } },
  { id: "rv", color: WALL, finish: "muscle", apart: [-0.75, -1, 0.6], g9: { label: "Right ventricle", job: "Pumps blood to the lungs. The lungs are close, so its wall is thinner than the left one." }, g4: { label: "Lower room, right side", job: "Squeezes and pushes blood to the lungs." } },
  { id: "la", color: ATRIUM, finish: "muscle", apart: [1.5, 0.75, 0], g9: { label: "Left atrium", job: "Collects blood rich in oxygen from the lungs, then passes it to the left ventricle." }, g4: { label: "Upper room, left side", job: "Fresh blood comes here from the lungs." } },
  { id: "lv", color: WALL, finish: "muscle", apart: [1.15, -0.95, 0], g9: { label: "Left ventricle", job: "Pumps blood to the whole body. It has the thickest wall because it must push blood the farthest." }, g4: { label: "Lower room, left side", job: "The strongest room. It pushes blood to your whole body." } },
  { id: "sep", color: "#8d3239", finish: "muscle", apart: [0.35, -1, 0.3], g9: { label: "Septum", job: "The wall between the two sides. It keeps blood rich in oxygen apart from blood low in oxygen." } },
  { id: "svc", color: POOR, finish: "vessel", apart: [-1.5, 0.95, 0], g9: { label: "Superior vena cava", job: "A vein. It brings blood back from the head and arms." }, g4: { label: "Tube from the head and arms", job: "Brings used blood back to the heart." } },
  { id: "ivc", color: POOR, finish: "vessel", apart: [-1.5, -0.35, 0], g9: { label: "Inferior vena cava", job: "A vein. It brings blood back from the belly and legs." }, g4: { label: "Tube from the belly and legs", job: "Brings used blood back to the heart." } },
  { id: "pa", color: POOR, finish: "vessel", apart: [0.35, 1.45, 0.4], g9: { label: "Pulmonary artery", job: "Carries blood from the right ventricle to the lungs. Unlike other arteries, it carries blood low in oxygen." }, g4: { label: "Tube to the lungs", job: "Takes blood to the lungs to pick up oxygen." } },
  { id: "pv", color: RICH, finish: "vessel", apart: [2.35, 1.35, 0], g9: { label: "Pulmonary veins", job: "Bring blood rich in oxygen from the lungs to the left atrium." }, g4: { label: "Tubes from the lungs", job: "Bring fresh blood back from the lungs." } },
  { id: "ao", color: RICH, finish: "vessel", apart: [-0.1, 1.6, -0.4], g9: { label: "Aorta", job: "The largest artery. It carries blood rich in oxygen from the left ventricle to the body." }, g4: { label: "Biggest tube, to the body", job: "Takes fresh blood to all of your body." } },
  { id: "tri", color: VALVE, finish: "valve", apart: [-1, 0.35, 0.4], g9: { label: "Tricuspid valve", job: "Opens from the right atrium into the right ventricle, then shuts so blood cannot go back." } },
  { id: "mit", color: VALVE, finish: "valve", apart: [0.75, 0.2, 0.4], g9: { label: "Mitral valve", job: "Opens from the left atrium into the left ventricle, then shuts so blood cannot go back." } },
  { id: "pul", color: VALVE, finish: "valve", apart: [0.55, 0.95, 0.6], g9: { label: "Pulmonary valve", job: "The way out of the right ventricle, to the lungs." } },
  { id: "aov", color: VALVE, finish: "valve", apart: [0.05, 1, 0.3], g9: { label: "Aortic valve", job: "The way out of the left ventricle, to the body." } },
  { id: "cor-right", color: CORONARY, finish: "vessel", apart: [-0.75, -1, 0.6], g9: { label: "Right coronary artery", job: "Feeds the heart's own muscle. The heart cannot use the blood passing through its rooms." } },
  { id: "cor-left", color: CORONARY, finish: "vessel", apart: [1.15, -0.95, 0], g9: { label: "Left coronary artery", job: "Feeds much of the heart's own muscle. If it is blocked, that muscle gets too little oxygen and can die: a heart attack." } },
];
const SCAN_PART: Readonly<Record<string, string>> = { "cor-right": "corR", "cor-left": "corL" };
const scanId = (id: string) => SCAN_PART[id] ?? id;
const at = (id: string): Vec3 => scanPosition({ kind: "scan", asset: "human-heart", part: scanId(id) });
const by = (point: Vec3, step: Vec3): Vec3 => [point[0] + step[0], point[1] + step[1], point[2] + step[2]];

/** The cut runs through both upper valves and the tip of the heart, so all four rooms show. It removes the front. */
function openingPlane(): { normal: Vec3; offset: number } {
  const [a, b, c]: Vec3[] = [at("tri"), [1.5, -1.75, 1.35], at("mit")], u = by(b, [-a[0], -a[1], -a[2]]), v = by(c, [-a[0], -a[1], -a[2]]);
  const cross: Vec3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], length = Math.hypot(...cross) * (cross[2] < 0 ? -1 : 1);
  const normal: Vec3 = [cross[0] / length, cross[1] / length, cross[2] / length];
  return { normal, offset: normal[0] * a[0] + normal[1] * a[1] + normal[2] * a[2] };
}

const LINES = meta.lines as unknown as Record<"svc" | "trunk" | "paL" | "pvL" | "asc" | "arch", Vec3[]>;
const bends = (prefix: string, points: Vec3[]): FlowNode[] => points.map((position, index) => ({ id: `${prefix}-${index}`, label: "On the way", position }));

type Edition = { grade: 9 | 4; labId: string; title: string; summary: string; objectiveId: string; conceptId: string; flowNames: [string, string]; guidedPath: HighFidelitySpec["guidedPath"]; authoring: HighFidelitySpec["authoring"]; checks: Omit<LearningCheck, "objectiveId" | "conceptId" | "kind">[] };

function heartSpec(edition: Edition): HighFidelitySpec {
  const g9 = edition.grade === 9, words = (part: Part) => g9 ? part.g9 : part.g4;
  const rooms = ["ra", "la"], pumps = ["rv", "lv", "sep", "cor-right", "cor-left"];
  const stop = (id: string, position = at(id)): FlowNode => { const part = PARTS.find((candidate) => candidate.id === id)!, text = words(part); return { id, label: text?.label ?? "On the way", position, ...(text ? { componentId: id, traceable: true } : {}) }; };
  return {
    specVersion: HIGH_FIDELITY_SPEC_VERSION, authoring: edition.authoring, credit: CREDIT, environment: "SPECIMEN",
    components: PARTS.map((part) => {
      const text = words(part);
      return {
        id: part.id, label: text?.label ?? "Part of the heart", ...(text ? { description: text.job, semanticCues: ["label", "target"] as const } : { selectable: false, showLabel: false }),
        geometry: "sphere", geometryVariants: scanGeometry("human-heart", scanId(part.id), text?.label ?? "Part of the heart"), finish: part.finish,
        transform: { position: at(part.id), rotation: [0, 0, 0], scale: [1, 1, 1] }, material: { color: part.color, roughness: 0.44, metalness: 0, opacity: 1 },
        ...(part.finish === "valve" || part.id.startsWith("cor-") ? { mobileLabel: false } : {}),
      };
    }),
    assemblies: [{ id: "heart", label: "The heart", componentIds: PARTS.map((part) => part.id) }],
    exploded: [{ assemblyId: "heart", offsets: Object.fromEntries(PARTS.map((part) => [part.id, part.apart])) }],
    cutaways: [{ id: "open-heart", label: "Cut the heart open", plane: openingPlane(), removesComponentIds: [], revealsComponentIds: [], slicesComponentIds: PARTS.map((part) => part.id).filter((id) => id !== "svc" && id !== "ivc"), cameraPresetId: "inside" }],
    layers: [], poseTransitions: [],
    variables: [{ id: "rate", label: "Heartbeats in one minute", kind: "discrete", min: 40, max: 220, step: 1, initial: 72, learnerControlled: true }],
    simulation: {
      id: "heart-output", version: "1.0.0", kind: "equation",
      evaluate: ({ variables: { rate } }) => {
        const litresPerMinute = (rate * MILLILITRES_PER_BEAT) / 1000, moving = { active: true, rate: rate / 72, direction: 1 as const };
        return {
          quantities: { beatsPerMinute: rate, litresPerMinute }, flows: { poor: moving, rich: moving }, componentStates: {},
          explanation: g9 ? [
            { id: "output", text: `${rate} beats × ${MILLILITRES_PER_BEAT} mL = ${litresPerMinute.toFixed(1)} litres pushed out by each lower room every minute.` },
            { id: "simple", text: "This model keeps every beat at 70 mL. In hard exercise a real heart also pushes out more with each beat." },
            { id: "oxygen", text: "In a healthy person, blood leaving the heart stays full of oxygen during exercise. Muscles get more oxygen because more blood arrives." },
          ] : [
            { id: "beats", text: `The heart beats ${rate} times in one minute.` },
            { id: "why", text: rate > 100 ? "When you run, your heart beats faster to bring your muscles more blood." : "When you rest, your heart beats more slowly. It never stops, even when you sleep." },
          ],
        };
      },
    },
    pulses: [
      { id: "upper-rooms", label: "Upper rooms squeeze", componentIds: rooms, perMinuteQuantityId: "beatsPerMinute", centre: [0.1, -0.1, 0.1], amount: -0.05, window: [0, 0.22] },
      { id: "lower-rooms", label: "Lower rooms squeeze", componentIds: pumps, perMinuteQuantityId: "beatsPerMinute", centre: [0.1, -0.1, 0.1], amount: -0.07, window: [0.2, 0.54] },
      { id: "arteries", label: "Arteries fill", componentIds: ["ao", "pa"], perMinuteQuantityId: "beatsPerMinute", centre: [0.1, -0.1, 0.1], amount: 0.012, window: [0.25, 0.6] },
    ],
    flows: ([
      { id: "poor", label: edition.flowNames[0], medium: "blood", sourceNodeId: "svc", destinationNodeId: "pa-3", closedLoop: false, visibleByDefault: false, color: "#2558f0",
        nodes: [stop("svc", LINES.svc[0]), ...bends("svc", LINES.svc.slice(1)), stop("ra"), stop("tri"), { id: "rv-in", label: "On the way", position: by(at("tri"), [0.55, -0.35, 0.45]) }, stop("rv", [0.75, -1.35, 1.5]), { id: "rv-out", label: "On the way", position: [0.25, -0.3, 1.2] }, stop("pul"), ...bends("trunk", LINES.trunk.slice(0, 2)), stop("pa", LINES.trunk[2]), ...bends("pa", LINES.paL)] },
      { id: "rich", label: edition.flowNames[1], medium: "blood", sourceNodeId: "pv", destinationNodeId: "arch-down-2", closedLoop: false, visibleByDefault: false, color: "#d02a1e",
        nodes: [stop("pv", LINES.pvL[0]), ...bends("pv", LINES.pvL.slice(1)), stop("la"), stop("mit"), { id: "lv-in", label: "On the way", position: by(at("mit"), [0.55, -0.3, 0.4]) }, stop("lv", [1.15, -1.1, 0.75]), { id: "lv-out", label: "On the way", position: [0.5, -0.5, 0.4] }, stop("aov"), ...bends("asc", LINES.asc), ...bends("arch", LINES.arch.slice(0, 2)), stop("ao", LINES.arch[2]), ...bends("arch-down", LINES.arch.slice(3))] },
    ] satisfies FlowDefinition[]).map((flow) => ({ ...flow, path: curveThrough(flow.nodes.map((node) => node.position)) })),
    camera: {
      defaultPresetId: "front",
      presets: [
        { id: "front", label: "Front", target: [0, -0.28, 0], distance: 11.6, yaw: 0, pitch: 0.08 },
        { id: "back", label: "Back", target: [0, -0.28, 0], distance: 11.6, yaw: Math.PI, pitch: 0.08 },
        { id: "apart", label: "Taken apart", target: [0.25, 0, 0], distance: 15.5, yaw: 0, pitch: 0.05 },
        { id: "inside", label: "Inside", target: [0.1, -0.35, 0.2], distance: 10.4, yaw: 0.12, pitch: 0.1 },
      ],
      constraints: { minDistance: 5, maxDistance: 24, minPitch: -1.2, maxPitch: 1.2, minYaw: -Math.PI, maxYaw: Math.PI },
    },
    guidedPath: edition.guidedPath,
    modes: ["GUIDED", "EXPLORE", "CHALLENGE", "ASSESSMENT"],
    modeStart: {
      EXPLORE: { cameraPresetId: "front", view: { cutawayId: null, explode: { heart: 0 }, shownFlowIds: [] } },
      CHALLENGE: { variables: { rate: 72 }, cameraPresetId: "front", view: { cutawayId: null, explode: { heart: 0 }, shownFlowIds: [] } },
      ASSESSMENT: { variables: { rate: 72 }, cameraPresetId: "apart", view: { cutawayId: null, explode: { heart: 0.8 }, shownFlowIds: [] } },
    },
    challengeStatus: ({ litresPerMinute, beatsPerMinute }) => !g9 ? beatsPerMinute >= 130 && beatsPerMinute <= 170 ? "Well done! This heart belongs to someone who is running." : beatsPerMinute < 130 ? "Not yet. Someone who is running has a faster heart." : "Too fast. Slow it down a little."
      : litresPerMinute >= 10 && litresPerMinute <= 11 ? "Challenge met: between 10 and 11 litres a minute." : `Now ${litresPerMinute.toFixed(1)} litres a minute. The goal is between 10 and 11.`,
    hud: [{ quantityId: "beatsPerMinute", label: g9 ? "Heart rate" : "Beats in a minute", ...(g9 ? { unit: "beats/min" } : {}), digits: 0 }, ...(g9 ? [{ quantityId: "litresPerMinute", label: "Blood pumped", unit: "L/min", digits: 1 }] : [])],
    offline: { remoteAssets: [], maxPackageBytes: 48_000 },
  };
}

const start = (): LabState => ({ mode: "GUIDED", selectedObjectId: null, focusedObjectId: null, rotations: {}, highlightedFeatures: {}, netObjectIds: [], completedChecks: [], retries: 0, hints: 0, lastFeedback: null });

function heartLab(edition: Edition): InteractiveLabDefinition<LabState> {
  const base: InteractiveLabDefinition<LabState> = {
    contractVersion: "interactive-lab-definition/2.0.0", id: edition.labId, version: HEART_LAB_VERSION, title: edition.title, summary: edition.summary, grade: edition.grade, subject: "SCIENCE",
    objectiveIds: [edition.objectiveId], conceptIds: [edition.conceptId],
    releaseBinding: { releaseId: "fixture-unreleased", releaseIdentity: "fixture", activityId: edition.labId, activityVersion: HEART_LAB_VERSION },
    provenance: { source: "Human Reference Atlas scan, CC BY 4.0", reference: "lib/interactive-labs/v2/assets/human-heart/CREDITS.md", author: "Kristen Browne, Heidi Schlehlein (scan); LiberiaLearn (lab)" },
    reviewState: "DRAFT", approvalState: "PENDING",
    scene: { objects: [], lighting: { ambient: "#fff8ee", key: "#fff3e4" }, camera: { fov: 32, minDistance: 5, maxDistance: 24 } },
    interactions: ["set-variable", ...(edition.grade === 9 ? ["trace"] : []), "cutaway", "explode", "inspect", "camera", "answer/check"],
    initialState: start(),
    validateAction: (_state, action: LabAction) => action.type === "mode" || action.type === "reset" ? { ok: true } : { ok: false, reason: action.type === "check" ? "Unknown learning check." : "This lab has no free scene objects." },
    transition: (state, action) => action.type === "reset" ? start() : action.type === "mode" ? { ...state, mode: action.mode, lastFeedback: null } : state,
    checks: edition.checks.map((check) => ({ ...check, kind: "direct-manipulation", objectiveId: edition.objectiveId, conceptId: edition.conceptId })),
    accessibility: { touch: true, keyboard: true, reducedMotion: true, offline: true, fallback: "FALLBACK_2D" },
  };
  return composeHighFidelity(base, heartSpec(edition));
}

const closed = { cutawayId: null, explode: { heart: 0 }, shownFlowIds: [] as string[] };
const SHARED_AUTHORING = {
  scene: "One real human heart, scanned, on a plain warm background. It faces the pupil.",
  internalStructures: "Four rooms, the wall between them and four valves, shown by a cut through both upper valves and the tip.",
  variables: "Heartbeats in one minute, 40 to 220, in steps of 1. It starts at 72.",
  accessibility: "Every part is a button in the parts list and the 2D view. The slider has step buttons. Reduced motion stops the beat and the blood.",
  deviceProfile: "HIGH about 42,000 triangles, STANDARD 26,000, LOW 10,000. Fibres and fat are drawn on HIGH and STANDARD only.",
  offlineFallback: "The scan ships with the app: no outside files. FALLBACK_2D draws each part's outline, and every check works there.",
  evidence: "Checks stay RAW_OBSERVATION. The lab gives no grade; the pupil answers questions in homework and a teacher marks them.",
  exploreMode: "Turn it, take it apart, cut it open, show either blood path and change the heart rate freely.",
};

export const heartG9Definition = heartLab({
  grade: 9, labId: HEART_G9_LAB_ID, title: "Inside a real human heart", objectiveId: "g9-science-u6-heart-circulation", conceptId: "double-circulation",
  summary: "Take a real scanned heart apart, cut it open and follow the blood through two pumps that beat side by side.",
  flowNames: ["Blood low in oxygen", "Blood rich in oxygen"],
  authoring: {
    ...SHARED_AUTHORING,
    learningObjective: "Name the parts of the heart, trace blood through both sides, and use heart rate to work out how much blood the heart pumps in a minute.",
    whyInteractive: "A flat diagram hides that the rooms wrap round each other. Turning, splitting and cutting a real heart shows it, and the pupil's own pulse makes the numbers real.",
    components: "Four rooms, septum, four valves, two venae cavae, pulmonary artery and veins, aorta, two coronary arteries.",
    simulationRules: "Blood pumped each minute = heart rate × 70 mL. The volume of one beat is held constant, and the lab says so.",
    learnerControls: "Turn, take apart, cut open, show a blood path, tap a part, set the heart rate.",
    visualConsequences: "The upper rooms squeeze just before the lower rooms. Beat and blood both speed up with the heart rate.",
    guidedPath: "Meet the heart, take it apart, cut it open, follow both paths, then measure your own pulse.",
    challenge: "Find a heart rate that pumps between 10 and 11 litres a minute.",
    assessment: "Find the left ventricle and the mitral valve, trace blood from the body to the lungs, and reach a target output.",
    misconceptions: "Blood low in oxygen is blue; the heart is one pump; all arteries carry blood rich in oxygen; blood runs out of oxygen in exercise.",
  },
  guidedPath: [
    { id: "meet", prompt: "This is a real human heart, scanned. It faces you, so the person's left side is on your right. Drag to turn it.", cameraPresetId: "front", view: closed },
    { id: "apart", prompt: "Here it is taken apart. Tap a part to read its job. Find the four rooms first.", cameraPresetId: "apart", view: { ...closed, explode: { heart: 0.8 } } },
    { id: "open", prompt: "Now it is cut open. Compare the walls of the two lower rooms. Which is thicker? Think about how far each one pushes blood.", cameraPresetId: "inside", view: { ...closed, cutawayId: "open-heart" } },
    { id: "to-lungs", prompt: "Follow the blue path: body, right side, lungs. Blood is always red. Blue here only means it is low in oxygen.", cameraPresetId: "inside", view: { ...closed, cutawayId: "open-heart", shownFlowIds: ["poor"] } },
    { id: "to-body", prompt: "Follow the red path: lungs, left side, whole body. Both sides beat together, so the heart is two pumps in one.", cameraPresetId: "inside", view: { ...closed, cutawayId: "open-heart", shownFlowIds: ["rich"] } },
    { id: "pulse", prompt: "Count your own pulse for 15 seconds and multiply by 4. Set the heart to beat like yours. How many litres does it pump in a minute?", cameraPresetId: "front", view: closed },
  ],
  checks: [
    { id: "whole-body-pump", prompt: "Tap the room that pumps blood to the whole body.", answer: { componentId: "lv" }, fidelity: { kind: "identify-component", componentId: "lv" }, hints: ["It has the thickest wall.", "The heart faces you, so its left side is on your right."] },
    { id: "no-way-back", prompt: "Tap the valve that stops blood going back into the left atrium.", answer: { componentId: "mit" }, fidelity: { kind: "identify-component", componentId: "mit" }, hints: ["It sits between the left atrium and the left ventricle."] },
    { id: "body-to-lungs", prompt: "Trace blood from the body to the lungs. Tap each part in order, starting at the superior vena cava.", answer: { flowId: "poor" }, fidelity: { kind: "trace-path", flowId: "poor" }, hints: ["Upper room, valve, lower room, valve, then out.", "Both valves on this path are on the right side of the heart."] },
    { id: "ten-litres", prompt: "Set the heart rate so the heart pumps between 10 and 11 litres in a minute.", answer: { quantityId: "litresPerMinute", min: 10, max: 11 }, fidelity: { kind: "reach-target", quantityId: "litresPerMinute", min: 10, max: 11 }, hints: ["Each beat pumps 70 mL, and 1 litre is 1,000 mL.", "Divide 10,000 mL by 70 mL."] },
  ],
});

export const heartG4Definition = heartLab({
  grade: 4, labId: HEART_G4_LAB_ID, title: "Your heart is a pump", objectiveId: "g4-science-u1-human-body-heart", conceptId: "heart-as-pump",
  summary: "Look at a real heart, take it apart and make it beat as fast as yours.",
  flowNames: ["Used blood", "Fresh blood"],
  authoring: {
    ...SHARED_AUTHORING,
    learningObjective: "Say what the heart does, show which room pushes blood to the body, and count a pulse.",
    whyInteractive: "Pupils can feel their heart but never see it. Making a real one beat like their own joins the two.",
    components: "Four rooms and the big tubes, in plain words. The smaller parts are drawn but not named.",
    simulationRules: "The heart beats at the rate the pupil sets. No litres are shown in this grade.",
    learnerControls: "Turn, take apart, cut open, show a blood path, tap a part, set the heartbeats.",
    visualConsequences: "The heart beats faster or slower, and the blood moves with it.",
    guidedPath: "Meet the heart, take it apart, look inside, see the blood move, count your pulse.",
    challenge: "Make the heart beat like the heart of a pupil who is running: between 130 and 170 beats a minute.",
    assessment: "Tap the room that pushes blood to the whole body, and the room where fresh blood arrives.",
    misconceptions: "The heart is heart-shaped; it sits still when you rest; used blood is blue.",
  },
  guidedPath: [
    { id: "meet", prompt: "This is a real heart. Yours is about as big as your fist. Drag to turn it.", cameraPresetId: "front", view: closed },
    { id: "apart", prompt: "Here it is taken apart. Tap a part to read its job. Can you find four rooms?", cameraPresetId: "apart", view: { ...closed, explode: { heart: 0.8 } } },
    { id: "open", prompt: "Look inside. Blood fills these rooms, then the walls squeeze it out.", cameraPresetId: "inside", view: { ...closed, cutawayId: "open-heart" } },
    { id: "blood", prompt: "Blue shows used blood going to the lungs. Red shows fresh blood going to your body. Real blood is always red.", cameraPresetId: "inside", view: { ...closed, cutawayId: "open-heart", shownFlowIds: ["poor", "rich"] } },
    { id: "pulse", prompt: "Feel your pulse. Count the beats for 15 seconds, then multiply by 4. Make this heart beat like yours. If you feel well, jump 10 times and count again, or count for a friend who jumps!", cameraPresetId: "front", view: closed },
  ],
  checks: [
    { id: "whole-body", prompt: "Tap the room that pushes blood to your whole body.", answer: { componentId: "lv" }, fidelity: { kind: "identify-component", componentId: "lv" }, hints: ["It is the strongest room, at the bottom.", "The heart faces you, so its left side is on your right."] },
    { id: "from-lungs", prompt: "Tap the room where fresh blood comes in from the lungs.", answer: { componentId: "la" }, fidelity: { kind: "identify-component", componentId: "la" }, hints: ["It is an upper room.", "It is above the strongest room."] },
  ],
});
