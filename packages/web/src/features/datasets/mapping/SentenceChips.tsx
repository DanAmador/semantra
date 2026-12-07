import type { Mapping, MappingFieldRole, RelationCharacter } from "@semantra/core";
import { Check } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";

import { flipRelation, renameKind, renameRelation, setCutAtCaret, setFieldRole, setMeaning } from "./mappingEdits";
import { readSlot, type Segment, type SlotTarget } from "./mappingSentences";
import { MEANING_ORDER, MEANING_WORDS, type MappingView, type ViewField, type ViewKind } from "./mappingView";

import { cn } from "@/shared/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/primitives/popover";

/**
 * The Mapping panel's sentences as chips (#144): text and code as written, and each chip a small
 * menu whose pick is one correction (`mappingEdits`), handed to `onEdit` as a new Mapping. A
 * changed chip is marked in the signal colour.
 */

export const CHIP_WORDS = {
  rename: "Rename",
  renameLabel: "New name",
  calledBy: "Called by",
  cutAtCaret: "Cut names at ^",
  keepWhole: "Keep names whole",
  placedAt: "Placed at",
  noPlace: "No place",
  keepGrouping: "Keep grouping by it",
  stopGrouping: "Don't group by it",
  groupBy: "Also group by",
  noFields: "No other field fits.",
  meaning: "It means",
  flip: "Flip direction",
} as const;

/** What each meaning says, under its word in the meaning menu. */
export const MEANING_HINTS: Record<RelationCharacter, string> = {
  containment: "A whole and its parts. It builds the Hierarchy.",
  dependency: "One needs the other.",
  similarity: "Alike, with no direction.",
  unknown: "Connected, meaning not known.",
};

/** A group field has 2 to this many values. */
const MAX_GROUP_VALUES = 40;

export interface ChipContext {
  view: MappingView;
  /** The Mapping the Dataset was read with; each pick edits it. */
  mapping: Mapping;
  onEdit: (next: Mapping) => void;
  /** While a re-read runs, chips stay shown but open nothing. */
  busy?: boolean;
}

const spoken = (field: string): string => field.replace(/_/g, " ");

const sample = (field: ViewField): string => {
  const first = field.samples[0];
  if (first === undefined) return "";
  const text = typeof first === "string" ? first : JSON.stringify(first);
  return text.length > 24 ? `${text.slice(0, 23)}…` : text;
};

const MENU_ITEM =
  "flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-caption text-foreground hover:bg-muted focus-visible:bg-muted focus-visible:outline-none";

const MenuItem = ({
  checked,
  onPick,
  children,
  hint,
}: {
  checked?: boolean;
  onPick: () => void;
  children: ReactNode;
  hint?: string;
}) => (
  <button type="button" role="menuitemradio" aria-checked={checked ?? false} className={MENU_ITEM} onClick={onPick}>
    <Check aria-hidden="true" className={cn("mt-0.5 h-3.5 w-3.5 shrink-0", checked ? "text-ring" : "invisible")} />
    <span className="min-w-0">
      <span className="block">{children}</span>
      {hint ? <span className="block text-xs text-muted-foreground">{hint}</span> : null}
    </span>
  </button>
);

const MenuHeading = ({ children }: { children: ReactNode }) => (
  <p className="px-2 pb-1 pt-0.5 font-mono text-2xs uppercase tracking-[0.08em] text-muted-foreground">{children}</p>
);

const RenameForm = ({ name, onRename }: { name: string; onRename: (name: string) => void }) => {
  const [value, setValue] = useState(name);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onRename(value);
  };
  return (
    <form onSubmit={submit} className="flex gap-1.5 p-1">
      <input
        aria-label={CHIP_WORDS.renameLabel}
        value={value}
        // The rename menu is opened to type in it.
        // eslint-disable-next-line jsx-a11y/no-autofocus
        autoFocus
        onChange={(event) => setValue(event.target.value)}
        className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <button
        type="submit"
        className="h-8 rounded-md bg-foreground px-2.5 text-caption font-medium text-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {CHIP_WORDS.rename}
      </button>
    </form>
  );
};

