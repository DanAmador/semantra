import { toast } from "sonner";
import { create } from "zustand";

import { useGraphStore } from "@/entities/brain/store";
import { isUserQuery } from "@/entities/query/model/queryOrigin";
import { hydrateWorkspace } from "@/entities/workspace/workspaceDoc";
import { runSceneRestore } from "@/features/scene/query-explorer/restoreScene";
import { errorMessage } from "@/shared/lib/errors";

/**
 * "Continue where you left off" (#61, owner ruling 2026-09-27: option (i)).
 *
 * The base scene still starts clean on reload (046d98a1: hydrating over the demo
 * bootstrap layered stale paths and a growing timeline onto it). Instead, the previous
 * session's saved scene is captured once at boot, before this session's 5 s autosave
 * can overwrite it, and offered as an explicit choice. Continuing restores it exactly
 * like a share link does: hydrate (which replaces, never layers), then re-run.
 */
interface SavedScene {
  raw: string;
  userQueryCount: number;
}

interface SavedSceneOfferState {
  /** The offer, or null when there is nothing worth offering, or it was used/dismissed. */
  saved: SavedScene | null;
  /** Record the previous session's raw saved doc (boot only). */
  offer: (raw: string | null) => void;
  dismiss: () => void;
  /** Restore the saved scene; the offer is spent either way. */
  continueSavedScene: () => Promise<void>;
}

const summarize = (raw: string | null): SavedScene | null => {
  if (!raw) return null;
  try {
    const doc = JSON.parse(raw) as { namedQueries?: unknown };
    if (!Array.isArray(doc.namedQueries)) return null;
    const userQueryCount = (doc.namedQueries as Parameters<typeof isUserQuery>[0][]).filter(
      (query) => query && typeof query.id === "string" && isUserQuery(query),
    ).length;
    return userQueryCount > 0 ? { raw, userQueryCount } : null;
  } catch {
    return null;
  }
};

export const useSavedSceneOfferStore = create<SavedSceneOfferState>((set, get) => ({
  saved: null,
  offer: (raw) => set({ saved: summarize(raw) }),
  dismiss: () => set({ saved: null }),
  continueSavedScene: async () => {
    const saved = get().saved;
    if (!saved) return;
    set({ saved: null });
    try {
      await hydrateWorkspace(JSON.parse(saved.raw));
      await runSceneRestore({ force: true });
      useGraphStore.getState().requestResync();
    } catch (error) {
      toast.error("Your saved scene couldn't be restored.", {
        description: errorMessage(error, "The saved scene is damaged."),
      });
    }
  },
}));
