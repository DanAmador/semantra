import { useGraphStore } from "@/entities/brain/store";
import { isUserQuery } from "@/entities/query/model/queryOrigin";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useCommandPaletteStore } from "@/features/command-palette/commandPaletteStore";
import { useLensStore } from "@/features/datasets/lens/lensStore";
import { ARROW_KEY_DIRECTIONS } from "@/features/interaction/lib/arrowWalk";
import { expandNodesBatched } from "@/features/interaction/lib/expandNodes";
import { fitAllNow, frameSelectionOrFitAll } from "@/features/interaction/lib/frameSelectionOrFitAll";
import { collapseAll, expandOneLayer } from "@/features/interaction/lib/groupFold";
import { hideSelectedNodes } from "@/features/interaction/lib/hideSelection";
import { isPathEndFieldUp } from "@/features/interaction/lib/pathEndWait";
import { runPathFromSelection } from "@/features/interaction/lib/pathFromSelection";
import { togglePathLabels } from "@/features/interaction/lib/pathLabels";
import { goToAdjacentBlock } from "@/features/interaction/lib/timelineNavigation";
import { changeWalkDepth, toggleWalkHideRest, walkSelectionInDirection } from "@/features/interaction/lib/walkSelection";
import { useCheatsheetStore } from "@/features/interaction/state/cheatsheetStore";
import { useDirectedWalkStore } from "@/features/interaction/state/directedWalkStore";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { useInteractivePathStore } from "@/features/interaction/state/interactivePathStore";
import { redo, undo } from "@/features/interaction/state/queryHistoryStore";
import { getActiveSelectedIds } from "@/features/interaction/state/selectedIds";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";
import { useSelectionToolStore } from "@/features/interaction/state/selectionToolStore";
import { removeLine } from "@/features/scene/query-explorer/registry/queryLineCommands";
import { groupingVocabularyFor } from "@/features/scene/derivation/groupings/activeGroupings";
import { selectShownPaths } from "@/features/scene/derivation/pathFocus";
import { backToGraph, isPanelSheetUp, lowerPanels } from "@/features/scene/dock/panelCommands";
import { openInspector } from "@/features/shell/inspector/openInspector";
import { toggleGrouping } from "@/features/shell/toolbar/groupToggle";
import { isEditableTarget, isInsideKeyOwner, isModalDialogOpen } from "@/shared/lib/dom";

/**
 * `engine-intent` rows touch the scene or camera — through the interaction
 * hub's intent pipeline (same path as pointer gestures) or a direct
 * scene-mutation/query helper that obeys the same single-lever rule
 * (AGENTS.md: hide/expand/frame are query or camera-director calls, never a
 * direct derived-attribute write). `dom-action` rows are pure DOM/UI side
 * effects that never touch the graph or camera (opening the palette or the
 * cheatsheet).
 */
export type SceneShortcutScope = "engine-intent" | "dom-action";

/** Cheatsheet section a row is filed under; array order within a group is display order. */
export type SceneShortcutGroup =
  | "Navigate"
  | "Select and explore"
  | "Queries"
  | "Timeline"
  | "View";

export interface SceneShortcut {
  /** Stable identifier, also useful as a React key in a future hints UI. */
  id: string;
  /** Human-readable description for a future hints/cheatsheet surface. */
  label: string;
  /** Human-readable key combo for display (e.g. "Esc", "⌘K / Ctrl+K"). */
  keys: string;
  scope: SceneShortcutScope;
  /** Cheatsheet section this row is grouped under. */
  group: SceneShortcutGroup;
  /** Whether this row should fire for the given keydown event. */
  matches: (event: KeyboardEvent) => boolean;
  /** Side effect to run once a match is found. */
  run: (event: KeyboardEvent) => void;
  /**
   * A global chord that fires from a text field too (`dispatchSceneShortcuts` skips the editable guard):
   * Cmd-K, which toggles the palette from its own input and from a Panel's filter (ticket 071).
   */
  inEditable?: true;
}

