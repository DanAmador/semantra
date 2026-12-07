import { create } from "zustand";

import type { CameraDirectorApi } from "@/shared/types/camera";

interface CameraDirectorState {
  director: CameraDirectorApi | null;
  setDirector: (director: CameraDirectorApi | null) => void;
}

export const useCameraDirectorStore = create<CameraDirectorState>((set) => ({
  director: null,
  setDirector: (director) => set({ director }),
}));
