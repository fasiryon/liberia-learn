"use client";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { tapPlace } from "@/lib/interactive-labs/v2/definitions/controlRoomModel";
import type { OwnSceneProps } from "@/lib/interactive-labs/v2/ownParts";
import { SCENE_HEIGHT } from "../sceneLayout";
import { useSceneActive } from "../useSceneActive";
import { useMoment } from "./moment";
import { startValley, type Valley, type ValleyView } from "./valley";
import { onScreen, pictureInWords, valleyPicture } from "./year";

const VIEWS: readonly [ValleyView, string][] = [["valley", "Valley"], ["station", "Station"], ["machines", "Machines"], ["city", "City"]];
const PLACES = { h: "homes", s: "markets", hosp: "hospital", fact: "factory" } as const;
const TURN = 0.12;

/** The valley the owner approved, for the Best and Good pictures. It draws the state it is given and sends ordinary taps. */
export function ValleyScene({ state, profile, reducedMotion, dispatch, onReady, onDowngrade }: OwnSceneProps) {
  const root = useRef<HTMLDivElement>(null), host = useRef<HTMLDivElement>(null), valley = useRef<Valley | null>(null);
  const [view, setView] = useState<ValleyView>("valley");
  const moment = useMoment(), active = useSceneActive(root), fidelity = state.fidelity!;
  const shown = onScreen(fidelity, moment), dark = moment.phase === "dark";
  const now = useRef({ shown, dark, tap: (_place: string, _index: number) => {}, onReady, onDowngrade });
  now.current = { shown, dark, onReady, onDowngrade, tap: (place, index) => {
    const name = PLACES[place as keyof typeof PLACES];
    if (name && moment.phase === "plan" && !shown.finished) dispatch({ type: "set-variable", ...tapPlace(name, index, fidelity.variables) });
  } };

  useEffect(() => {
    if (!host.current) return;
    let live = true, scene: Valley;
    try {
      scene = startValley(host.current, { small: profile === "STANDARD", calm: reducedMotion, onPick: (place, index) => now.current.tap(place, index), onLost: () => now.current.onDowngrade("context"), onSlow: () => now.current.onDowngrade("performance"), onStalled: () => now.current.onDowngrade("creation") });
    } catch { now.current.onDowngrade("creation"); return; }
    valley.current = scene;
    const first = valleyPicture(now.current.shown, now.current.dark); scene.sync(first.state, first.on);
    scene.ready.then(() => { if (live) { const seen = host.current; if (seen) { seen.dataset.labFramesRendered = String(scene.frames()); seen.dataset.labSceneReady = "true"; } now.current.onReady(); } }, () => { if (live) now.current.onDowngrade("creation"); });
    return () => { live = false; valley.current = null; scene.dispose(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one scene for one quality; later changes go through the effects below
  }, [profile]);
  useEffect(() => { const picture = valleyPicture(shown, dark); valley.current?.sync(picture.state, picture.on); });
  useEffect(() => { valley.current?.setCalm(reducedMotion); }, [reducedMotion]);
  useEffect(() => { valley.current?.setActive(active); }, [active]);
  const look = (next: ValleyView) => { setView(next); valley.current?.go(next, reducedMotion); };
  const onKeyDown = (event: KeyboardEvent) => {
    const by: Record<string, [number, number, number]> = { ArrowLeft: [-TURN, 0, 1], ArrowRight: [TURN, 0, 1], ArrowUp: [0, -TURN / 2, 1], ArrowDown: [0, TURN / 2, 1], "+": [0, 0, 0.9], "=": [0, 0, 0.9], "-": [0, 0, 1.1] };
    if (!by[event.key]) return;
    event.preventDefault(); valley.current?.orbit(...by[event.key]);
  };
  return (
    <div ref={root} className={`relative ${SCENE_HEIGHT} w-full overflow-hidden bg-[#6d7a80]`}>
      <div ref={host} data-lab-renderer="three@own-scene" data-lab-scene-turn={shown.turn} tabIndex={0} role="img" aria-label={`${pictureInWords(shown, dark)} Arrow keys turn the picture, plus and minus move nearer or away.`} onKeyDown={onKeyDown}
        className="absolute inset-0 focus-visible:outline focus-visible:outline-4 focus-visible:outline-offset-[-4px] focus-visible:outline-white [&_canvas]:block [&_canvas]:cursor-grab [&_canvas]:touch-pan-y" />
      <div role="group" aria-label="Look at" className="cr-views">{VIEWS.map(([id, label]) => <button key={id} type="button" aria-pressed={view === id} onClick={() => look(id)}>{label}</button>)}</div>
    </div>
  );
}
