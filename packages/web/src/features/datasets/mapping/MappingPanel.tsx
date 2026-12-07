import type { Mapping, MappingFieldRole } from "@semantra/core";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { setFieldRole } from "./mappingEdits";
import { kindSentences, leftOutSentence, relationSentence } from "./mappingSentences";
import { ROLE_ORDER, ROLE_WORDS, mappingView, type MappingView, type ViewKind, type ViewRelation } from "./mappingView";
import { RelationMap, type MappingFocus } from "./RelationMap";
import { SaveMapping } from "./SaveMapping";
import { Sentence, type ChipContext } from "./SentenceChips";

import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { fillMessage, fillPlural } from "@/features/datasets/drawer/datasetsCopy";
import { resetMappingOf } from "@/features/datasets/model/datasetCorrections";
import { rereadImportedDataset } from "@/features/datasets/model/rereadDataset";
import { cn } from "@/shared/lib/utils";

export type { MappingFocus } from "./RelationMap";

/**
 * The Mapping panel (#144, variant D of #143): how an imported Dataset's files were read, as a
 * relation map over five kinds of sentence. Every chip is a correction: it edits the Mapping and
 * re-reads the files in place (`rereadImportedDataset`), so the Scene, its queries kept, follows.
 * The drawer shows it whole; the Blueprint lens's dock shows only the focused kind or relation.
 */

export const PANEL_WORDS = {
  label: "Mapping",
  heading: { one: "How the file was read", other: "How {count} files were read" },
  counts: "{nodes} · {links} · {placed}",
  nodes: { one: "{count} node", other: "{count} nodes" },
  links: { one: "{count} link", other: "{count} links" },
  placed: "{count} placed",
  relations: "Relations",
  allFields: { one: "All {count} field", other: "All {count} fields" },
  field: "Field",
  role: "Role",
  roleOf: "Role of {field}",
  samples: "Samples",
  reading: "Reading…",
  reset: "Reset",
} as const;

/**
 * The panel's focus for a kind or relation named as the Scene shows it (a rename, else the files'
 * own name), as the Blueprint lens names them: back to the key the files name it with.
 */
export const mappingFocusOf = (mapping: Mapping, type: MappingFocus["type"], shown: string): MappingFocus => {
  const renames =
    type === "kind"
      ? mapping.readings.kinds.map((reading) => [reading.kind, reading.rename] as const)
      : mapping.readings.relations.map((reading) => [reading.relation, reading.rename] as const);
  return { type, key: renames.find(([, rename]) => rename === shown)?.[0] ?? shown };
};

export interface MappingPanelProps {
  datasetId: string;
  /** What is selected; the map and the sentences select together. Uncontrolled when absent. */
  focus?: MappingFocus | null;
  onFocusChange?: (focus: MappingFocus | null) => void;
  /** The lens dock shows only the focused kind or relation's sentences. */
  variant?: "drawer" | "dock";
}

const SUBHEAD = "font-mono text-2xs uppercase tracking-[0.08em] text-muted-foreground";

const formatSample = (value: unknown): string => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > 28 ? `${text.slice(0, 27)}…` : text;
};

