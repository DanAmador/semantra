import { HelpCircle, ListOrdered, Workflow, Maximize, Redo2, Search, Share2, Undo2 } from "lucide-react";
import { Fragment, useState, type ReactNode } from "react";

import { GroupControl } from "./GroupControl";
import { OrderControl } from "./OrderControl";
import { useToolbarFit } from "./toolbarFit";
import { toolbarItems, type ToolbarItemId } from "./toolbarItems";
import { handleToolbarArrowKeys } from "./toolbarKeyboard";
import { COMPACT_ACTION_CLASS, CompactAction, ToolbarOverflow } from "./ToolbarOverflow";
import { PHONE_TAP_44, TOOLBAR_BAR_CLASS, TOOLBAR_ICON_BUTTON_CLASS, TOOLBAR_PRESSED_CLASS } from "./toolbarStyles";
import { ViewMenu } from "./ViewMenu";

import { AccountSlot } from "@/features/account/AccountSlot";
import { useCommandPaletteStore } from "@/features/command-palette/commandPaletteStore";
import { LENS_COPY } from "@/features/datasets/lens/lensCopy";
import { useLensStore } from "@/features/datasets/lens/lensStore";
import { shortcutKeysOf } from "@/features/interaction/adapters/sceneShortcuts";
import { frameSelectionOrFitAll } from "@/features/interaction/lib/frameSelectionOrFitAll";
import { useCheatsheetStore } from "@/features/interaction/state/cheatsheetStore";
import { redo, selectCanUndo, undo, useQueryHistoryStore } from "@/features/interaction/state/queryHistoryStore";
import { FloatingHudSurface } from "@/features/scene/panels/shared/FloatingHudSurface";
import { ORDER_BY_COPY } from "@/features/scene/sequence/OrderByPicker";
import { ShareDialog } from "@/features/scene/sharing/ShareDialog";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { useSceneFit } from "@/features/shell/zones/sceneFit";
import { tourAnchorProps } from "@/features/tour/tourAnchors";
import { isLocalOnly } from "@/shared/auth/localOnly";
import { isStaticMode } from "@/shared/config/staticMode";
import { useIsPhone } from "@/shared/hooks/useIsPhone";
import { cn } from "@/shared/lib/utils";
import { Button } from "@/shared/ui";

/** What the Fit row (and the F key) does, in its own words. */
const FIT_LABEL = "Frame selection or fit graph";
const FIT_TITLE = "Frame the selection, or fit the whole graph when nothing is selected (F)";

/** The F key's own action (`frameSelectionOrFitAll`), run from a click. */
const fitOrFrameSelection = (event: React.MouseEvent) => frameSelectionOrFitAll(event.nativeEvent);

const SHARE_TITLE = "Share a link to this scene (makes a new copy that never changes)";

/**
 * The command palette's button (ticket 073, the query bar's replacement): it opens the centred pop-up
 * that Cmd-K and `/` open, and never closes it (Cmd-K toggles; the pop-up closes itself).
 */
const PALETTE_LABEL = "Command palette";
const PALETTE_KEYS = [shortcutKeysOf("toggle-command-palette"), shortcutKeysOf("open-command-palette")]
  .filter(Boolean)
  .join(" or ");
const PALETTE_TITLE = `Find, path, group by or ask (${PALETTE_KEYS})`;
const openPalette = () => {
  const palette = useCommandPaletteStore.getState();
  if (!palette.isOpen) palette.open();
};

/** Order by, folded: the palette opens with `order by ` typed, so the next word is the field. */
const ORDER_ROW_TITLE = "Make a Timeline with a step for each value of a field";
const openOrderBy = () => {
  openPalette();
  useCommandPaletteStore.getState().setQuery("order by ");
};

/** Undo (ticket 071): the Cmd-Z shortcut's own step back over the query history; a phone's button on the bar. */
const UNDO_TITLE = `Undo the last query change (${shortcutKeysOf("undo-query-change") ?? "⌘Z"})`;
const runUndo = () => void undo();

const REDO_TITLE = `Redo the last undone query change (${shortcutKeysOf("redo-query-change") ?? "⇧⌘Z"})`;
const runRedo = () => void redo();
const selectCanRedo = (state: { future: unknown[]; busy: boolean }) => state.future.length > 0 && !state.busy;

/**
 * The Scene's top-right toolbar (#83; scene-chrome R3 to R6; ticket quiet-scene/132): the controls used
 * every minute. Left to right: the command palette's button (Cmd-K and `/` open the same pop-up), Undo
 * (a phone's only: a desktop has Cmd-Z), Group (G, #151), Order by, the Blueprint, the View menu, Share and the
 * overflow ⋯ "More actions". The Workspace menu is the strip's (`WorkspaceMenu`: Datasets, Save, the
 * Workspace overview); Capture, Labels and 2D/3D are View's rows (`ViewMenu`). The overflow
 * holds Fit, Undo and Redo (on a desktop), the keyboard shortcuts, the account slot (#218: Sign in, or
 * your initials; not in the static demo) and whatever the Scene's measured width (`useSceneFit`, not
 * the window's) folded off the bar (`toolbarItems`); Group and View never fold. The theme is on the
 * Settings page, reached from the View menu (#178). Arrow keys step across the bar.
 */
