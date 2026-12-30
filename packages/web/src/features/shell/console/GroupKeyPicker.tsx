import { Search } from "lucide-react";
import { Fragment, useId, useRef, useState, type KeyboardEvent } from "react";

import { groupCountLabel } from "./consoleCopy";
import { groupingRegionCount } from "./groupCounts";
import { groupingKeyWord, sameKey, type GroupingKeyChoice } from "./groupingKeyLabels";
import { keyMenuChoices, keyMenuRows, keyMenuUpFront } from "./groupingKeyRanking";
import { keysWithSlot } from "./groupingLineEdit";
import { matchesMeaning, MeaningRow } from "./MeaningRows";

import { useGraphStore } from "@/entities/brain/store";
import type { GroupingKey, GroupingSpec } from "@/entities/query/model/grouping";
import { useGroupingAlgorithmRevision } from "@/features/scene/derivation/groupings/useGroupingAlgorithmRevision";
import { useGroupingKeyVocabulary } from "@/features/scene/derivation/groupings/useGroupingKeyVocabulary";
import { useGroupableDatasets } from "@/features/scene/query-explorer/noteGroupsDoor";
import { cancelNoteGroupsRequest } from "@/features/scene/query-explorer/noteGroupsRequest";
import { cn } from "@/shared/lib/utils";

/** A menu row, 44px tall where a finger points (the Groups legend's rows are too). */
export const KEY_ROW =
  "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3.5 rounded-[7px] px-2.5 py-2 text-left transition-colors hover:bg-primary/[0.07] focus-visible:bg-primary/[0.07] focus-visible:outline-none [@media(pointer:coarse)]:min-h-[44px]";

/** Whether the main pointer is a finger: opening the menu then must not raise the keyboard. */
export const fingerPointing = (): boolean =>
  typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;

const MENU_ITEMS = '[role^="menuitem"]:not([disabled]):not([aria-disabled="true"])';

/**
 * The Group by key menu's body, shared by the live line's `GroupKeyMenu` and the toolbar's Group
 * menu (#038): a search field over every key the data offers, then four rows up front (the top 3
 * keys and Communities, `groupingKeyRanking.ts`), the current key always among them, checked,
 * and "Show all (N)" for the rest. Each row has its hint and how many Groups it would make here;
 * the counts are computed only while the menu is open, with the engine's membership (`groupCounts.ts`).
 *
 * Keyboard: typing filters (a label or hint holds the words, `filterKeyChoices`), Enter picks the
 * first match, ArrowDown and ArrowUp walk the rows (the ends wrap to the search field), a printable key
 * on a row goes back to typing, and Escape is the popover's own.
 *
 * The first level also offers Meaning (`MeaningRows.tsx`) where there are notes: second, after
 * Folder. It is no key of the line, so picking it switches the line off, and a key switches it off.
 */
