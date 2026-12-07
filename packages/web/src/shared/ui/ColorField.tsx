import { RotateCcw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { HexColorPicker } from "react-colorful";

import { Input } from "./primitives/input";
import { Popover, PopoverContent, PopoverTrigger } from "./primitives/popover";

import { cn } from "@/shared/lib/utils";

const HEX = /^#?([0-9a-f]{6})$/i;

/** `#rrggbb` from what was typed, or null. */
const readHex = (text: string): string | null => {
  const match = HEX.exec(text.trim());
  return match ? `#${match[1]!.toLowerCase()}` : null;
};

/** The events that end a drag in the picker, wherever the pointer is let go. */
const DRAG_END_EVENTS = ["pointerup", "pointercancel"] as const;

/**
 * One colour setting: a swatch and its value that open a colour picker (a kind's colour, a
 * relation's, a Group's, the links'). `onPick` gets each colour as it is picked; with
 * `commitDelayMs` it gets the last one once picking pauses (and as the picker closes), while the
 * swatch follows the picker at once. A drag in the picker commits once, as it is let go, so a
 * long drag is one write, not one per pause. A Group's colour is a write to its Grouping line, so
 * it waits; a kind's is a style setting and need not.
 *
 * `variant="swatch"` is the same control worn small (the Legend's): the trigger is just the swatch,
 * the popover sits on the page's own surface and opens above its scroll box, `swatches` adds a row
 * of ready colours that commit at once, and Reset reads `resetLabel` and shows only while there is
 * a colour of its own to go back from. The swatch is 10px; its hit area is wider (22px, and 44px
 * tall where the pointer is a finger, or with `tallTarget`), so the row around it must be as tall.
 */
export const ColorField = ({
  color,
  label,
  placeholder = "Not set",
  changed,
  onPick,
  onReset,
  commitDelayMs = 0,
  className,
  variant = "field",
  swatches,
  resetLabel = "Reset",
  title,
  tallTarget = false,
  caption = "Colour",
}: {
  color: string | undefined;
  /** What the colour belongs to: names the field ("Colour of code"). */
  label: string;
  /** Shown while there is no colour of its own ("Theme ink", "Same as all links"). */
  placeholder?: string;
  /** The colour was set here (so Reset has something to undo). */
  changed: boolean;
  onPick: (hex: string) => void;
  onReset: () => void;
  commitDelayMs?: number;
  className?: string;
  variant?: "field" | "swatch";
  /** Ready colours to click, above the picker. Each commits at once. */
  swatches?: readonly string[];
  resetLabel?: string;
  /** The swatch trigger's tooltip. */
  title?: string;
  /** The swatch's hit area is 44px tall (a phone's layout), not only on a coarse pointer. */
  tallTarget?: boolean;
  /** The field variant's word beside the swatch ("Custom colour" in a row's menu). */
  caption?: string;
}) => {
  const small = variant === "swatch";
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const timer = useRef<number | null>(null);
  const pending = useRef<string | null>(null);
  const endDrag = useRef<(() => void) | null>(null);
  // The unmount flush below must call the latest `onPick`, not the one of the first render.
  const onPickRef = useRef(onPick);
  onPickRef.current = onPick;
  const shown = draft ?? color;

  const flush = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    if (pending.current !== null) onPick(pending.current);
    pending.current = null;
  };

  /** Drop what waits to be committed, and the picker's own draft and typing. */
  const cancelPending = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    pending.current = null;
    setDraft(null);
    setTyped(null);
  };

  /** A ready colour: no waiting for the picker to pause. */
  const choose = (hex: string) => {
    cancelPending();
    onPick(hex);
  };

  const pick = (hex: string) => {
    if (commitDelayMs <= 0) {
      onPick(hex);
      return;
    }
    setDraft(hex);
    pending.current = hex;
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    // Mid-drag the colour waits for the release; a key press or a typed colour waits for a pause.
    if (endDrag.current === null) timer.current = window.setTimeout(flush, commitDelayMs);
  };

  // The picker moves its colour with mouse and touch events on the document; the release is
  // watched on the window, so one let go outside the picker still ends the drag.
  const stopWatchingDrag = useCallback(() => {
    for (const type of DRAG_END_EVENTS) window.removeEventListener(type, endDrag.current ?? (() => undefined));
    endDrag.current = null;
  }, []);
  const startDrag = () => {
    if (commitDelayMs <= 0 || endDrag.current !== null) return;
    const release = () => {
      stopWatchingDrag();
      flush();
    };
    endDrag.current = release;
    for (const type of DRAG_END_EVENTS) window.addEventListener(type, release);
  };

  // The draft stands in until the colour it asked for comes back.
  useEffect(() => {
    if (pending.current === null) setDraft(null);
  }, [color]);
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = null;
      stopWatchingDrag();
      // Gone mid-drag (or before the pause): write the last colour rather than drop it.
      if (pending.current !== null) onPickRef.current(pending.current);
      pending.current = null;
    },
    [stopWatchingDrag]
  );

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          stopWatchingDrag();
          flush();
          setTyped(null);
        }
        setOpen(next);
      }}
      modal={false}
    >
      <PopoverTrigger asChild>
        {small ? (
          <button
            type="button"
            aria-label={`Colour of ${label}`}
            title={title}
            data-swatch
            data-tall-target={tallTarget ? "" : undefined}
            style={shown ? { backgroundColor: shown } : undefined}
            // The mark is 10px; the after box widens the target for a finger: 22px, and 44px
            // tall on a coarse pointer or in a phone layout (the row is as tall, so the box
            // never reaches the next row, and it stays inside the gaps to the chevron and name).
            className={cn(
              "relative size-2.5 shrink-0 cursor-pointer rounded-[3px] shadow-[inset_0_0_0_1px_rgba(22,21,15,0.14)] after:absolute after:-inset-x-1.5 after:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
              tallTarget
                ? "after:-inset-y-[17px]"
                : "after:-inset-y-1.5 [@media(pointer:coarse)]:after:-inset-y-[17px]",
              !shown && "bg-muted-foreground/25",
              className
            )}
          />
        ) : (
          <button
            type="button"
            // The visible word is part of the name, so a voice user can say what they see.
            aria-label={`${caption} of ${label}`}
            className={cn(
              "flex min-w-0 items-center gap-2 rounded-md border border-white/10 bg-slate-950/40 px-2 py-1.5 text-left text-xs text-slate-300 transition hover:border-white/25",
              open && "border-primary/70 text-slate-100",
              className
            )}
          >
            <span
              aria-hidden
              data-swatch
              className={cn("size-3 shrink-0 rounded-sm border border-white/20", !shown && "bg-slate-600/50")}
              style={shown ? { backgroundColor: shown } : undefined}
            />
            <span className="min-w-0 flex-1 truncate">{caption}</span>
            <span className="font-mono text-[10px] text-slate-400">{changed || draft ? shown : placeholder}</span>
          </button>
        )}
      </PopoverTrigger>
      <PopoverContent
        portalled={small}
        align="start"
        aria-label={`Colour of ${label}`}
        className={cn(
          "w-auto rounded-xl p-3 shadow-xl",
          small ? "border-border bg-card text-foreground" : "border border-slate-800 bg-slate-950"
        )}
        // The swatch variant takes focus in, so the keyboard can reach the colours; Escape then
        // closes the picker only, not what holds it.
        onOpenAutoFocus={small ? undefined : (event) => event.preventDefault()}
        onKeyDown={
          small
            ? (event) => {
                if (event.key === "Escape") event.stopPropagation();
              }
            : undefined
        }
      >
        {swatches && swatches.length > 0 ? (
          <div className="mb-3 flex flex-wrap gap-1.5">
            {swatches.map((hex) => (
              <button
                key={hex}
                type="button"
                aria-label={hex}
                aria-pressed={shown?.toLowerCase() === hex.toLowerCase()}
                onClick={() => choose(hex)}
                style={{ backgroundColor: hex }}
                className="size-5 rounded-md shadow-[inset_0_0_0_1px_rgba(22,21,15,0.18)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:ring-2 aria-pressed:ring-primary"
              />
            ))}
          </div>
        ) : null}
        <div data-testid="color-field-picker" onPointerDown={startDrag}>
          <HexColorPicker color={shown ?? "#888888"} onChange={pick} />
        </div>
        <div className="mt-3 flex items-center gap-2">
          <Input
            aria-label={`Hex colour of ${label}`}
            value={typed ?? shown ?? ""}
            onChange={(event) => {
              setTyped(event.target.value);
              const hex = readHex(event.target.value);
              if (hex) pick(hex);
            }}
            className="h-8 w-28 font-mono text-[11px]"
          />
          {small && !changed ? null : (
            <button
              type="button"
              disabled={!changed}
              onClick={() => {
                cancelPending();
                onReset();
              }}
              className={cn(
                "inline-flex h-8 items-center gap-1 rounded-md px-2 text-[11px] transition disabled:pointer-events-none disabled:opacity-40",
                small ? "text-muted-foreground hover:text-primary" : "text-slate-400 hover:text-white"
              )}
            >
              <RotateCcw aria-hidden className="h-3.5 w-3.5" />
              {resetLabel}
            </button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
};