export const SceneToolbar = () => {
  const [shareOpen, setShareOpen] = useState(false);
  const originSlug = useSceneSessionStore((s) => s.originSlug);
  const canUndo = useQueryHistoryStore(selectCanUndo);
  const canRedo = useQueryHistoryStore(selectCanRedo);
  const fit = useToolbarFit();
  const sceneFit = useSceneFit();
  const phone = useIsPhone();
  const blueprintOpen = useLensStore((st) => st.open);
  const toggleBlueprint = useLensStore((st) => st.toggle);
  const openCheatsheet = () => useCheatsheetStore.getState().open();

  const { overflow, layout } = toolbarItems(sceneFit, { account: !isStaticMode, share: !isLocalOnly, phone });

  /** One item as its button on the bar. */
  const renderBarItem = (id: ToolbarItemId): ReactNode => {
    switch (id) {
      case "palette":
        return (
          <Button
            variant="ghost"
            size="sm"
            onClick={openPalette}
            aria-label={PALETTE_LABEL}
            aria-haspopup="dialog"
            aria-keyshortcuts="Meta+K Control+K /"
            title={PALETTE_TITLE}
            {...tourAnchorProps("command-palette")}
            className={TOOLBAR_ICON_BUTTON_CLASS}
          >
            <Search className="h-3.5 w-3.5" />
          </Button>
        );
      case "share":
        // `toolbarItems` leaves Share out of the local-only public plugin; this keeps its words out of the file.
        if (isLocalOnly) return null;
        return (
          <Button
            size="sm"
            onClick={() => setShareOpen(true)}
            aria-label="Share"
            title={SHARE_TITLE}
            {...tourAnchorProps("share")}
            // The word shows with `shareWord` (48.5 rem); below it Share is its icon, as wide as the others.
            className={cn("h-8 rounded-lg text-xs", PHONE_TAP_44, sceneFit.shareWord ? "gap-1.5 px-2.5" : "w-8 px-0")}
          >
            <Share2 className="h-3.5 w-3.5" />
            <span className={fit.shareWordClass}>Share</span>
          </Button>
        );
      case "undo":
        return (
          <Button
            variant="ghost"
            size="sm"
            onClick={runUndo}
            disabled={!canUndo}
            aria-label="Undo"
            aria-keyshortcuts="Meta+Z Control+Z"
            title={UNDO_TITLE}
            className={TOOLBAR_ICON_BUTTON_CLASS}
          >
            <Undo2 className="h-3.5 w-3.5" />
          </Button>
        );
      case "order":
        return <OrderControl />;
      case "blueprint":
        return (
          <Button
            variant="ghost"
            size="sm"
            onClick={toggleBlueprint}
            aria-label={LENS_COPY.toggle}
            aria-pressed={blueprintOpen}
            aria-keyshortcuts="B"
            title={`${LENS_COPY.toggle} (B)`}
            {...tourAnchorProps("blueprint-toggle")}
            className={cn(TOOLBAR_ICON_BUTTON_CLASS, blueprintOpen ? TOOLBAR_PRESSED_CLASS : null)}
          >
            <Workflow className="h-3.5 w-3.5" />
          </Button>
        );
      default:
        return null;
    }
  };

  /** One overflow item as a row of the More actions menu. */
  const renderRow = (id: ToolbarItemId): ReactNode => {
    switch (id) {
      // Closes the menu: the pop-up opens over the Scene, where the menu would sit on it.
      case "palette":
        return <CompactAction icon={Search} label={PALETTE_LABEL} title={PALETTE_TITLE} onClick={openPalette} closesMenu />;
      case "share":
        if (isLocalOnly) return null;
        return <CompactAction icon={Share2} label="Share" title={SHARE_TITLE} onClick={() => setShareOpen(true)} />;
      case "order":
        return <CompactAction icon={ListOrdered} label={ORDER_BY_COPY.button} title={ORDER_ROW_TITLE} onClick={openOrderBy} closesMenu />;
      // Undo and Redo stay open on purpose: a second step is one more click.
      case "blueprint":
        return <CompactAction icon={Workflow} label={LENS_COPY.toggle} title={`${LENS_COPY.toggle} (B)`} pressed={blueprintOpen} onClick={toggleBlueprint} />;
      case "undo":
        return <CompactAction icon={Undo2} label="Undo" title={UNDO_TITLE} disabled={!canUndo} onClick={runUndo} />;
      case "redo":
        return <CompactAction icon={Redo2} label="Redo" title={REDO_TITLE} disabled={!canRedo} onClick={runRedo} />;
      case "fit":
        return <CompactAction icon={Maximize} label={FIT_LABEL} title={FIT_TITLE} onClick={fitOrFrameSelection} closesMenu />;
      case "shortcuts":
        return <CompactAction icon={HelpCircle} label="Keyboard shortcuts" onClick={openCheatsheet} />;
      case "account":
        // Never in the local-only public plugin (ticket 292), whose file carries no Account slot.
        return isLocalOnly ? null : <AccountSlot labelled className={COMPACT_ACTION_CLASS} />;
      default:
        return null;
    }
  };

  return (
    <>
      <FloatingHudSurface
        shape="panel"
        role="toolbar"
        aria-label="Scene tools"
        onKeyDown={handleToolbarArrowKeys}
        className={TOOLBAR_BAR_CLASS}
      >
        {layout.map((slot) => {
          switch (slot) {
            case "overflow":
              return <ToolbarOverflow key={slot} items={overflow} renderRow={renderRow} />;
            case "group":
              return <GroupControl key={slot} />;
            case "view":
              return <ViewMenu key={slot} />;
            default:
              return <Fragment key={slot}>{renderBarItem(slot)}</Fragment>;
          }
        })}
      </FloatingHudSurface>

      {/* The local-only public plugin has no Share (ticket 292), and its file no Share dialog. */}
      {!isLocalOnly && shareOpen ? (
        <ShareDialog open={shareOpen} onOpenChange={setShareOpen} forkedFrom={originSlug ?? undefined} />
      ) : null}
    </>
  );
};