const nameCandidates = (kind: ViewKind): ViewField[] =>
  kind.fields.filter((field) => field.type === "string" && field.role !== "hide");

const placeCandidates = (kind: ViewKind): ViewField[] =>
  kind.fields.filter((field) => field.type === "array" && field.role !== "hide");

const groupCandidates = (kind: ViewKind): ViewField[] =>
  kind.fields.filter(
    (field) =>
      field.type !== "array" &&
      field.type !== "object" &&
      field.distinct >= 2 &&
      field.distinct <= MAX_GROUP_VALUES &&
      field.role !== "group" &&
      field.role !== "name" &&
      field.role !== "hide",
  );

/** Where a field no longer grouped by goes: its first guess, unless that is Group by too. */
const ungrouped = (field: ViewField): MappingFieldRole =>
  field.guess && field.guess !== "group" ? field.guess : "keep";

/** The menu a chip opens, for what its slot edits. `pick` applies an edit and closes the menu. */
const ChipMenu = ({ target, context, pick }: { target: SlotTarget; context: ChipContext; pick: (next: Mapping) => void }) => {
  const { view, mapping } = context;
  switch (target.edit) {
    case "rename":
      return <RenameForm name={target.kind.name} onRename={(name) => pick(renameKind(mapping, target.kind.key, name, view))} />;
    case "renamerel":
      return (
        <RenameForm
          name={target.relation.name}
          onRename={(name) => pick(renameRelation(mapping, target.relation.key, name, view))}
        />
      );
    case "name": {
      const current = target.kind.fields.find((field) => field.role === "name");
      return (
        <div role="menu" aria-label={CHIP_WORDS.calledBy}>
          <MenuHeading>{CHIP_WORDS.calledBy}</MenuHeading>
          {nameCandidates(target.kind).map((field) => (
            <MenuItem
              key={field.shown}
              checked={field === current}
              hint={sample(field)}
              onPick={() => pick(setFieldRole(mapping, view, target.kind.key, field.shown, "name"))}
            >
              {spoken(field.shown)}
            </MenuItem>
          ))}
        </div>
      );
    }
    case "cut":
      return (
        <div role="menu" aria-label={CHIP_WORDS.cutAtCaret}>
          <MenuItem checked={target.kind.cut === true} onPick={() => pick(setCutAtCaret(mapping, target.kind.key, true, view))}>
            {CHIP_WORDS.cutAtCaret}
          </MenuItem>
          <MenuItem checked={target.kind.cut === false} onPick={() => pick(setCutAtCaret(mapping, target.kind.key, false, view))}>
            {CHIP_WORDS.keepWhole}
          </MenuItem>
        </div>
      );
    case "place": {
      const current = target.kind.fields.find((field) => field.role === "place");
      return (
        <div role="menu" aria-label={CHIP_WORDS.placedAt}>
          <MenuHeading>{CHIP_WORDS.placedAt}</MenuHeading>
          {placeCandidates(target.kind).map((field) => (
            <MenuItem
              key={field.shown}
              checked={field === current}
              hint={sample(field)}
              onPick={() => pick(setFieldRole(mapping, view, target.kind.key, field.shown, "place"))}
            >
              {spoken(field.shown)}
            </MenuItem>
          ))}
          {current ? (
            <MenuItem onPick={() => pick(setFieldRole(mapping, view, target.kind.key, current.shown, "keep"))}>
              {CHIP_WORDS.noPlace}
            </MenuItem>
          ) : null}
        </div>
      );
    }
    case "group":
      return (
        <div role="menu" aria-label={spoken(target.field.shown)}>
          <MenuItem checked onPick={() => pick(mapping)}>
            {CHIP_WORDS.keepGrouping}
          </MenuItem>
          <MenuItem
            onPick={() => pick(setFieldRole(mapping, view, target.kind.key, target.field.shown, ungrouped(target.field)))}
          >
            {CHIP_WORDS.stopGrouping}
          </MenuItem>
        </div>
      );
    case "addgroup": {
      const fields = groupCandidates(target.kind);
      return (
        <div role="menu" aria-label={CHIP_WORDS.groupBy}>
          <MenuHeading>{CHIP_WORDS.groupBy}</MenuHeading>
          {fields.length === 0 ? <p className="px-2 py-1 text-caption text-muted-foreground">{CHIP_WORDS.noFields}</p> : null}
          {fields.map((field) => (
            <MenuItem
              key={field.shown}
              hint={`${field.distinct} values`}
              onPick={() => pick(setFieldRole(mapping, view, target.kind.key, field.shown, "group"))}
            >
              {spoken(field.shown)}
            </MenuItem>
          ))}
        </div>
      );
    }
    case "meaning": {
      const { relation } = target;
      const directed = relation.meaning === "containment" || relation.meaning === "dependency";
      return (
        <div role="menu" aria-label={CHIP_WORDS.meaning}>
          <MenuHeading>{CHIP_WORDS.meaning}</MenuHeading>
          {MEANING_ORDER.map((meaning) => (
            <MenuItem
              key={meaning}
              checked={relation.meaning === meaning}
              hint={MEANING_HINTS[meaning]}
              onPick={() => pick(setMeaning(mapping, relation.key, meaning, view))}
            >
              {MEANING_WORDS[meaning]}
            </MenuItem>
          ))}
          {directed ? (
            <MenuItem checked={relation.flipped} onPick={() => pick(flipRelation(mapping, relation.key, view))}>
              {CHIP_WORDS.flip}
            </MenuItem>
          ) : null}
        </div>
      );
    }
  }
};

