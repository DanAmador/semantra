import {
  Atom,
  Box,
  CircleDot,
  Keyboard,
  Layers,
  Magnet,
  Maximize,
  Redo2,
  Route,
  Settings,
  Square,
  Undo2,
  Workflow,
  type LucideIcon,
} from "lucide-react";

import { useCommandPaletteStore } from "./commandPaletteStore";
import { matchRank } from "./sceneNodeRows";

import { useGraphStore } from "@/entities/brain/store";
import type { CommandCandidate } from "@/entities/query/command/text";
import { LENS_COPY } from "@/features/datasets/lens/lensCopy";
import { useLensStore } from "@/features/datasets/lens/lensStore";
import { similarNotesPalette } from "@/features/host-vault/similarNotesPalette";
import { shortcutKeysOf } from "@/features/interaction/adapters/sceneShortcuts";
import { fitAllNow } from "@/features/interaction/lib/frameSelectionOrFitAll";
import { useCheatsheetStore } from "@/features/interaction/state/cheatsheetStore";
import { redo, undo, selectCanUndo, useQueryHistoryStore } from "@/features/interaction/state/queryHistoryStore";
import { switchDimensionality } from "@/features/scene/camera/dimensionalityReframe";
import { groupingVocabularyFor } from "@/features/scene/derivation/groupings/activeGroupings";
import { useDockStore } from "@/features/scene/dock/dockStore";
import { openPanel } from "@/features/scene/dock/panelCommands";
import { TAB_TITLES, tabIcon } from "@/features/scene/dock/tabTitles";
import { useSimulationStore } from "@/features/scene/graph/simulation/state";
import { groupableDatasets, groupSceneByMeaning } from "@/features/scene/query-explorer/noteGroupsDoor";
import { presetIcon } from "@/features/scene/ui/presetIcons";
import { addSemanticSinkAt } from "@/features/scene/ui/semanticSinkInteractions";
import { toggleGrouping } from "@/features/shell/toolbar/groupToggle";
import { useDevModeStore } from "@/shared/config/devMode";
import { getHost, isEmbedded } from "@/shared/host/currentHost";
import { sinkNames } from "@/shared/lib/sinkNames";
import { useSimulationConfigStore } from "@/shared/store";

/**
 * The palette's "Do" rows: the app's own actions, by name. Each calls what its button, menu row or
 * key already calls, and shows the key the shortcut table has for it. An action that cannot run
 * right now, or in this edition, is not in the list.
 */
export interface PaletteAction {
  id: string;
  name: string;
  icon: LucideIcon;
  /** Other words a person may type for it. */
  words?: readonly string[];
  /** What it is, when the name alone does not say (a Panel, a layout). */
  hint?: string;
  keys?: string;
  /** Stays open: the action goes on inside the palette. */
  staysOpen?: boolean;
  run: () => void;
}

export const ACTION_ROW_PREFIX = "action:";
export const ACTION_HEADING = "Do";
/** How many a typed text lists. */
const MATCHES_SHOWN = 8;

export const isActionRow = (row: { id: string }): boolean => row.id.startsWith(ACTION_ROW_PREFIX);

/** The middle of the Scene on screen, where a new magnet's box opens. */
const sceneCentre = (): { x: number; y: number } | null => {
  const box = document.querySelector("[data-scene-zones]")?.getBoundingClientRect();
  return box ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : null;
};

/**
 * The key for it, out of the shortcut table's two spellings ("⌘Z / Ctrl+Z", "0 / Home"). A host says
 * whether this is an Apple machine; a browser tab does not, so it shows both, as the toolbar does.
 */
const keysOf = (id: string): string | undefined => {
  const keys = shortcutKeysOf(id);
  const all = keys?.split(" / ");
  if (!all?.[0]?.includes("⌘")) return all?.[0];
  const { apple } = getHost();
  if (apple === undefined) return keys;
  return apple ? all[0] : all.at(-1);
};

const similarAction = (): PaletteAction[] => {
  const row = similarNotesPalette()?.rows("similar").rows[0];
  if (!row || row.disabled) return [];
  return [
    { id: "similar", name: "Similar to this note", icon: CircleDot, words: ["related", "alike"], run: () => similarNotesPalette()?.run(row.id) },
  ];
};

