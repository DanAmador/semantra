import { ListOrdered } from "lucide-react";
import { useState } from "react";

import { useToolbarFit } from "./toolbarFit";
import { TOOLBAR_BUTTON_CLASS, TOOLBAR_ICON_BUTTON_CLASS, TOOLBAR_PRESSED_CLASS } from "./toolbarStyles";

import { activeSequenceOf, useSequenceStore } from "@/entities/query/store/sequenceStore";
import { ORDER_BY_COPY, OrderByPicker } from "@/features/scene/sequence/OrderByPicker";
import { useSceneFit } from "@/features/shell/zones/sceneFit";
import { cn } from "@/shared/lib/utils";
import { Button, Popover, PopoverContent, PopoverTrigger } from "@/shared/ui";

/**
 * The toolbar's Order by control, beside Group: its menu is the field picker (`OrderByPicker`), and a
 * pick makes the ordered Timeline the palette's `order by` makes. Pressed while the active Timeline
 * is ordered by a field. Like Group, it never folds into the overflow; the word shows from `labels`.
 */
export const OrderControl = () => {
  const [open, setOpen] = useState(false);
  const fit = useToolbarFit();
  const { labels } = useSceneFit();
  const field = useSequenceStore((state) => activeSequenceOf(state)?.order?.orderBy);
  const label = field ? `${ORDER_BY_COPY.button} · ${field}` : ORDER_BY_COPY.button;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-pressed={field !== undefined}
          aria-haspopup="dialog"
          aria-label={ORDER_BY_COPY.button}
          title="Make a Timeline with a step for each value of a field"
          className={cn(
            labels ? cn(TOOLBAR_BUTTON_CLASS, "gap-1.5 px-2") : TOOLBAR_ICON_BUTTON_CLASS,
            field !== undefined && TOOLBAR_PRESSED_CLASS
          )}
        >
          <ListOrdered className="h-3.5 w-3.5" />
          <span className={fit.labelClass}>{label}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={8}
        aria-label="Order by options"
        className="w-72 border-white/15 bg-slate-900/95 p-1 text-slate-100 backdrop-blur-sm"
      >
        <OrderByPicker onDone={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
};
