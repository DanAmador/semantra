import { create } from "zustand";

import {
  DEFAULT_SCENE_LOOK,
  readSceneLook,
  type KindLook,
  type RelationLook,
  type SceneLook,
} from "./sceneLook";

import { migrateLegacyTypeColors } from "@/features/scene/canvas/legacyThemeMigration";
import {
  SCENE_DEFAULT_NODE_COLOR,
  SCENE_NODE_TYPE_PALETTE,
} from "@/features/scene/canvas/sceneTheme";

/**
 * The kind colours, beside the per-state node and link styles an older build saved: still
 * written (empty) so a saved Workspace keeps its shape, never read (see `hydrate`).
 */
interface KindColourSettings {
  typeColors: Record<string, string>;
  nodeStyles: Record<string, unknown>;
  edgeStyles: Record<string, unknown>;
}

/**
 * What a saved Workspace keeps of the Scene's style: the kind colours and the look
 * (`sceneLook.ts`). The look is optional: an older saved Workspace has none.
 */
export type WorkspaceStyleSettings = KindColourSettings & { look?: SceneLook };

// Defaults only: fresh sources/types get these; saved per-source `typeColors`
// always win, see `deterministicTypeColor` below. The territory hues, which the
// node shader draws mixed half with ink (`sceneTheme.ts`, #128).
const TYPE_COLOR_PALETTE: readonly string[] = SCENE_NODE_TYPE_PALETTE;

// Default/untyped node colour (draws as the prototype's ungrouped ink dot).
const DEFAULT_TYPE_COLOR = SCENE_DEFAULT_NODE_COLOR;

export const getDefaultVisualizationSettings = (): KindColourSettings => ({
  typeColors: {},
  nodeStyles: {},
  edgeStyles: {},
});

export const deterministicTypeColor = (type: string): string => {
  const normalized = type.trim();
  if (!normalized) return DEFAULT_TYPE_COLOR;

  let hash = 2166136261;
  for (let i = 0; i < normalized.length; i += 1) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  return TYPE_COLOR_PALETTE[Math.abs(hash) % TYPE_COLOR_PALETTE.length] ?? DEFAULT_TYPE_COLOR;
};

interface GraphVisualStyleState {
  sourceId: string | null;
  typeColors: Record<string, string>;
  look: SceneLook;
  revision: number;
  saveRevision: number;
  /**
   * Takes saved settings. Per-state node and link styles an older build saved are not read: the
   * states are the renderer's own now, and the look scales them all. A `look` replaces the
   * current one; settings without one leave it as it is.
   */
  hydrate: (sourceId: string | null, settings?: Partial<WorkspaceStyleSettings> | null) => void;
  ensureTypeColors: (types: Iterable<string | null | undefined>) => void;
  setTypeColor: (type: string, color: string) => void;
  resetTypeColor: (type: string) => void;
  /** Merges one part of the look (nodes, links or territories). */
  setLook: <Part extends keyof SceneLook>(part: Part, patch: Partial<SceneLook[Part]>) => void;
  /** Merges into one kind's look; `null` drops it (the kind draws as every node does). */
  setKindLook: (kind: string, patch: Partial<KindLook> | null) => void;
  /** Merges into one relation's look; `null` drops it (its links draw as every link does). */
  setRelationLook: (relation: string, patch: Partial<RelationLook> | null) => void;
  /** Every size, width and opacity back to 1, every kind's and relation's look dropped, or one part's. */
  resetLook: (part?: keyof SceneLook) => void;
  serialize: () => WorkspaceStyleSettings;
}

export const useGraphVisualStyleStore = create<GraphVisualStyleState>((set, get) => {
  const markDirty = (updater: (state: GraphVisualStyleState) => Partial<GraphVisualStyleState>) => {
    set((state) => {
      const patch = updater(state);
      return {
        ...patch,
        revision: state.revision + 1,
        saveRevision: state.saveRevision + 1,
      };
    });
  };

  return {
    sourceId: null,
    typeColors: {},
    look: DEFAULT_SCENE_LOOK,
    revision: 0,
    saveRevision: 0,

    hydrate: (sourceId, settings) => {
      set((state) => ({
        sourceId,
        // Saved docs and share links hold every kind colour in full, so the ember theme's
        // untouched defaults move onto the paper ones (#128); edited ones stay.
        typeColors: migrateLegacyTypeColors({ ...settings?.typeColors }),
        look: settings && "look" in settings ? readSceneLook(settings.look) : state.look,
        revision: state.revision + 1,
        saveRevision: state.saveRevision,
      }));
    },

    ensureTypeColors: (types) => {
      const nextColors = { ...get().typeColors };
      let changed = false;

      for (const rawType of types) {
        const type = rawType?.trim();
        if (!type || nextColors[type]) continue;
        nextColors[type] = deterministicTypeColor(type);
        changed = true;
      }

      if (!changed) return;
      markDirty(() => ({ typeColors: nextColors }));
    },

    setTypeColor: (type, color) => {
      const normalizedType = type.trim();
      if (!normalizedType) return;
      markDirty((state) => ({
        typeColors: {
          ...state.typeColors,
          [normalizedType]: color,
        },
      }));
    },

    resetTypeColor: (type) => {
      const normalizedType = type.trim();
      if (!normalizedType) return;
      markDirty((state) => ({
        typeColors: {
          ...state.typeColors,
          [normalizedType]: deterministicTypeColor(normalizedType),
        },
      }));
    },

    setLook: (part, patch) => {
      markDirty((state) => ({
        look: readSceneLook({ ...state.look, [part]: { ...state.look[part], ...patch } }),
      }));
    },

    setKindLook: (kind, patch) => {
      markDirty((state) => {
        const { [kind]: current, ...others } = state.look.node.kinds;
        const kinds = patch === null ? others : { ...others, [kind]: { ...current, ...patch } };
        return { look: readSceneLook({ ...state.look, node: { ...state.look.node, kinds } }) };
      });
    },

    setRelationLook: (relation, patch) => {
      markDirty((state) => {
        const { [relation]: current, ...others } = state.look.link.relations;
        const relations = patch === null ? others : { ...others, [relation]: { ...current, ...patch } };
        return { look: readSceneLook({ ...state.look, link: { ...state.look.link, relations } }) };
      });
    },

    resetLook: (part) => {
      markDirty((state) => ({
        look: part ? { ...state.look, [part]: DEFAULT_SCENE_LOOK[part] } : DEFAULT_SCENE_LOOK,
      }));
    },

    serialize: () => {
      const { typeColors, look } = get();
      return { ...getDefaultVisualizationSettings(), typeColors, look };
    },
  };
});

/** The colour a kind's Dataset gives it: under any colour picked for it in its Filters row menu. */
export const paletteKindColor = (typeColors: Readonly<Record<string, string>>, kind: string): string =>
  typeColors[kind] ?? deterministicTypeColor(kind);

/** A kind's colour as the Scene draws it: the one picked in its Filters row menu, else its Dataset's. */
export const kindColorOf = (
  state: Pick<GraphVisualStyleState, "typeColors" | "look">,
  kind: string
): string => state.look.node.kinds[kind]?.color ?? paletteKindColor(state.typeColors, kind);

export const getNodeTypeColor = (type: string | null | undefined): string => {
  const normalized = type?.trim();
  if (!normalized) return DEFAULT_TYPE_COLOR;
  return kindColorOf(useGraphVisualStyleStore.getState(), normalized);
};
