import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";

import { useGraphStore } from "@/entities/brain/store";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { readCondition } from "@/entities/query/command/text/condition";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import type { GroupingResult } from "@/features/scene/derivation/groupings/activeGroupings";
import { queryLineNodes } from "@/features/scene/derivation/groupings/groupingQueryLines";
import { evaluatePipelineCached } from "@/features/scene/derivation/pipelineResolvers";
import { cn } from "@/shared/lib/utils";

const FIELD =
  "h-7 w-full min-w-0 rounded-lg border border-border bg-card px-2.5 text-sm text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-primary";

/**
 * The Legend's foot row for a Grouping by query lines: "+ Group from a condition" opens a small
 * form, a condition (read as a Grouping's scope is, `readCondition`) and an optional name. Add
 * writes one query line through `runQueryCommand` (`addLine`, with no action: the line only
 * holds its nodes, so the Scene shows nothing new), which the `queries` key then makes a Group.
 * Enter adds, Escape closes; either way focus returns to the foot row. A condition that matches
 * no node is still added (it may match later), with a plain note in the foot for as long as the
 * line's own result is empty: it goes once the line gains nodes (even if a newer line takes them), when the form
 * opens again, or when the line is removed.
 */
export const GroupFromCondition = ({
  variant = "desktop",
  result,
}: {
  variant?: "desktop" | "phone";
  /** The Grouping's current result, to tell whether the added line has a Group yet. */
  result?: GroupingResult;
}) => {
  const [open, setOpen] = useState(false);
  const [condition, setCondition] = useState("");
  const [name, setName] = useState("");
  // The line added with no match, and what it was asked for; the note shows while it stays empty.
  const [empty, setEmpty] = useState<{ lineId: string; condition: string } | null>(null);
  const addedLine = useNamedQueryStore((state) =>
    empty === null ? undefined : state.queries.find((query) => query.id === empty.lineId)
  );
  const brain = useGraphStore((state) => state.brain);
  // The line's own result, read as the `queries` key reads it, not whether it has a Group: a newer
  // line may take all its nodes (newest wins) while the condition still matches. `result` changes
  // when a line's nodes do, which is what brings this render.
  const ownNodes = useMemo(
    () => (addedLine ? queryLineNodes(brain, addedLine).size : 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `result` is the cue that the line's nodes changed.
    [brain, addedLine, result]
  );
  const note = empty !== null && addedLine && ownNodes === 0 ? `No nodes match ${empty.condition}` : null;
  const rowRef = useRef<HTMLButtonElement>(null);
  const conditionRef = useRef<HTMLInputElement>(null);
  const conditionId = useId();
  const nameId = useId();
  const errorId = useId();
  const phone = variant === "phone";

  const read = readCondition(condition);
  // Nothing is said while the field is empty: the disabled Add is the prompt then.
  const error = !read.ok && condition.trim() !== "" ? read.message : null;

  // The form unmounts with its focused field; the foot row, back in its place, takes focus.
  const returnFocus = useRef(false);
  useEffect(() => {
    if (open || !returnFocus.current) return;
    returnFocus.current = false;
    rowRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (open) conditionRef.current?.focus();
  }, [open]);

  const close = () => {
    returnFocus.current = true;
    setOpen(false);
    setCondition("");
    setName("");
    setEmpty(null);
  };

  const add = (event?: FormEvent) => {
    event?.preventDefault();
    if (!read.ok) return;
    const named = name.trim();
    const before = new Set(useNamedQueryStore.getState().queries.map((query) => query.id));
    void runQueryCommand({
      family: "traversal",
      kind: "addLine",
      source: read.source,
      ...(named ? { label: named, handle: named } : {}),
    });
    const added = useNamedQueryStore.getState().queries.find((query) => !before.has(query.id));
    const matches = evaluatePipelineCached(useGraphStore.getState().brain, read.source, []).nodes.size;
    const asked = condition.trim();
    close();
    if (matches === 0 && added) setEmpty({ lineId: added.id, condition: asked });
  };

  // Escape anywhere in the form closes the form and nothing else. The Scene's Escape row
  // (document, capture) and the dock's yield to a key pressed inside a dialog
  // (`isInsideDialog`), so the form is a non-modal `dialog`; this capture listener on the form takes
  // the key before anything lower down.
  const formRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    const form = formRef.current;
    if (!open || !form) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      closeRef.current();
    };
    form.addEventListener("keydown", onKeyDown, true);
    return () => form.removeEventListener("keydown", onKeyDown, true);
  }, [open]);

  if (!open) {
    return (
      <>
        <button
          ref={rowRef}
          type="button"
          onClick={() => {
            setEmpty(null);
            setOpen(true);
          }}
          className={cn(
            "flex items-center self-start rounded-[7px] px-1.5 text-caption font-medium text-muted-foreground hover:text-primary focus-visible:text-primary",
            phone ? "min-h-[40px]" : "min-h-[30px]"
          )}
        >
          + Group from a condition
        </button>
        {note ? (
          <p role="status" className="m-0 px-1.5 pb-1 text-caption text-muted-foreground">
            {note}
          </p>
        ) : null}
      </>
    );
  }

  return (
    <div ref={formRef} role="dialog" aria-label="Group from a condition" className="px-1.5 py-1">
      <form onSubmit={add} className="flex flex-col gap-1.5">
        <label htmlFor={conditionId} className="text-caption font-medium text-muted-foreground">
          Condition
        </label>
        <input
          id={conditionId}
          ref={conditionRef}
          value={condition}
          onChange={(event) => setCondition(event.target.value)}
          placeholder="kind = code"
          aria-invalid={error !== null}
          aria-describedby={error ? errorId : undefined}
          className={cn(FIELD, error && "border-destructive")}
        />
        {error ? (
          <p id={errorId} role="alert" className="m-0 text-caption text-destructive">
            {error}
          </p>
        ) : null}
        <label htmlFor={nameId} className="text-caption font-medium text-muted-foreground">
          Name (optional)
        </label>
        <input id={nameId} value={name} onChange={(event) => setName(event.target.value)} className={FIELD} />
        <button
          type="submit"
          disabled={!read.ok}
          className="h-7 self-start rounded-lg bg-primary px-3 text-caption font-medium text-primary-foreground disabled:opacity-40"
        >
          Add
        </button>
      </form>
    </div>
  );
};