/** Every action that can run now, the most used first. `openSettings` is the way to the settings, where there is one. */
export const paletteActions = (openSettings?: () => void): PaletteAction[] => {
  const embedded = isEmbedded();
  const { brain } = useGraphStore.getState();
  const drawn = brain.graph.order > 0;
  const history = useQueryHistoryStore.getState();
  const flat = useSimulationConfigStore.getState().dimensionality === 2;
  const devMode = useDevModeStore.getState().devMode;
  const { presetIds, presetsById, applyPreset } = useSimulationStore.getState();
  const settings = getHost().openSettings ?? openSettings;

  const actions: (PaletteAction | false)[] = [
    ...similarAction(),
    {
      id: "path",
      name: `Path between two ${embedded ? "notes" : "nodes"}`,
      icon: Route,
      words: ["connect", "connection", "route", "how are they linked"],
      staysOpen: true,
      run: () => {
        const palette = useCommandPaletteStore.getState();
        palette.setPathSeed(null);
        palette.setMode("path");
        palette.setQuery("");
      },
    },
    groupableDatasets().length > 0 && {
      id: "group-meaning",
      name: "Group by meaning",
      icon: Layers,
      words: ["cluster", "topics", "sort"],
      run: () => void groupSceneByMeaning(),
    },
    drawn && { id: "fit", name: "Fit the view", icon: Maximize, words: ["zoom to fit", "center", "centre", "frame", "show all"], keys: keysOf("fit-all"), run: fitAllNow },
    drawn && {
      id: "group",
      name: "Group on or off",
      icon: Box,
      words: ["ungroup", "grouping", "folders"],
      keys: keysOf("toggle-grouping"),
      run: () => toggleGrouping(groupingVocabularyFor(brain)),
    },
    selectCanUndo(history) && { id: "undo", name: "Undo", icon: Undo2, words: ["back", "revert"], keys: keysOf("undo-query-change"), run: () => void undo() },
    history.future.length > 0 && !history.busy && { id: "redo", name: "Redo", icon: Redo2, words: ["again"], keys: keysOf("redo-query-change"), run: () => void redo() },
    {
      id: "dimensions",
      name: flat ? "Switch to 3D" : "Switch to 2D",
      icon: flat ? Box : Square,
      words: ["2d", "3d", "flat", "depth", "dimensions"],
      run: () => switchDimensionality(flat ? 3 : 2),
    },
    drawn && { id: "blueprint", name: LENS_COPY.toggle, icon: Workflow, words: ["schema", "kinds", "map"], keys: keysOf("toggle-blueprint"), run: () => useLensStore.getState().toggle() },
    drawn && {
      id: "magnet",
      name: `Add ${sinkNames().semantic.toLowerCase()}`,
      icon: Magnet,
      words: ["magnet", "sink", "attract", "pull together", "topic"],
      run: () => {
        const screenPosition = sceneCentre();
        addSemanticSinkAt({ x: 0, y: 0, z: 0 }, screenPosition ? { openEditor: true, screenPosition } : { openEditor: false });
      },
    },
    ...presetIds.flatMap((id): PaletteAction[] => {
      const preset = presetsById[id];
      if (!preset || (preset.devOnly && !devMode)) return [];
      return [{ id: `layout-${id}`, name: `${preset.label} layout`, icon: presetIcon(preset), words: ["layout", "arrange"], run: () => applyPreset(id) }];
    }),
    ...useDockStore.getState().panels.flatMap((panel): PaletteAction[] =>
      panel.devOnly && !devMode
        ? []
        : [
            {
              id: `panel-${panel.id}`,
              name: panel.label,
              icon: panel.id === "physics" ? Atom : tabIcon(panel.id),
              words: ["panel", ...(TAB_TITLES[panel.id] ? [TAB_TITLES[panel.id] as string] : [])],
              hint: "Panel",
              run: () => openPanel(panel.id),
            },
          ]
    ),
    { id: "shortcuts", name: "Keyboard shortcuts", icon: Keyboard, words: ["keys", "help", "hotkeys"], keys: keysOf("open-cheatsheet"), run: () => useCheatsheetStore.getState().open() },
    settings !== undefined && { id: "settings", name: "Settings", icon: Settings, words: ["options", "preferences", "theme"], run: settings },
  ];
  return actions.filter((action): action is PaletteAction => action !== false);
};

/** Words that only say "do it", before the name of what to do. */
const LEAD_RE = /^(?:open|show|go to|turn (?:on|off)|toggle|switch to|the)\s+/;

/** What one of an action's other words adds to its rank: worse than any match of a name (0 to 3). */
export const OTHER_WORD_RANK = 4;

/**
 * How well `text` names the action: 0 its name, 1 the start of it, 2 the start of a word in it; from
 * `OTHER_WORD_RANK` on by one of its other words. -1 is no match: letters inside a word name nothing.
 */
export const actionRank = (action: Pick<PaletteAction, "name" | "words">, text: string): number => {
  const typed = text.trim().toLowerCase().replace(/\s+/g, " ");
  const bare = typed.replace(LEAD_RE, "");
  let best = -1;
  for (const term of bare === typed ? [typed] : [typed, bare]) {
    if (!term) continue;
    for (const [at, word] of [action.name, ...(action.words ?? [])].entries()) {
      const rank = matchRank(word.toLowerCase(), term);
      if (rank === -1 || rank === 3) continue;
      const scored = rank + (at === 0 ? 0 : OTHER_WORD_RANK);
      if (best === -1 || scored < best) best = scored;
    }
  }
  return best;
};

const actionOf = new WeakMap<CommandCandidate, PaletteAction>();
/** The action a row stands for: its icon and key for the row, its `run` for Enter and a click. */
export const actionOfRow = (row: CommandCandidate): PaletteAction | undefined => actionOf.get(row);

const actionRow = (action: PaletteAction): CommandCandidate => {
  const row: CommandCandidate = {
    id: `${ACTION_ROW_PREFIX}${action.id}`,
    label: action.name,
    ...(action.hint ? { hint: action.hint } : {}),
    group: "Structural",
    confidence: 1,
    program: { sourceText: "", statements: [] },
    commands: [],
    diagnostics: [],
    chips: [],
    disabled: false,
  };
  actionOf.set(row, action);
  return row;
};

/** The rows for `text` with how well it names each: all of them for an empty field, else the ones it names, best first. */
export const actionRows = (text: string, actions: readonly PaletteAction[]): { row: CommandCandidate; rank: number }[] => {
  if (!text.trim()) return actions.map((action) => ({ row: actionRow(action), rank: -1 }));
  return actions
    .map((action) => ({ action, rank: actionRank(action, text) }))
    .filter(({ rank }) => rank !== -1)
    .sort((a, b) => a.rank - b.rank)
    .slice(0, MATCHES_SHOWN)
    .map(({ action, rank }) => ({ row: actionRow(action), rank }));
};