export const GroupKeyPicker = ({
  spec,
  slot,
  title,
  onPick: setKey,
  choices: offered,
  describe,
  noun = "key",
}: {
  /** The line's spec, so each choice's count is the Grouping it would make. */
  spec: GroupingSpec;
  /** Which key the menu sets; `spec.keys.length` adds a nesting level. */
  slot: number;
  /** The menu's name ("Group by", "Then by"). */
  title: string;
  onPick: (key: GroupingKey) => void;
  /** Other choices than the Grouping keys, such as the fields Order by offers; the first four lead. */
  choices?: readonly GroupingKeyChoice[];
  /** The text at a row's right edge in place of its Group count, for `choices`. */
  describe?: (key: GroupingKey) => string;
  /** What a choice is called in the search field and its answers. */
  noun?: string;
}) => {
  const brain = useGraphStore((state) => state.brain);
  const vocabulary = useGroupingKeyVocabulary();
  // Re-render when an algorithm's result lands, so a "not counted yet" count fills in.
  useGroupingAlgorithmRevision();
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [typing, setTyping] = useState(false);
  const menuId = useId();
  const input = useRef<HTMLInputElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  const groupable = useGroupableDatasets();
  const meaning = slot === 0 && !offered ? groupable : [];
  const onPick = (key: GroupingKey) => {
    // Also when it is the key the Scene has already, which changes nothing else.
    cancelNoteGroupsRequest();
    setKey(key);
  };

  const current = spec.keys[slot];
  const choices = offered ?? keyMenuChoices(spec, slot, vocabulary);
  const upFront = offered ? offered.slice(0, 4).map((choice) => choice.key) : keyMenuUpFront(spec, slot, vocabulary);
  const { rows } = keyMenuRows(choices, { upFront, expanded, query });
  // What Show all would add, counted against the collapsed menu so "Show fewer" knows it has any.
  const rest = keyMenuRows(choices, { upFront, expanded: false, query: "" }).hiddenCount;
  const searching = query.trim() !== "";
  const firstRowId = `${menuId}-first`;
  const meaningRows = !searching || matchesMeaning(query) ? meaning : [];
  // Second, after Folder where there is one; a search puts its keys first, as Enter picks one of those.
  const meaningAt = searching ? rows.length : rows[0]?.key.kind === "folder" ? 1 : 0;
  const meaningNodes = meaningRows.map((dataset) => (
    <MeaningRow key={`meaning:${dataset.datasetId}`} dataset={dataset} named={meaningRows.length > 1} rowClassName={KEY_ROW} />
  ));

  const items = (): HTMLElement[] => Array.from(menu.current?.querySelectorAll<HTMLElement>(MENU_ITEMS) ?? []);

  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      items()[0]?.focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      items().at(-1)?.focus();
    } else if (event.key === "Enter" && searching) {
      event.preventDefault();
      if (rows[0]) onPick(rows[0].key);
      else items()[0]?.click();
    }
  };

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const all = items();
    const at = all.indexOf((event.target as HTMLElement).closest<HTMLElement>(MENU_ITEMS) as HTMLElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = event.key === "ArrowDown" ? at + 1 : at - 1;
      (all[next] ?? input.current)?.focus();
    } else if (event.key.length === 1 && event.key !== " " && !event.ctrlKey && !event.metaKey && !event.altKey) {
      // A letter on a row is a search: the search field takes the key's character.
      input.current?.focus();
    }
  };

  return (
    <div className="flex max-h-[min(calc(var(--radix-popover-content-available-height,60vh)_-_0.5rem),28rem)] flex-col gap-1">
      <label className="flex h-8 shrink-0 items-center gap-2 rounded-lg border border-border bg-card px-2.5 focus-within:ring-2 focus-within:ring-ring [@media(pointer:coarse)]:h-11">
        <Search aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <input
          ref={input}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onSearchKeyDown}
          onFocus={() => setTyping(true)}
          onBlur={() => setTyping(false)}
          placeholder={`Search ${choices.length} ${choices.length === 1 ? noun : `${noun}s`}`}
          aria-label={`Search the ${noun}s`}
          aria-controls={menuId}
          aria-activedescendant={searching && typing && rows[0] ? firstRowId : undefined}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          // 16px under a finger, so a phone's browser does not zoom the page on focus. The field around it shows
          // the focus: a host's own look for inputs (Obsidian's border and ring) would draw a second one inside.
          className="min-w-0 flex-1 !border-0 !bg-transparent text-sm text-foreground !shadow-none !outline-none placeholder:text-muted-foreground [@media(pointer:coarse)]:text-base"
        />
      </label>
      <div
        ref={menu}
        id={menuId}
        role="menu"
        aria-label={title}
        onKeyDown={onMenuKeyDown}
        // A scrolling list takes focus, so a keyboard can reach what it hides.
        tabIndex={-1}
        className="flex min-h-0 flex-col gap-0.5 overflow-y-auto overscroll-contain outline-none"
      >
        {rows.map((choice, index) => {
          const keys = keysWithSlot(spec.keys, slot, choice.key);
          const count = describe
            ? describe(choice.key)
            : groupCountLabel(groupingRegionCount(brain, { keys, ...(spec.scope ? { scope: spec.scope } : {}) }));
          const checked = sameKey(choice.key, current);
          // While typing, Enter picks the first match: it wears the hover look to say so.
          const ready = searching && typing && index === 0;
          return (
            <Fragment key={`${choice.key.kind}:${groupingKeyWord(choice.key)}`}>
            {index === meaningAt ? meaningNodes : null}
            <button
              id={index === 0 ? firstRowId : undefined}
              type="button"
              role="menuitemradio"
              aria-checked={checked}
              onClick={() => onPick(choice.key)}
              className={cn(KEY_ROW, (checked || ready) && "bg-primary/[0.07]")}
            >
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold text-foreground">{choice.label}</span>
                {choice.hint ? <span className="block truncate text-xs text-muted-foreground">{choice.hint}</span> : null}
              </span>
              <span className="whitespace-nowrap font-mono text-xs text-muted-foreground">{count}</span>
            </button>
            </Fragment>
          );
        })}
        {meaningAt >= rows.length ? meaningNodes : null}
        {searching && rows.length === 0 && meaningRows.length === 0 ? (
          // A menu holds only items: the message is one that is off, which the arrow keys pass over.
          <div role="menuitem" aria-disabled="true" aria-live="polite" className="px-2.5 py-2 text-caption text-muted-foreground">
            No {noun} matches &quot;{query.trim()}&quot;.
          </div>
        ) : null}
        {!searching && rest > 0 ? (
          <button
            type="button"
            role="menuitem"
            onClick={() => setExpanded((open) => !open)}
            className="rounded-[7px] px-2.5 py-1.5 text-left text-caption font-medium text-muted-foreground hover:bg-primary/[0.07] hover:text-primary focus-visible:bg-primary/[0.07] focus-visible:outline-none [@media(pointer:coarse)]:min-h-[44px]"
          >
            {expanded ? "Show fewer" : `Show all (${rest})`}
          </button>
        ) : null}
      </div>
    </div>
  );
};
