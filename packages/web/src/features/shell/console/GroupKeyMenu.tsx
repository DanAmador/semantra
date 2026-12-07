import { useState, type ReactNode } from "react";

import { fingerPointing, GroupKeyPicker } from "./GroupKeyPicker";

import type { GroupingKey, GroupingSpec } from "@/entities/query/model/grouping";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui";

/**
 * One key word's menu on the Grouping line (#129): a search over every key the data offers, with
 * the top 3 and Communities up front (`GroupKeyPicker`, #038).
 */
export const GroupKeyMenu = ({
  spec,
  slot,
  title,
  trigger,
  triggerLabel,
  triggerClassName,
  onPick,
}: {
  /** The line's spec, so each choice's count is the Grouping it would make. */
  spec: GroupingSpec;
  /** Which key the menu sets; `spec.keys.length` adds a nesting level. */
  slot: number;
  /** The menu's name ("Group by", "Then by"). */
  title: string;
  trigger: ReactNode;
  triggerLabel: string;
  triggerClassName?: string;
  onPick: (key: GroupingKey) => void;
}) => {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={triggerLabel}
          aria-haspopup="menu"
          className={triggerClassName}
        >
          {trigger}
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={6}
        className="w-auto min-w-[16rem] max-w-[22rem] rounded-xl border-primary/10 bg-card/95 p-1.5 shadow-lg backdrop-blur-md"
        // Esc closes this menu only; without this it would also reach what holds the menu.
        onKeyDown={(event) => {
          if (event.key === "Escape") event.stopPropagation();
        }}
        // Under a finger the search field is not focused for you: its keyboard would cover the keys.
        onOpenAutoFocus={(event) => {
          if (fingerPointing()) event.preventDefault();
        }}
      >
        {open ? (
          <GroupKeyPicker
            spec={spec}
            slot={slot}
            title={title}
            onPick={(key) => {
              setOpen(false);
              onPick(key);
            }}
          />
        ) : null}
      </PopoverContent>
    </Popover>
  );
};