const isMetaOrCtrlK = (event: KeyboardEvent): boolean =>
  event.key.toLowerCase() === "k" &&
  !event.altKey &&
  !event.shiftKey &&
    ((event.metaKey && !event.ctrlKey) || (event.ctrlKey && !event.metaKey));

/** Cmd/Ctrl+Z, with or without Shift (the caller decides which it wants). */
const isMetaOrCtrlZ = (event: KeyboardEvent): boolean =>
  event.key.toLowerCase() === "z" &&
  !event.altKey &&
  ((event.metaKey && !event.ctrlKey) || (event.ctrlKey && !event.metaKey));

const isFocusedSceneCanvas = () =>
  (document.activeElement as HTMLElement | null)?.dataset.sceneCanvas === "true";

/*
 * `isModalDialogOpen` (shared/lib/dom.ts): any Radix modal, our own cheatsheet and an AlertDialog
 * included (#196), is open; every scene-mutating row yields so a keystroke read from behind the
 * dialog never leaks through to the canvas underneath it.
 *
 * `isInsideKeyOwner`: the key was pressed inside a dialog, modal or not (the phone's Panel sheet
 * and the Blueprint's dock are non-modal ones with no `data-state`), or inside a docked Panel
 * (`[data-semantra-panel]`, R15). Its Escape is that dialog's or Panel's, and its single keys
 * (letters, digits, `[`, `]`, Home) belong to the controls in it (a select's type-ahead, a
 * table's Home): the Scene leaves them all to it (#202).
 */

/**
 * Escape on the Scene with no selection, no path being drawn and no selection tool armed, while the
 * phone's Panel sheet is up. On a desktop Escape closes no docked Panel (R12).
 */
const lowersPanelSheetInstead = (): boolean => {
  if (!isPanelSheetUp()) return false;
  const selection = useSelectionStore.getState();
  if (selection.nodes.size > 0 || selection.edges.size > 0) return false;
  if (useInteractivePathStore.getState().isActive) return false;
  return useSelectionToolStore.getState().tool === "none";
};

/**
 * Escape's middle step: the newest path on screen, chosen from the paths the fade draws
 * (`selectShownPaths`), so a fetched path or one that does not highlight is never taken back by it.
 * Removed through `removeLine`, the Scene Queries delete, so it is one undo step and Cmd+Z brings it
 * back. A path being drawn or an armed selection tool is newer than any path and keeps its Escape
 * (the hub cancels it first).
 */
const removeNewestPath = (): boolean => {
  if (useInteractivePathStore.getState().isActive || useSelectionToolStore.getState().tool !== "none") return false;
  const path = selectShownPaths(useNamedQueryStore.getState().queries).filter(isUserQuery).at(-1);
  if (!path) return false;
  removeLine(path);
  return true;
};

/** No modifier keys held, so a plain letter/bracket row never fires alongside a browser/OS chord. */
const hasNoModifiers = (event: KeyboardEvent): boolean =>
  !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;

/** A bare key pressed on the Scene: no modifier, no open modal, and not inside a dialog of any kind. */
const isBareSceneKey = (event: KeyboardEvent): boolean =>
  hasNoModifiers(event) && !isModalDialogOpen() && !isInsideKeyOwner(event.target);

/**
 * The directed walk's arrows (ticket semantra/obsidian-demo/152): no modifier, no dialog open, the
 * Scene's canvas focused (so never a field or a Panel; `EventHandlers` focuses it on every press)
 * and exactly one node selected, so the arrows are claimed only in the one context the walk owns.
 */
const isPlainWalkKey = (event: KeyboardEvent): boolean =>
  hasNoModifiers(event) && !isModalDialogOpen() && isFocusedSceneCanvas() && getActiveSelectedIds().size === 1;