const CHIP =
  "mx-0.5 inline-flex max-w-full items-center rounded-md border px-1.5 py-px align-baseline text-caption leading-5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

const Chip = ({ segment, context }: { segment: Extract<Segment, { type: "chip" }>; context: ChipContext }) => {
  const [open, setOpen] = useState(false);
  const target = readSlot(context.view, segment.slot);
  const classes = cn(
    CHIP,
    segment.changed
      ? "border-ring bg-ring/10 text-signal"
      : "border-border bg-card text-foreground hover:border-foreground/40",
  );
  if (!target) return <span className={classes}>{segment.text}</span>;
  const pick = (next: Mapping) => {
    setOpen(false);
    if (next !== context.mapping) context.onEdit(next);
  };
  return (
    <Popover open={open && !context.busy} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" data-chip={segment.slot} data-changed={segment.changed ? "true" : undefined} className={classes}>
          {segment.text}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-1">
        <ChipMenu target={target} context={context} pick={pick} />
      </PopoverContent>
    </Popover>
  );
};

/** One sentence: its text, code and chips, in the order its template put them. */
export const Sentence = ({ segments, context, className }: { segments: readonly Segment[]; context: ChipContext; className?: string }) => (
  <p className={cn("text-sm leading-7 text-foreground", className)}>
    {segments.map((segment, index) =>
      segment.type === "text" ? (
        <span key={index}>{segment.text}</span>
      ) : segment.type === "code" ? (
        <code key={index} className="rounded bg-muted px-1 font-mono text-xs">
          {segment.text}
        </code>
      ) : (
        <Chip key={index} segment={segment} context={context} />
      ),
    )}
  </p>
);

/**
 * A sentence to read only (#195, #205): text and code as written, and a chip as the value it
 * shows, not a menu. A chip a correction changed keeps its mark. The Connector library reads a
 * Ready mapping this way; a Dataset's page reads the Dataset's own Mapping this way.
 */
export const ReadOnlySentence = ({ segments, className }: { segments: readonly Segment[]; className?: string }) => (
  <p className={cn("text-sm leading-7 text-foreground", className)}>
    {segments.map((segment, index) =>
      segment.type === "text" ? (
        <span key={index}>{segment.text}</span>
      ) : segment.type === "code" ? (
        <code key={index} className="rounded bg-muted px-1 font-mono text-xs">
          {segment.text}
        </code>
      ) : (
        <span
          key={index}
          data-chip-value=""
          className={cn(
            "mx-0.5 inline-flex max-w-full items-center rounded-md border px-1.5 py-px align-baseline text-caption leading-5",
            segment.changed ? "border-ring bg-ring/10 text-signal" : "border-border bg-card text-foreground",
          )}
        >
          {segment.text}
        </span>
      ),
    )}
  </p>
);