/** Every field of a kind, each with a role over the ten, and a few of its values. */
const RoleTable = ({ kind, context }: { kind: ViewKind; context: ChipContext }) => {
  const { view, mapping, onEdit, busy } = context;
  return (
    <table className="w-full table-fixed border-collapse text-caption">
      <thead>
        <tr className={SUBHEAD}>
          <th className="w-[38%] py-1 text-left font-normal">{PANEL_WORDS.field}</th>
          <th className="w-[30%] py-1 text-left font-normal">{PANEL_WORDS.role}</th>
          <th className="py-1 text-left font-normal">{PANEL_WORDS.samples}</th>
        </tr>
      </thead>
      <tbody>
        {kind.fields.map((field) => {
          const changed = field.role !== field.initialRole;
          return (
            <tr key={field.shown} className="border-t border-border/60 align-top">
              <td className="break-all py-1 pr-1 font-mono text-xs">{field.shown}</td>
              <td className="py-1 pr-1">
                <select
                  aria-label={fillMessage(PANEL_WORDS.roleOf, { field: field.shown })}
                  value={field.role}
                  disabled={busy}
                  onChange={(event) => {
                    const next = setFieldRole(mapping, view, kind.key, field.shown, event.target.value as MappingFieldRole);
                    if (next !== mapping) onEdit(next);
                  }}
                  className={cn(
                    "h-7 w-full rounded-md border bg-background px-1 text-caption focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    changed ? "border-ring text-signal" : "border-input text-foreground",
                  )}
                >
                  {ROLE_ORDER.map((role) => (
                    <option key={role} value={role}>
                      {ROLE_WORDS[role]}
                    </option>
                  ))}
                </select>
              </td>
              <td className="truncate py-1 text-muted-foreground">{field.samples.map(formatSample).join(", ")}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
};

/** A kind's three sentences, and its fields' roles behind "All N fields". */
const KindBody = ({ kind, context }: { kind: ViewKind; context: ChipContext }) => (
  <div className="flex flex-col gap-1">
    {kindSentences(context.view, kind).map((segments, index) => (
      <Sentence key={index} segments={segments} context={context} />
    ))}
    <details className="mt-1">
      <summary className="cursor-pointer text-caption text-muted-foreground hover:text-foreground">
        {fillPlural(PANEL_WORDS.allFields, kind.fields.length)}
      </summary>
      <div className="mt-1">
        <RoleTable kind={kind} context={context} />
      </div>
    </details>
  </div>
);

const touchesKind = (relation: ViewRelation, kind: string): boolean =>
  relation.pairs.some((pair) => pair.from === kind || pair.to === kind);

const RelationRow = ({
  relation,
  context,
  selected,
  quiet,
}: {
  relation: ViewRelation;
  context: ChipContext;
  selected: boolean;
  quiet: boolean;
}) => {
  const rowRef = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (selected) rowRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [selected]);
  return (
    <li
      ref={rowRef}
      data-relation={relation.key}
      data-selected={selected ? "true" : undefined}
      className={cn(
        "rounded-md px-1.5 transition-opacity",
        selected && "bg-ring/10 ring-1 ring-ring/40",
        quiet && "opacity-50",
      )}
    >
      <Sentence segments={relationSentence(context.view, relation)} context={context} />
    </li>
  );
};

/** Relations touching the selected kind first, each group in the view's order. */
const orderedRelations = (view: MappingView, focus: MappingFocus | null): ViewRelation[] => {
  if (focus?.type !== "kind") return view.relations;
  return [
    ...view.relations.filter((relation) => touchesKind(relation, focus.key)),
    ...view.relations.filter((relation) => !touchesKind(relation, focus.key)),
  ];
};

export const MappingPanel = ({ datasetId, focus: focusProp, onFocusChange, variant = "drawer" }: MappingPanelProps) => {
  const dataset = useImportedDatasetStore((state) => state.datasets.get(datasetId));
  const files = dataset?.files;
  const readWith = dataset?.readWith?.id;
  // What Reset re-reads with: the files as a drop reads them, with their ready mapping (#141, #145)
  // and the places these files have of the ones it names (#189).
  const initial = useMemo(() => (files ? resetMappingOf(files, readWith) : null), [files, readWith]);
  const view = useMemo(() => (dataset && initial ? mappingView(dataset, initial) : null), [dataset, initial]);

  const [ownFocus, setOwnFocus] = useState<MappingFocus | null>(() =>
    view?.kinds[0] ? { type: "kind", key: view.kinds[0].key } : null,
  );
  const focus = focusProp !== undefined ? focusProp : ownFocus;
  const select = (next: MappingFocus | null) => {
    setOwnFocus(next);
    onFocusChange?.(next);
  };

  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const mounted = useRef(true);
  // Set on every mount: StrictMode mounts, unmounts and mounts again.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const reread = (mapping: Mapping) => {
    setReading(true);
    setError(null);
    setNotice(null);
    void rereadImportedDataset(datasetId, { mapping }).then((result) => {
      if (!mounted.current) return;
      setReading(false);
      if (!result.ok) setError(result.message);
    });
  };

  const headingId = useId();
  if (!dataset || !view || !initial) return null;
  const context: ChipContext = { view, mapping: dataset.fileMapping, onEdit: reread, busy: reading };
  const status = (
    <p role="status" aria-live="polite" className={cn("min-h-4 text-caption", error ? "text-destructive" : "text-muted-foreground")}>
      {error ?? (reading ? PANEL_WORDS.reading : (notice ?? ""))}
    </p>
  );
  const reset =
    view.changeCount > 0 ? (
      <button
        type="button"
        disabled={reading}
        onClick={() => reread(initial)}
        className="h-7 rounded-md border border-border px-2.5 text-caption text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
      >
        {PANEL_WORDS.reset}
      </button>
    ) : null;

  if (variant === "dock") {
    const kind = focus?.type === "kind" ? view.kinds.find((entry) => entry.key === focus.key) : undefined;
    const relation = focus?.type === "relation" ? view.relations.find((entry) => entry.key === focus.key) : undefined;
    return (
      <section aria-label={PANEL_WORDS.label} data-mapping-panel="dock" className="flex flex-col gap-2">
        {kind ? <KindBody kind={kind} context={context} /> : null}
        {relation ? <Sentence segments={relationSentence(view, relation)} context={context} /> : null}
        <div className="flex items-center justify-between gap-2">
          {status}
          {reset}
        </div>
      </section>
    );
  }

  const leftOut = leftOutSentence(view);
  return (
    <section aria-labelledby={headingId} data-mapping-panel="drawer" className="flex flex-col gap-3">
      <header>
        <h3 id={headingId} className={SUBHEAD}>
          {fillPlural(PANEL_WORDS.heading, view.fileCount)}
        </h3>
        <p className="font-serif text-base text-foreground">{view.title}</p>
        <p className="text-caption text-muted-foreground">
          {fillMessage(PANEL_WORDS.counts, {
            nodes: fillPlural(PANEL_WORDS.nodes, view.nodeCount),
            links: fillPlural(PANEL_WORDS.links, view.linkCount),
            placed: fillMessage(PANEL_WORDS.placed, { count: view.placedCount.toLocaleString("en-US") }),
          })}
        </p>
      </header>

      <RelationMap view={view} focus={focus} onSelect={select} />

      <ul className="flex flex-col gap-1">
        {view.kinds.map((kind) => {
          const open = focus?.type === "kind" && focus.key === kind.key;
          return (
            <li key={kind.key} data-kind={kind.key} className="rounded-md">
              <button
                type="button"
                aria-expanded={open}
                onClick={() => select(open ? null : { type: "kind", key: kind.key })}
                className="flex w-full items-baseline gap-2 rounded-md px-1 py-0.5 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span aria-hidden="true" className={cn("h-2 w-2 shrink-0 rounded-full", open ? "bg-ring" : "bg-foreground/40")} />
                <span className={cn("font-serif text-base", kind.renamed ? "text-signal" : "text-foreground")}>{kind.name}</span>
                <span className="font-mono text-xs text-muted-foreground">{kind.count.toLocaleString("en-US")}</span>
              </button>
              {open ? (
                <div className="pl-5 pt-0.5">
                  <KindBody kind={kind} context={context} />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>

      {view.relations.length > 0 ? (
        <section>
          <h4 className={cn(SUBHEAD, "mb-1")}>{PANEL_WORDS.relations}</h4>
          <ul className="flex flex-col gap-0.5">
            {orderedRelations(view, focus).map((relation) => (
              <RelationRow
                key={relation.key}
                relation={relation}
                context={context}
                selected={focus?.type === "relation" && focus.key === relation.key}
                quiet={focus?.type === "kind" && !touchesKind(relation, focus.key)}
              />
            ))}
          </ul>
        </section>
      ) : null}

      {leftOut ? <Sentence segments={leftOut} context={context} className="text-muted-foreground" /> : null}

      <footer className="flex flex-col gap-2">
        {status}
        <div className="flex flex-wrap items-center gap-2">
          {reset}
          <SaveMapping dataset={dataset} onDone={(message) => setNotice(message)} />
        </div>
      </footer>
    </section>
  );
};