/**
 * A key for the walk standing now (ticket semantra/obsidian-demo/153): the walk arrows' guard, but
 * Shift is allowed (plus is Shift+= on most layouts), a node is selected and a walk stands.
 */
const isWalkStandingKey = (event: KeyboardEvent): boolean =>
  !event.altKey &&
  !event.ctrlKey &&
  !event.metaKey &&
  !isModalDialogOpen() &&
  isFocusedSceneCanvas() &&
  getActiveSelectedIds().size > 0 &&
  useDirectedWalkStore.getState().walk !== null;

/** Shared guard for every new (task 09/#59) scene-mutating row: a bare key on the Scene. */
const isPlainSceneKey = (event: KeyboardEvent, key: string): boolean =>
  event.key.toLowerCase() === key && isBareSceneKey(event);

/** The single inventory of scene-level keyboard shortcuts; also feeds `useShortcutHints()` for a future on-screen hints UI. */
export const SCENE_SHORTCUTS: SceneShortcut[] = [
  {
    id: "clear-selection",
    label: "Step back: the newest path, then the selection",
    keys: "Escape",
    scope: "engine-intent",
    group: "Select and explore",
    matches: (event) => event.key === "Escape" && !isModalDialogOpen() && !isInsideKeyOwner(event.target),
    run: (event) => {
      event.preventDefault();
      event.stopPropagation();
      // Escape steps back through what was added, newest first: a path (and its focus), then the
      // selection, then, on a phone, the sheet. An open menu or dialog keeps its own Escape (the guards above).
      // A Panel that covers the graph goes first: what lies under it cannot be seen.
      if (backToGraph()) return;
      if (removeNewestPath()) return;
      // Nothing left to clear or cancel on the Scene: on a phone the step back is the sheet over it,
      // lowered with its tabs kept. Its own Escape only reaches it with focus inside.
      if (lowersPanelSheetInstead()) {
        lowerPanels();
        return;
      }
      useInteractionHubStore.getState().dispatch(event, {
        type: "clear",
        target: {
          type: "canvas",
          id: null,
        },
        source: "keyboard",
      });
    },
  },
  {
    id: "reorder-graph",
    label: "Reorder visible graph for legibility",
    keys: "Space",
    scope: "engine-intent",
    group: "View",
    matches: (event) => event.key === " " && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && isFocusedSceneCanvas(),
    run: (event) => {
      event.preventDefault();
      event.stopPropagation();
      useInteractionHubStore.getState().dispatch(event, {
        type: "reorder",
        target: { type: "canvas", id: null },
        source: "keyboard",
      });
    },
  },
  {
    id: "toggle-command-palette",
    label: "Open or close the command palette",
    keys: "⌘K / Ctrl+K",
    scope: "dom-action",
    group: "Queries",
    // Global (ticket 071): it closes the pop-up from its own textarea and opens it from a Panel's
    // text input. It never stacks the pop-up over another modal (Share, the cheatsheet, an
    // AlertDialog): it acts while no modal is open, or while the open one is the palette itself.
    inEditable: true,
    matches: (event) =>
      isMetaOrCtrlK(event) && (useCommandPaletteStore.getState().isOpen || !isModalDialogOpen()),
    run: (event) => {
      event.preventDefault();
      useCommandPaletteStore.getState().toggle();
    },
  },
  {
    // Ticket 071: `/` opens the centred pop-up, as Cmd-K does (it was the bottom bar's). Shift is
    // allowed, for keyboards that type `/` with it. Not behind an open dialog of either kind (#196),
    // and left to a dialog or a Panel it was pressed in, as `?` is (#202).
    id: "open-command-palette",
    label: "Open the command palette",
    keys: "/",
    scope: "dom-action",
    group: "Queries",
    matches: (event) =>
      event.key === "/" &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !isModalDialogOpen() &&
      !isInsideKeyOwner(event.target),
    run: (event) => {
      event.preventDefault();
      const palette = useCommandPaletteStore.getState();
      if (!palette.isOpen) palette.open();
    },
  },
  {
    id: "camera-focus-selection-or-fit",
    label: "Frame the selection, or fit the whole graph if nothing is selected",
    keys: "F",
    scope: "engine-intent",
    group: "Navigate",
    matches: (event) => isPlainSceneKey(event, "f"),
    run: (event) => {
      event.preventDefault();
      event.stopPropagation();
      frameSelectionOrFitAll(event);
    },
  },
  {
    id: "fit-all",
    label: "Fit the whole graph in view",
    keys: "0 / Home",
    scope: "engine-intent",
    group: "Navigate",
    matches: (event) => (event.key === "0" || event.key === "Home") && isBareSceneKey(event),
    run: (event) => {
      event.preventDefault();
      event.stopPropagation();
      fitAllNow();
    },
  },
  {
    id: "expand-selected",
    label: "Load the selected nodes from source, or Expand the selected files",
    keys: "E",
    scope: "engine-intent",
    group: "Select and explore",
    matches: (event) => isPlainSceneKey(event, "e"),
    run: (event) => {
      event.preventDefault();
      event.stopPropagation();
      expandNodesBatched(useGraphStore.getState().brain, getActiveSelectedIds());
    },
  },
  {
    id: "hide-selected",
    label: "Hide the selected nodes",
    keys: "H",
    scope: "engine-intent",
    group: "Select and explore",
    matches: (event) => isPlainSceneKey(event, "h"),
    run: (event) => {
      event.preventDefault();
      event.stopPropagation();
      hideSelectedNodes(getActiveSelectedIds());
    },
  },
  {
    id: "previous-block",
    label: "Go to the previous timeline block",
    keys: "[",
    scope: "engine-intent",
    group: "Timeline",
    matches: (event) => event.key === "[" && isBareSceneKey(event),
    run: (event) => {
      event.preventDefault();
      event.stopPropagation();
      goToAdjacentBlock("previous");
    },
  },
  {
    id: "next-block",
    label: "Go to the next timeline block",
    keys: "]",
    scope: "engine-intent",
    group: "Timeline",
    matches: (event) => event.key === "]" && isBareSceneKey(event),
    run: (event) => {
      event.preventDefault();
      event.stopPropagation();
      goToAdjacentBlock("next");
    },
  },
  {
    id: "toggle-path-labels",
    label: "Show the labels on your paths, or hide every query's labels",
    keys: "T",
    scope: "engine-intent",
    group: "Queries",
    matches: (event) => isPlainSceneKey(event, "t"),
    run: (event) => {
      event.preventDefault();
      event.stopPropagation();
      togglePathLabels();
    },
  },
  {
    id: "toggle-grouping",
    label: "Group on or off",
    keys: "G",
    scope: "engine-intent",
    group: "View",
    matches: (event) => isPlainSceneKey(event, "g"),
    run: (event) => {
      event.preventDefault();
      event.stopPropagation();
      toggleGrouping(groupingVocabularyFor(useGraphStore.getState().brain));
    },
  },
  {
    // Ticket semantra/supernodes/046 (ruling R on 042's keys): C and X were free in this table. Both
    // are one `setFold` on the live Grouping, so each is one undo step. X is "eXpand a layer"; E
    // stays Load from source.
    id: "collapse-groups",
    label: "Collapse every Group into its hub, one layer up",
    keys: "C",
    scope: "engine-intent",
    group: "View",
    matches: (event) => isPlainSceneKey(event, "c"),
    run: (event) => {
      event.preventDefault();
      event.stopPropagation();
      collapseAll();
    },
  },
  {
    id: "expand-groups",
    label: "Expand one layer, toward every node",
    keys: "X",
    scope: "engine-intent",
    group: "View",
    matches: (event) => isPlainSceneKey(event, "x"),
    run: (event) => {
      event.preventDefault();
      event.stopPropagation();
      expandOneLayer();
    },
  },
  {
    id: "toggle-blueprint",
    label: "Show or hide the Blueprint",
    keys: "B",
    // Draws the Blueprint over the Scene, or takes it away (#159); no Query, node or camera
    // changes.
    scope: "dom-action",
    group: "View",
    matches: (event) => isPlainSceneKey(event, "b"),
    run: (event) => {
      event.preventDefault();
      useLensStore.getState().toggle();
    },
  },
  {
    id: "open-cheatsheet",
    label: "Show the keyboard shortcuts cheatsheet",
    keys: "?",
    scope: "dom-action",
    group: "View",
    // No blanket `!isModalDialogOpen()` (unlike every engine-intent row): the
    // cheatsheet's OWN dialog matches that same selector while open, and a
    // second `?` press must still be able to close it. Instead: allow when
    // the cheatsheet is already open (closing it), or when nothing at all is
    // open (opening it fresh) — but not when some OTHER Radix dialog (e.g.
    // ShareDialog) is open, so `?` can never stack on top of one (fix round
    // 1, M4). Nor from inside a non-modal dialog or a docked Panel (the
    // Datasets Panel and its pane, #202): its keys are its controls'.
    matches: (event) =>
      event.key === "?" &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      (useCheatsheetStore.getState().isOpen || (!isModalDialogOpen() && !isInsideKeyOwner(event.target))),
    run: (event) => {
      event.preventDefault();
      useCheatsheetStore.getState().toggle();
    },
  },
  {
    id: "walk-step",
    label: "Step along the picked link",
    keys: "↑",
    scope: "engine-intent",
    group: "Select and explore",
    matches: (event) => event.key === "ArrowUp" && isPlainWalkKey(event),
    run: (event) => {
      event.preventDefault();
      event.stopPropagation();
      walkSelectionInDirection(event.key);
    },
  },
  {
    id: "walk-choose",
    label: "Pick the link to the left or right",
    keys: "← / →",
    scope: "engine-intent",
    group: "Select and explore",
    matches: (event) => (event.key === "ArrowLeft" || event.key === "ArrowRight") && isPlainWalkKey(event),
    run: (event) => {
      event.preventDefault();
      event.stopPropagation();
      walkSelectionInDirection(event.key);
    },
  },
  {
    id: "walk-turn",
    label: "Turn around: links out or links in",
    keys: "↓",
    scope: "engine-intent",
    group: "Select and explore",
    matches: (event) => event.key === "ArrowDown" && isPlainWalkKey(event),
    run: (event) => {
      event.preventDefault();
      event.stopPropagation();
      walkSelectionInDirection(event.key);
    },
  },
  {
    id: "walk-collect",
    label: "Add the picked node to the selection",
    keys: "Shift+↑",
    scope: "engine-intent",
    group: "Select and explore",
    // The walk's collecting twin, for a path: from the node picked last, Shift+Up adds the pick as a
    // part of its own; Shift with Left, Right and Down picks and turns there, as without it.
    matches: (event) =>
      Boolean(ARROW_KEY_DIRECTIONS[event.key]) &&
      event.shiftKey &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !isModalDialogOpen() &&
      isFocusedSceneCanvas() &&
      getActiveSelectedIds().size > 0,
    run: (event) => {
      event.preventDefault();
      event.stopPropagation();
      walkSelectionInDirection(event.key, { extend: true });
    },
  },
  {
    id: "walk-reach",
    label: "Walking: show one step more or less ahead",
    keys: "+ / -",
    scope: "engine-intent",
    group: "Select and explore",
    matches: (event) => ["+", "=", "-", "_"].includes(event.key) && isWalkStandingKey(event),
    run: (event) => {
      event.preventDefault();
      event.stopPropagation();
      changeWalkDepth(event.key === "+" || event.key === "=" ? 1 : -1);
    },
  },
  {
    id: "walk-hide-rest",
    label: "Walking: hide the other links, or fade them",
    keys: "V",
    scope: "engine-intent",
    group: "Select and explore",
    // H hides the selected nodes, so the walk's hide takes V.
    matches: (event) => event.key.toLowerCase() === "v" && !event.shiftKey && isWalkStandingKey(event),
    run: (event) => {
      event.preventDefault();
      event.stopPropagation();
      toggleWalkHideRest();
    },
  },
  {
    id: "undo-query-change",
    label: "Undo the last query change",
    keys: "⌘Z / Ctrl+Z",
    scope: "engine-intent",
    group: "Queries",
    matches: (event) => isMetaOrCtrlZ(event) && !event.shiftKey && !isModalDialogOpen(),
    run: (event) => {
      event.preventDefault();
      event.stopPropagation();
      void undo();
    },
  },
  {
    id: "redo-query-change",
    label: "Redo the last undone query change",
    keys: "⇧⌘Z / Ctrl+Shift+Z",
    scope: "engine-intent",
    group: "Queries",
    matches: (event) => isMetaOrCtrlZ(event) && event.shiftKey && !isModalDialogOpen(),
    run: (event) => {
      event.preventDefault();
      event.stopPropagation();
      void redo();
    },
  },
  {
    id: "open-inspector",
    label: "Inspect the selected node",
    keys: "I",
    scope: "dom-action",
    group: "Select and explore",
    // Selection alone never opens the inspector (#86); this key, the chip's
    // Inspect button and right-click → Explore do.
    matches: (event) => isPlainSceneKey(event, "i") && getActiveSelectedIds().size > 0,
    run: (event) => {
      event.preventDefault();
      event.stopPropagation();
      openInspector();
    },
  },
  {
    id: "path-from-selection",
    label: "Find a path from the selected node, or through the selection's parts",
    keys: "P",
    scope: "engine-intent",
    group: "Select and explore",
    // One node: the inspector's "Path from here" (#86), the same gesture as
    // right-click → Find path from here, which then waits for the end node.
    // Several parts (Shift-clicked nodes, Groups, boxes): a path Query through
    // them, in the order they were picked.
    matches: (event) => isPlainSceneKey(event, "p") && getActiveSelectedIds().size > 0,
    run: (event) => {
      event.preventDefault();
      event.stopPropagation();
      runPathFromSelection(useGraphStore.getState().brain);
    },
  },
];

