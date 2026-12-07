import { ArrowLeft, X } from "lucide-react";
import type { CSSProperties, DragEventHandler, KeyboardEvent, ReactNode } from "react";

import { DATASETS_COPY, fillMessage } from "./datasetsCopy";
import { useDatasetsDrawerStore, type DrawerFace } from "./datasetsDrawerStore";
import { usePaneId } from "./paneId";
import type { PanePlacement } from "./panePlacement";

import { SCENE_OBSTRUCTION_ATTR } from "@/features/shell/obstructions/sceneObstructions";
import { cn } from "@/shared/lib/utils";
import { EscapeFrame, ScrollRegion } from "@/shared/ui/EscapeFrame";

const ICON_BUTTON =
  "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[7px] text-muted-foreground transition-colors hover:bg-primary/[0.06] hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:h-10 max-sm:w-10";

export const PANE_SUBHEAD = "font-mono text-2xs uppercase tracking-[0.08em] text-muted-foreground";

export interface PaneFrameProps {
  placement: PanePlacement;
  /** Where the pane goes beside the drawer: below the top chrome row, above the bottom one. */
  frame: CSSProperties | undefined;
  /** The pane, as a landmark: "Graphify, in the Connector library". */
  label: string;
  /** What is shown, by name: the pane's close button says "Close Graphify". */
  name: string;
  /** The face the pane belongs to, by its name: where Back goes when the pane is in the drawer's place. */
  faceName: string;
  /** The face the pane belongs to: its close acts on that face's pane, whichever face the drawer's store shows. */
  face: DrawerFace;
  eyebrow: string;
  /** Beside the name: an entry's badge. */
  badge?: ReactNode;
  /** Under the name: what it takes, a Dataset's counts. */
  about?: ReactNode;
  /** The pane's tabs, under its heading (a Dataset's Shape, and later its Data). */
  tabs?: ReactNode;
  /** First in the scroll: what an entry takes, in a sentence. */
  lead?: ReactNode;
  children: ReactNode;
  /**
   * How to use an entry. Pinned under the scroll while the pane is tall enough to show a Blueprint
   * above it; in a short pane it follows `lead` in the scroll instead, so it can be scrolled away.
   */
  foot?: ReactNode;
  /** Whether the pane has the height to pin `foot` (`paneIsTall`). */
  tall: boolean;
  /** Closes the whole drawer: the pane's close button when it has taken the drawer's place. */
  onCloseDrawer: () => void;
  /**
   * Files dropped on the pane: a Dataset's pane stacks them onto its Dataset, as its row does
   * (`useDatasetRowDrop`). The pane claims the drop, so the Scene's own drop target leaves it alone.
   */
  drop?: { handlers: PaneDropHandlers; hot: boolean };
}

export type PaneDropHandlers = Record<"onDragEnter" | "onDragOver" | "onDragLeave" | "onDrop", DragEventHandler<HTMLElement>>;

/** Files dragged over a pane that takes them: the signal colour, as a row that can stack them. */
const DROP_HOT = "shadow-[inset_0_0_0_1.5px_hsl(var(--ring))]";

/**
 * The Datasets drawer's pane (#195): what the picked row is about, beside the drawer with room for a
 * large Blueprint, or in the drawer's place on a phone (a push, with Back). One frame for both of
 * the drawer's faces: a Dataset's shape, and a Connector library entry. Its close button and
 * Escape close the pane only, and focus goes back to the row that opened it (`DatasetsDrawer`).
 * Non-modal, like the drawer: the Scene stays usable beside it.
 */
