import type { RelationCharacter } from "@semantra/core";
import { Eye, EyeOff, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";

import { LENS_COPY, MEANING_WORDS } from "./lensCopy";
import { kindNameIn, MEANING_STROKE } from "./lensGeometry";
import type { LensArrow, LensKind, LensLayout, ResolvedLensFocus } from "./lensModel";
import { lensQueryPlan, queryFromLens } from "./lensQuery";
import { useLensStore, type LensFocus } from "./lensStore";

import {
  selectInactiveLinkKinds,
  selectInactiveNodeKinds,
  useOntologyQueryStore,
} from "@/entities/ontology/store/ontologyQueryStore";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { useQueryProjection } from "@/entities/query/lib/useQueryProjection";
import type { DatasetRowModel } from "@/features/datasets/drawer/datasetRows";
import { fillMessage, fillPlural } from "@/features/datasets/drawer/datasetsCopy";
import { MappingPanel, mappingFocusOf, type MappingFocus } from "@/features/datasets/mapping/MappingPanel";
import { useIsPhone } from "@/shared/hooks/useIsPhone";
import { useSceneObstructionsStore, type SceneObstructions } from "@/features/shell/obstructions/sceneObstructions";
import { cn } from "@/shared/lib/utils";

/** Space between the dock and the chrome rows above and below it, in px. */
const GAP = 8;
const MIN_HEIGHT = 240;

/** Below the top chrome row, above the bottom one, once the chrome has been measured. */
const desktopFrame = (frame: SceneObstructions | null): CSSProperties | undefined =>
  frame ? { top: frame.top + GAP, maxHeight: Math.max(MIN_HEIGHT, frame.bottom - frame.top - 2 * GAP) } : undefined;

/** What the dock is open on, in words. */
type DockView =
  | { type: "kind"; row: DatasetRowModel; kind: LensKind }
  | { type: "relation"; row: DatasetRowModel; arrow: LensArrow; from: string; to: string }
  | { type: "fold"; row: DatasetRowModel; arrow: LensArrow; kind: string };

const dockView = (layout: LensLayout, resolved: ResolvedLensFocus, rows: readonly DatasetRowModel[]): DockView | null => {
  const row = rows.find((candidate) => candidate.sourceId === resolved.focus.sourceId);
  if (!row) return null;
  if (resolved.type === "kind") return { type: "kind", row, kind: resolved.kind };
  const { arrow } = resolved;
  const from = kindNameIn(layout, arrow.from);
  if (arrow.folded !== undefined) return { type: "fold", row, arrow, kind: from };
  return { type: "relation", row, arrow, from, to: kindNameIn(layout, arrow.to) };
};

const relationName = (relation: string): string => (relation === "" ? LENS_COPY.noRelation : relation);

const headingOf = (view: DockView): string => {
  const slots = { dataset: view.row.name };
  if (view.type === "kind") return fillMessage(LENS_COPY.kindIn, slots);
  return fillMessage(view.type === "fold" ? LENS_COPY.relationsIn : LENS_COPY.relationIn, slots);
};

const titleOf = (view: DockView): string => {
  if (view.type === "kind") return view.kind.name;
  if (view.type === "fold") return fillMessage(LENS_COPY.foldChip, { relations: view.arrow.folded ?? 0, kind: view.kind });
  return fillMessage(LENS_COPY.relationTitle, { from: view.from, relation: relationName(view.arrow.relation), to: view.to });
};

const countsOf = (view: DockView): string =>
  view.type === "kind" ? fillPlural(LENS_COPY.nodeCount, view.kind.count) : fillPlural(LENS_COPY.linkCount, view.arrow.count);

/** A short sample of a meaning's line, as the map draws it, beside its word. */
const MeaningSample = ({ meaning }: { meaning: RelationCharacter }) => {
  const stroke = MEANING_STROKE[meaning];
  return (
    <span className="inline-flex items-center gap-2 font-mono text-xs text-muted-foreground">
      <svg aria-hidden="true" width="34" height="10" viewBox="0 0 34 10" className="shrink-0 text-foreground">
        <line
          x1="1"
          y1="5"
          x2={stroke.head ? 26 : 33}
          y2="5"
          stroke="currentColor"
          strokeWidth={stroke.width}
          strokeDasharray={stroke.dash}
          strokeLinecap={stroke.cap}
        />
        {stroke.head ? (
          <polygon
            points="25,1.5 32,5 25,8.5"
            fill={stroke.head === "filled" ? "currentColor" : "none"}
            stroke="currentColor"
            strokeWidth={1.2}
            strokeLinejoin="round"
          />
        ) : null}
      </svg>
      {MEANING_WORDS[meaning]}
    </span>
  );
};

/**
 * The lens dock (#159): what the lens is focused on, in the right dock's area (a bottom sheet on
 * phones, like the Datasets drawer). Its Dataset and kind or relation, the counts, then, for an
 * imported Dataset, the Mapping panel's place (`data-slot="lens-mapping"`, filled by #159 part 2
 * once the panel exists) or, for a live one, a note that it can't be corrected yet. Query it opens
 * the command palette on the matching query line and closes the dock, so its result lights up in
 * the Scene around the Blueprint. A non-modal dialog: ✕ or Escape closes it.
 */
export const LensDock = ({
  layout,
  resolved,
  rows,
  onClosed,
}: {
  layout: LensLayout;
  /** What the dock is on (`resolveLensFocus`), already found in the layout. */
  resolved: ResolvedLensFocus;
  rows: readonly DatasetRowModel[];
  /** Called after the dock closes, with what it was open on (to give focus back). */
  onClosed: (focus: LensFocus) => void;
}) => {
  const { focus } = resolved;
  const view = dockView(layout, resolved, rows);
  const phone = useIsPhone();
  const frame = useSceneObstructionsStore((state) => state.obstructions);
  const titleId = useId();
  const panelRef = useRef<HTMLElement>(null);
  const setFocus = useLensStore((state) => state.setFocus);
  const [running, setRunning] = useState(false);
  const [noLine, setNoLine] = useState(false);
  const datasetId = view?.row.datasetId ?? null;
  const fileMapping = useImportedDatasetStore((state) => (datasetId ? state.datasets.get(datasetId)?.fileMapping : undefined));

  // Opening, or moving to another kind or relation, brings focus into the dock (unless it is
  // already there: a re-read that re-points the dock leaves the reader where they were).
  const focusKey = JSON.stringify([focus.type, focus.sourceId, focus.key]);
  useEffect(() => {
    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
    setNoLine(false);
  }, [focusKey]);

  const inactiveNodeKinds = useQueryProjection(selectInactiveNodeKinds);
  const inactiveLinkKinds = useQueryProjection(selectInactiveLinkKinds);
  const setNodeKindActive = useOntologyQueryStore((s) => s.setNodeKindActive);
  const setLinkKindActive = useOntologyQueryStore((s) => s.setLinkKindActive);

  if (!view) return null;

  const close = () => {
    setFocus(null);
    onClosed(focus);
  };

  // Escape closes the dock while focus is inside it, and goes no further (the Scene's own Escape
  // keeps its meaning: its row yields to a key pressed inside a dialog).
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    close();
  };

  const isItemActive =
    view.type === "kind"
      ? !inactiveNodeKinds.has(view.kind.key)
      : view.type === "relation"
        ? !inactiveLinkKinds.has(view.arrow.relation)
        : true;

  const toggleVisibility = () => {
    if (view.type === "kind") {
      setNodeKindActive(view.kind.key, inactiveNodeKinds.has(view.kind.key));
    } else if (view.type === "relation" && view.arrow.relation) {
      setLinkKindActive(view.arrow.relation, inactiveLinkKinds.has(view.arrow.relation));
    }
  };

  const plan = lensQueryPlan(focus);
  const queryIt = async () => {
    if (running) return;
    setRunning(true);
    try {
      // On success this dock closes over the Scene, where the line's result lights up, and
      // keyboard focus goes back to the map; otherwise say why nothing was added.
      const result = await queryFromLens(focus);
      if (result === "added") onClosed(focus);
      else if (result === "no-line") setNoLine(true);
    } finally {
      setRunning(false);
    }
  };
  const imported = view.row.type === "Imported";
  // A fold lists its relations above; picking one moves the dock onto it.
  const mappingFocus: MappingFocus | null =
    !fileMapping || view.type === "fold"
      ? null
      : view.type === "kind"
        ? mappingFocusOf(fileMapping, "kind", view.kind.key)
        : mappingFocusOf(fileMapping, "relation", view.arrow.relation);

  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- a non-modal dialog closes on Escape from any control inside it
    <section
      ref={panelRef}
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      style={phone ? undefined : desktopFrame(frame)}
      className={cn(
        "pointer-events-auto absolute z-30 flex flex-col overflow-y-auto overscroll-contain border border-primary/10 bg-card/95 text-foreground shadow-lg backdrop-blur-md focus:outline-none",
        phone
          ? "inset-x-0 bottom-0 max-h-[70vh] rounded-t-[20px] px-4 pb-4"
          : "right-3 w-[min(23rem,calc(100%-1.5rem))] rounded-xl px-4 pb-4 md:right-4",
        !phone && !frame && "top-20 max-h-[calc(100%-8rem)]",
      )}
    >
      {phone ? <div aria-hidden="true" className="mx-auto mt-2 h-[5px] w-[38px] shrink-0 rounded-full bg-border" /> : null}
      <header className="flex shrink-0 items-start gap-2 pt-3">
        <div className="min-w-0 flex-1">
          <p className="truncate font-mono text-xs uppercase tracking-[0.12em] text-muted-foreground">{headingOf(view)}</p>
          <h2 id={titleId} className="mt-0.5 break-words font-serif text-3xl leading-[1.1] text-foreground">
            {titleOf(view)}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">{countsOf(view)}</p>
          {view.type === "relation" ? (
            <p className="mt-1.5">
              <MeaningSample meaning={view.arrow.meaning} />
            </p>
          ) : null}
          {view.type !== "fold" ? (
            <div className="mt-2.5 flex items-center gap-2">
              <button
                type="button"
                onClick={toggleVisibility}
                aria-label={isItemActive ? "Hide from scene" : "Show in scene"}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-caption font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  isItemActive
                    ? "border-border bg-card text-foreground hover:bg-muted"
                    : "border-amber-500/40 bg-amber-500/10 text-amber-500 hover:bg-amber-500/20",
                )}
              >
                {isItemActive ? (
                  <>
                    <Eye className="h-3.5 w-3.5 text-emerald-500" />
                    <span>Visible in Scene</span>
                  </>
                ) : (
                  <>
                    <EyeOff className="h-3.5 w-3.5 text-amber-500" />
                    <span>Hidden in Scene</span>
                  </>
                )}
              </button>
            </div>
          ) : null}
        </div>
        <button
          type="button"
          aria-label={LENS_COPY.close}
          onClick={close}
          className="-mr-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[7px] text-muted-foreground transition-colors hover:bg-primary/[0.06] hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:h-10 max-sm:w-10"
        >
          <X aria-hidden="true" className="h-4 w-4" />
        </button>
      </header>

      {view.type === "fold" ? (
        <ul className="mt-3 flex flex-col gap-1">
          {(view.arrow.folds ?? []).map((inner) => (
            <li key={inner.id} className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setFocus({ sourceId: inner.from.sourceId, type: "relation", key: inner.id })}
                className="min-w-0 flex-1 truncate rounded-lg px-2 py-1.5 text-left font-mono text-sm text-foreground transition-colors hover:bg-primary/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:py-2.5"
              >
                {fillPlural(LENS_COPY.foldedRelation, inner.count, { relation: relationName(inner.relation) })}
              </button>
              <MeaningSample meaning={inner.meaning} />
            </li>
          ))}
        </ul>
      ) : null}

      {/* An imported Dataset's kind or relation is corrected here, as in the drawer (#144). */}
      {imported ? (
        <div data-slot="lens-mapping" className="mt-3 empty:hidden">
          {datasetId && mappingFocus ? <MappingPanel datasetId={datasetId} variant="dock" focus={mappingFocus} /> : null}
        </div>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">{LENS_COPY.liveNote}</p>
      )}

      <div className="mt-4 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        {plan && !noLine ? (
          <>
            <button
              type="button"
              aria-disabled={running || undefined}
              onClick={() => void queryIt()}
              className="inline-flex h-9 shrink-0 items-center rounded-lg bg-primary px-3.5 text-base font-medium text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card aria-disabled:opacity-60 max-sm:h-11"
            >
              {LENS_COPY.queryIt}
            </button>
            <code className="min-w-0 break-all font-mono text-caption text-muted-foreground">{plan.line}</code>
          </>
        ) : (
          <p role="status" className="text-sm text-muted-foreground">
            {LENS_COPY.noLine}
          </p>
        )}
      </div>
    </section>
  );
};
