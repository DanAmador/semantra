import { MoreHorizontal, type Share2 } from "lucide-react";
import { Fragment, type ReactNode } from "react";

import { foldedTourKeys, type ToolbarItemId } from "./toolbarItems";
import { MORE_ACTIONS_BUTTON_ID, TOOLBAR_ICON_BUTTON_CLASS } from "./toolbarStyles";

import { Button, Popover, PopoverClose, PopoverContent, PopoverTrigger } from "@/shared/ui";

/** A labelled row button for the More actions menu. */
export const COMPACT_ACTION_CLASS = "w-full justify-start gap-2 text-sm text-slate-200";

/**
 * One row of the More actions menu: a ghost button with its icon and words, as the same action is
 * a button on the bar. `closesMenu` wraps it in a `PopoverClose`, for a row that acts on the Scene or
 * opens a Panel or a sheet the open menu would cover or block.
 */
export const CompactAction = ({
  icon: Icon,
  label,
  onClick,
  pressed,
  title,
  disabled,
  closesMenu,
  id,
}: {
  icon: typeof Share2;
  label: string;
  onClick: (event: React.MouseEvent) => void;
  pressed?: boolean;
  title?: string;
  disabled?: boolean;
  closesMenu?: boolean;
  id?: string;
}) => {
  const button = (
    <Button
      variant="ghost"
      size="sm"
      id={id}
      onClick={onClick}
      aria-pressed={pressed}
      title={title}
      disabled={disabled}
      className={COMPACT_ACTION_CLASS}
    >
      <Icon className="h-4 w-4" />
      {label}
    </Button>
  );
  return closesMenu ? <PopoverClose asChild>{button}</PopoverClose> : button;
};

/**
 * The toolbar's overflow (spec R4): a `⋯` icon button, "More actions", before Group, that opens a
 * `Popover` (a dialog, so Escape works over the live Scene, AGENTS.md #202) of labelled rows for
 * what the Scene's width folded off the bar, in `toolbarItems`' order. It renders nothing while
 * `items` is empty. It carries `data-tour-folded` with the anchor keys of what it holds, so a tour
 * beat whose control folded points here (R35).
 */
export const ToolbarOverflow = ({
  items,
  renderRow,
}: {
  items: readonly ToolbarItemId[];
  renderRow: (id: ToolbarItemId) => ReactNode;
}) => {
  if (items.length === 0) return null;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          id={MORE_ACTIONS_BUTTON_ID}
          aria-label="More actions"
          title="More actions"
          data-tour-folded={foldedTourKeys(items)}
          className={TOOLBAR_ICON_BUTTON_CLASS}
        >
          <MoreHorizontal className="h-3.5 w-3.5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={8}
        collisionPadding={12}
        aria-label="More actions"
        className="max-h-[var(--radix-popover-content-available-height)] w-[min(18rem,calc(100vw-1.5rem))] overflow-y-auto border-white/15 bg-slate-900/95 p-1.5 text-slate-100 backdrop-blur-sm"
      >
        <div className="flex flex-col gap-0.5">
          {items.map((id) => (
            <Fragment key={id}>{renderRow(id)}</Fragment>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
};
