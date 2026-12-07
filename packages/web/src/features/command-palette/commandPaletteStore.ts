import { create } from "zustand";

import type { QueryProposal, RemoteQueryDraft } from "@/entities/query/model/remoteQuery";

/** One path endpoint seed: a bare `string` seeds the slot's search draft, an object seeds an already-resolved, locked endpoint that renders as a chip immediately. */
export type PathSeedEndpoint = string | { id: string; label: string };
export type PathSeed = [PathSeedEndpoint, PathSeedEndpoint];
export type PalettePhase =
  | { kind: "browse" }
  | { kind: "compose"; draft: RemoteQueryDraft }
  | { kind: "review"; proposal: QueryProposal };

interface CommandPaletteStoreState {
  /**
   * The centred pop-up (`CommandPalette`) is open (ticket 071): Cmd-K and `/` (`sceneShortcuts.ts`),
   * the toolbar's command palette button (ticket 073), a path gesture, a lens and a query list open it.
   * The empty Scene's box, which hosts the same composer inline, yields while it is open, so two
   * composers never show at once.
   */
  isOpen: boolean;
  query: string;
  mode: "path" | "neighbor" | null;
  /** Active `ComposerDescriptor` id when a descriptor-driven mode is open, else `null`. Orthogonal to `mode`: a descriptor mode always sets `mode: null`. */
  descriptorId: string | null;
  pathSeed: PathSeed | null;
  phase: PalettePhase;
  open: (options?: { mode?: "path" | "neighbor" | null; pathSeed?: PathSeed | null }) => void;
  close: () => void;
  /** Counts the commands the pop-up ran; the empty Scene's card reads it to stay away while a run is in flight (ticket 083). */
  runCount: number;
  /** The pop-up's way out once a command is dispatched: closes like `close` and counts the run. */
  closeAfterRun: () => void;
  toggle: () => void;
  setQuery: (query: string) => void;
  setMode: (mode: "path" | "neighbor" | null) => void;
  setDescriptorId: (descriptorId: string | null) => void;
  setPathSeed: (seed: PathSeed | null) => void;
  beginCompose: (draft: RemoteQueryDraft) => void;
  review: (proposal: QueryProposal) => void;
  editProposal: () => void;
}

export const useCommandPaletteStore = create<CommandPaletteStoreState>((set) => ({
  isOpen: false,
  query: "",
  mode: null,
  descriptorId: null,
  pathSeed: null,
  phase: { kind: "browse" },
  open: (options) => set({
    isOpen: true,
    mode: options?.mode !== undefined ? options.mode : null,
    descriptorId: null,
    pathSeed: options?.pathSeed !== undefined ? options.pathSeed : null,
    phase: { kind: "browse" },
  }),
  close: () => set({ isOpen: false, query: "", mode: null, descriptorId: null, pathSeed: null, phase: { kind: "browse" } }),
  runCount: 0,
  closeAfterRun: () => set((state) => ({ isOpen: false, runCount: state.runCount + 1, query: "", mode: null, descriptorId: null, pathSeed: null, phase: { kind: "browse" } })),
  toggle: () => set((state) => ({ isOpen: !state.isOpen, query: "", mode: null, descriptorId: null, pathSeed: null, phase: { kind: "browse" } })),
  setQuery: (query) => set({ query }),
  setMode: (mode) => set({ mode }),
  setDescriptorId: (descriptorId) => set({ descriptorId }),
  setPathSeed: (pathSeed) => set({ pathSeed }),
  beginCompose: (draft) => set({ phase: { kind: "compose", draft }, mode: null, descriptorId: null }),
  review: (proposal) => set({ phase: { kind: "review", proposal } }),
  editProposal: () => set((state) => state.phase.kind === "review"
    ? { phase: { kind: "compose", draft: proposalToDraft(state.phase.proposal) } }
    : state),
}));

const proposalToDraft = (proposal: QueryProposal): RemoteQueryDraft => {
  const operation = proposal.plan.operation;
  switch (operation.kind) {
    case "lookup": return { kind: "lookup", entityText: operation.entity.label, depth: operation.depth };
    case "path": return { kind: "path", sourceText: operation.sources[0]?.label ?? "", targetText: operation.targets[0]?.label ?? "", intent: operation.semantic?.intent ?? "" };
    case "match": return { kind: "match", typeText: operation.type.label, filters: operation.predicates.map((predicate) => ({ field: predicate.property.label, value: predicate.kind === "entity" ? predicate.value.label : String(predicate.value) })), limit: operation.limit };
    default: return { kind: "lookup", entityText: "", depth: 0 };
  }
};