/** True when `target` is an editable surface that shortcuts must not hijack. */
export const isShortcutInputTarget = isEditableTarget;

/**
 * Runs every table row of the given `scope` that matches `event`; guarded so typing inside
 * inputs/textareas never triggers a shortcut, except a row marked `inEditable` (Cmd-K). While a
 * path's end field is up (Obsidian), every row but Escape rests, wherever the focus is.
 */
export const dispatchSceneShortcuts = (
  event: KeyboardEvent,
  scope: SceneShortcutScope
): void => {
  const typing = isShortcutInputTarget(event.target);

  for (const shortcut of SCENE_SHORTCUTS) {
    if (shortcut.scope !== scope) continue;
    if (typing && !shortcut.inEditable) continue;
    if (shortcut.id !== "clear-selection" && isPathEndFieldUp()) continue;
    if (shortcut.matches(event)) {
      shortcut.run(event);
    }
  }
};

/** Selector for a future hints/cheatsheet UI, rendered on fine-pointer devices only. */
export const useShortcutHints = (): SceneShortcut[] => SCENE_SHORTCUTS;

/**
 * The key a shortcut row is pressed with, as the cheatsheet prints it ("E"), for a menu row or
 * button doing the same thing to show; read from the one table so the two never drift.
 */
export const shortcutKeysOf = (id: string): string | undefined => {
  const keys = SCENE_SHORTCUTS.find((shortcut) => shortcut.id === id)?.keys;
  return Array.isArray(keys) ? keys.join(" / ") : keys;
};