export const PaneFrame = ({
  placement,
  frame,
  label,
  name,
  faceName,
  face,
  eyebrow,
  badge,
  about,
  tabs,
  lead,
  children,
  foot,
  tall,
  onCloseDrawer,
  drop,
}: PaneFrameProps) => {
  const paneId = usePaneId();
  const closeFacePane = useDatasetsDrawerStore((state) => state.closePane);
  const closePane = () => closeFacePane(face);
  const push = placement.mode === "push";

  // Escape closes the pane and goes no further: the drawer stays, and the Scene's own Escape keeps
  // its meaning. A control inside that claims Escape (`preventDefault`) is asked first.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    closePane();
  };

  const body = (
    <>
      <header className="shrink-0 border-b border-border px-4 pb-3 pt-3">
        {push ? (
          <button
            type="button"
            aria-label={fillMessage(DATASETS_COPY.back, { face: faceName })}
            onClick={closePane}
            className="-ml-1.5 mb-1 inline-flex h-8 items-center gap-1 rounded-md px-1.5 text-caption font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:h-10"
          >
            <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" /> {faceName}
          </button>
        ) : null}
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <p className={PANE_SUBHEAD}>{eyebrow}</p>
            <h3 className="mt-0.5 flex flex-wrap items-center gap-x-2 break-words font-serif text-2xl leading-tight text-foreground">
              <span className="min-w-0 break-words">{name}</span> {badge}
            </h3>
            {about ? <div className="mt-1 text-sm leading-snug text-muted-foreground">{about}</div> : null}
          </div>
          <button
            type="button"
            aria-label={push ? DATASETS_COPY.close : fillMessage(DATASETS_COPY.closePane, { name })}
            onClick={push ? onCloseDrawer : closePane}
            className={ICON_BUTTON}
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>
        {tabs}
      </header>
      {/* What scrolls takes the keyboard too: a pane with nothing to press in it (a Connector that
          fetches) could not be scrolled from the keyboard otherwise. */}
      <ScrollRegion
        data-pane-body=""
        role="group"
        aria-label={fillMessage(DATASETS_COPY.paneBody, { name })}
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 py-3.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        {lead}
        {foot && !tall ? (
          <div data-pane-use="inline" className="flex flex-col gap-2">
            {foot}
          </div>
        ) : null}
        {children}
      </ScrollRegion>
      {foot && tall ? (
        <footer
          data-pane-use="pinned"
          className="flex shrink-0 flex-col gap-2 border-t border-border px-4 pb-[max(0.75rem,var(--safe-area-inset-bottom))] pt-3"
        >
          {foot}
        </footer>
      ) : null}
    </>
  );

  if (push) {
    return (
      <EscapeFrame
        id={paneId}
        data-pane="push"
        data-drop-hot={drop?.hot ? "true" : undefined}
        aria-label={label}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        {...drop?.handlers}
        className={cn("flex min-h-0 flex-1 flex-col focus:outline-none", drop?.hot && DROP_HOT)}
      >
        {body}
      </EscapeFrame>
    );
  }

  const measured = placement.left !== null && placement.width !== null;
  return (
    <EscapeFrame
      id={paneId}
      data-pane="side"
      // Beside the drawer, over the Scene: a frame stays clear of it too (#206).
      {...{ [SCENE_OBSTRUCTION_ATTR]: "" }}
      data-drop-hot={drop?.hot ? "true" : undefined}
      // A non-modal dialog of its own, as the drawer is: the Scene leaves Escape to a dialog
      // (`sceneShortcuts.ts`), and in the drawer's place it is a region of the drawer's dialog.
      role="dialog"
      aria-modal="false"
      aria-label={label}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      {...drop?.handlers}
      style={measured ? { ...frame, left: placement.left!, width: placement.width! } : frame}
      className={cn(
        "pointer-events-auto absolute z-30 flex flex-col rounded-xl border border-primary/10 bg-card/95 text-foreground shadow-lg backdrop-blur-md focus:outline-none",
        drop?.hot && "border-ring bg-card",
        // Until the chrome is measured: right of the drawer, no wider than what is left.
        !measured && "left-[calc(1rem+392px+10px)] w-[min(480px,calc(100%-392px-2.75rem))]",
        !frame && "top-32 max-h-[calc(100%-10rem)]",
      )}
    >
      {body}
    </EscapeFrame>
  );
};
