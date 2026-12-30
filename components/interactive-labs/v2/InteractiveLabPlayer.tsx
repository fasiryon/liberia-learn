"use client";
import { Component, lazy, Suspense, type ComponentType, type ReactNode } from "react";
import { loadChunkWithRetry } from "@/lib/interactive-labs/v2/loadChunk";
import { LAB_LOADERS, type LabLoader } from "@/lib/interactive-labs/v2/labLoaders";
import { OWN_PARTS } from "./ownParts";
import { LabPlayer, type LabPlayerProps } from "./LabPlayer";

const NotAvailable = () => <p className="p-6">This lab is not available.</p>;
const Opening = () => <p role="status" className="p-6">Opening the lab…</p>;

/** The lab's own file could not be loaded, for example with no connection and no copy on this device. */
class LabFileBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <div role="alert" className="p-6"><p>This lab is not available. Check your connection, then try again.</p>
      <button type="button" onClick={() => window.location.reload()} className="mt-4 min-h-11 rounded-full bg-cyan-300 px-6 font-bold text-slate-950">Try again</button></div>;
  }
}

type PlayerProps = Omit<LabPlayerProps, "definition" | "tools" | "own">;
const withOneLab = (id: string, load: LabLoader) => lazy(async () => {
  const [definition, own] = await Promise.all([loadChunkWithRetry(load), Object.hasOwn(OWN_PARTS, id) ? loadChunkWithRetry(OWN_PARTS[id]) : undefined]);
  const tools = definition.fidelity?.learningTools ? (await loadChunkWithRetry(() => import("./LearningTools"))).LearningTools : undefined;
  return { default: function OneLab(props: PlayerProps) { return <LabPlayer definition={definition} tools={tools} own={own} {...props} />; } };
});
const PLAYERS: Readonly<Record<string, ComponentType<PlayerProps>>> = Object.fromEntries(Object.entries(LAB_LOADERS).map(([id, load]) => [id, withOneLab(id, load)]));

/**
 * The player for one lab. A pupil downloads the shared player and the file group of the lab that is opened. Labs written in
 * one file come together: the three Grade 7 labs, and the two hearts. Every other lab stays on the server.
 */
export function InteractiveLabPlayer({ labId = "g4-solid-figures", ...props }: { labId?: string } & PlayerProps) {
  const Player = Object.hasOwn(PLAYERS, labId) ? PLAYERS[labId] : null;
  return Player ? <LabFileBoundary key={labId}><Suspense fallback={<Opening />}><Player {...props} /></Suspense></LabFileBoundary> : <NotAvailable />;
}
