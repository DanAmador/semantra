import { useEffect, useRef, useState, type ReactNode } from "react";

import { useSettledValue } from "@/shared/hooks/useSettledValue";
import { inertWhen } from "@/shared/lib/dom";
import { cn } from "@/shared/lib/utils";

/**
 * The palette's suggestions under its input: quick
 * start, the list and the footer. It closes by height and opacity, so opening and closing
 * animate, which leaves a closed list in the page. Closed, it is `inert` and `aria-hidden`: a
 * list nobody can see must not sit in the accessibility tree with all its rows (axe
 * `scrollable-region-focusable`, audit L6, #187). Two things keep Tab working:
 *
 * - Focus inside holds it open. The input's blur is what closes it, so without this a Tab from
 *   an empty input to a control in here would land on something that just went out of sight.
 * - It goes out of reach one tick after it closes, not in the same render. That blur comes
 *   before the focus it hands over, and a browser will not move focus into an inert region.
 */
export const CollapsibleSuggestions = ({
  open,
  className,
  children,
}: {
  /** The input is in use, or the palette never collapses (the ⌘K dialog). */
  open: boolean;
  className?: string;
  children: ReactNode;
}) => {
  const regionRef = useRef<HTMLDivElement>(null);
  const [hasFocus, setHasFocus] = useState(false);

  // A focused control that is removed (a quick-start card on Shuffle) fires no blur.
  useEffect(() => {
    const region = regionRef.current;
    if (!hasFocus || !region) return;
    const observer = new MutationObserver(() => {
      if (!region.contains(document.activeElement)) setHasFocus(false);
    });
    observer.observe(region, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [hasFocus]);

  const shown = open || hasFocus;
  const outOfReach = !useSettledValue(shown, 0) && !shown;

  return (
    <div
      ref={regionRef}
      aria-hidden={outOfReach || undefined}
      {...inertWhen(outOfReach)}
      onFocus={() => setHasFocus(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHasFocus(false);
      }}
      className={cn(
        "transition-all duration-300 ease-in-out overflow-hidden flex flex-col",
        shown ? "max-h-[500px] opacity-100 border-t border-slate-900/50" : "max-h-0 opacity-0 pointer-events-none",
        className
      )}
    >
      {children}
    </div>
  );
};
