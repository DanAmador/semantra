import { Route, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { pathEndSuggestions } from "./pathEndSuggestions";

import { useGraphStore } from "@/entities/brain/store";
import { NO_PATH_TOAST_ID } from "@/features/interaction/lib/pathEndWait";
import { finishPathAt } from "@/features/interaction/lib/pathFromSelection";
import { inAppScope } from "@/shared/host/appScope";
import { isEditableTarget } from "@/shared/lib/dom";
import { cn } from "@/shared/lib/utils";

/**
 * Obsidian's waiting path: the one message ("Path from X to …") and the field that takes the end
 * note's name. A click on a dot still ends the path (`PathGestureHandler`).
 */
export const PathEndField = ({
  startId,
  startLabel,
  onCancel,
  className,
}: {
  startId: string;
  startLabel: string;
  onCancel: () => void;
  className?: string;
}) => {
  const brain = useGraphStore((s) => s.brain);
  const [typed, setTyped] = useState("");
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const suggestions = pathEndSuggestions(brain, startId, typed);
  const active = Math.min(at, suggestions.length - 1);

  useEffect(() => {
    toast.dismiss(NO_PATH_TOAST_ID);
    input.current?.focus();
    // A menu that started the path gives the focus back to the Scene as it closes.
    const later = window.setTimeout(() => input.current?.focus(), 50);
    // After a drag of the graph the focus is on the Scene: the next letter is for the field.
    const onKeyDown = inAppScope((event: KeyboardEvent) => {
      if (event.key.length !== 1 || event.metaKey || event.ctrlKey || event.altKey) return;
      if (!isEditableTarget(event.target)) input.current?.focus();
    });
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.clearTimeout(later);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, []);

  // The field leaves: the Scene takes the focus back, so its keys work at once.
  useLayoutEffect(() => {
    const field = input.current;
    return () => {
      if (field && field.ownerDocument.activeElement === field) {
        field.ownerDocument.querySelector<HTMLElement>("[data-scene-canvas]")?.focus({ preventScroll: true });
      }
    };
  }, []);

  const pick = (id: string | undefined) => {
    if (id) finishPathAt(brain, id);
  };

  return (
    <div
      data-path-end
      className={cn(
        "pointer-events-auto flex w-72 max-w-full flex-col gap-1.5 rounded-xl border border-border bg-card/95 p-2 text-[12px] text-foreground shadow-lg shadow-black/40",
        className
      )}
    >
      {suggestions.length > 0 && (
        <ul role="listbox" aria-label="End notes" className="flex flex-col">
          {suggestions.map((suggestion, index) => (
            <li key={suggestion.id} role="option" aria-selected={index === active}>
              <button
                type="button"
                // The field keeps the focus.
                onMouseDown={(event) => event.preventDefault()}
                onMouseMove={() => setAt(index)}
                onClick={() => pick(suggestion.id)}
                className={cn("flex w-full min-w-0 items-baseline justify-start gap-2 rounded-md px-2 py-1 text-left", index === active && "bg-foreground/10")}
              >
                <span className="max-w-full shrink-0 truncate">{suggestion.label}</span>
                <span className="min-w-0 truncate text-[10px] text-muted-foreground">{suggestion.detail}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {typed.trim() && suggestions.length === 0 && <div className="px-2 py-1 text-muted-foreground">No note by that name</div>}
      <div className="flex min-w-0 items-center gap-2 pl-1">
        <Route className="h-3.5 w-3.5 shrink-0 text-foreground" />
        <span role="status" className="min-w-0 flex-1 truncate" title={`Path from ${startLabel}`}>
          Path from {startLabel} to…
        </span>
        <button
          type="button"
          onClick={onCancel}
          aria-label="Cancel path mode"
          className="shrink-0 rounded-full p-1 text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
        >
          <X className="h-3 w-3" />
        </button>
      </div>
      <input
        ref={input}
        value={typed}
        aria-label="End note of the path"
        placeholder="Type its name, or click it"
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => {
          setTyped(event.target.value);
          setAt(0);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") {
            event.preventDefault();
            pick(suggestions[active]?.id);
          } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && suggestions.length > 0) {
            event.preventDefault();
            const step = event.key === "ArrowDown" ? 1 : -1;
            setAt((active + step + suggestions.length) % suggestions.length);
          }
        }}
        className="w-full min-w-0 rounded-md border border-border bg-background px-2 py-1 text-[12px] text-foreground outline-none placeholder:text-muted-foreground focus:border-ring"
      />
    </div>
  );
};
