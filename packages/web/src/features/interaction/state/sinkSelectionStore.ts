import { create } from "zustand";

export type SinkTargetType = "gravitySink" | "semanticSink";

export type SelectedSinkTarget = Readonly<{
  type: SinkTargetType;
  id: string;
}>;

interface SinkSelectionState {
  selectedSink: SelectedSinkTarget | null;
  isEditing: boolean;
  selectSink: (target: SelectedSinkTarget | null) => void;
  startEditing: () => void;
  stopEditing: () => void;
}

export const useSinkSelectionStore = create<SinkSelectionState>((set) => ({
  selectedSink: null,
  isEditing: false,
  selectSink: (target) => set({ selectedSink: target, isEditing: false }),
  startEditing: () => set({ isEditing: true }),
  stopEditing: () => set({ isEditing: false }),
}));
