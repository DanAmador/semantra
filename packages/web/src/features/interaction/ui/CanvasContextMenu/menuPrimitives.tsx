import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";

import { cn } from "@/shared/lib/utils";

const menuItemClass =
  "relative flex w-full cursor-default select-none items-center rounded-sm px-2 py-1.5 text-sm outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground disabled:pointer-events-none disabled:opacity-50";

const menuSeparatorClass = "-mx-1 my-1 h-px bg-border";

interface MenuItemProps {
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void;
  children: React.ReactNode;
  className?: string;
  disabled?: boolean;
  /** The key that does the same (#148: 17 shortcuts, and no menu row showed one). */
  shortcut?: string;
  /** The pointer gesture that does the same ("⇧ Click"): shown like a key, but not a key shortcut. */
  hint?: string;
  title?: string;
}

export const MenuItem = ({ onClick, children, className, disabled, shortcut, hint, title }: MenuItemProps) => {
  const shown = shortcut ?? hint;
  return (
    <button
      type="button"
      role="menuitem"
      className={cn(menuItemClass, shown && "gap-4", className)}
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-keyshortcuts={shortcut}
    >
      {shown ? (
        <>
          <span data-menu-label="">{children}</span>
          <kbd aria-hidden="true" className="ml-auto whitespace-nowrap font-mono text-[11px] text-slate-500">
            {shown}
          </kbd>
        </>
      ) : (
        children
      )}
    </button>
  );
};

export const MenuSeparator = () => <div className={menuSeparatorClass} />;

interface MenuHeaderProps {
  children: React.ReactNode;
}

const menuHeaderClass =
  "max-w-[11rem] truncate px-2 py-1.5 text-xs font-medium text-slate-400";

/**
 * Non-interactive label row at the top of a menu (K2, M5 audit finding: the
 * node menu didn't say which node it was for). Truncated with an ellipsis at
 * roughly the menu's own width, so a long label never grows the menu wider
 * than its items; never a `role="menuitem"`, so it's skipped by both the
 * portal's auto-focus-first-item and its arrow-key roving focus.
 */
export const MenuHeader = ({ children }: MenuHeaderProps) => (
  <div className={menuHeaderClass} title={typeof children === "string" ? children : undefined}>
    {children}
  </div>
);

interface SubMenuProps {
  label: string;
  children: React.ReactNode;
}

/** Room kept between a submenu and the window's edge, in px. */
const EDGE_GAP = 8;

/**
 * A row that opens a submenu beside it: on hover, or from the keyboard (Enter, Space or → opens
 * it on its first item, ← goes back). It opens to the right unless that would run past the
 * window's edge (#148: the Add submenu ran 57 px off it), then to the left, and moves up to fit.
 */
export const SubMenu = ({ label, children }: SubMenuProps) => {
  const [open, setOpen] = useState(false);
  const [placement, setPlacement] = useState<{ left: boolean; shiftUp: number }>({ left: false, shiftUp: 0 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const focusFirst = useRef(false);

  useLayoutEffect(() => {
    if (!open) {
      setPlacement({ left: false, shiftUp: 0 });
      return;
    }
    const panel = panelRef.current;
    const trigger = triggerRef.current;
    if (!panel || !trigger) return;
    const row = trigger.getBoundingClientRect();
    const { width, height } = panel.getBoundingClientRect();
    const left = row.right + width > window.innerWidth - EDGE_GAP && row.left - width >= EDGE_GAP;
    const shiftUp = Math.max(0, row.top + height - (window.innerHeight - EDGE_GAP));
    setPlacement({ left, shiftUp: Math.min(shiftUp, Math.max(0, row.top - EDGE_GAP)) });
    if (focusFirst.current) {
      focusFirst.current = false;
      panel.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    }
  }, [open]);

  const openFromKeyboard = () => {
    focusFirst.current = true;
    setOpen(true);
  };

  const onTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowRight" || event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openFromKeyboard();
    }
  };

  const onPanelKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft") return;
    event.preventDefault();
    event.stopPropagation();
    setOpen(false);
    triggerRef.current?.focus();
  };

  return (
    <div
      className="relative"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        ref={triggerRef}
        type="button"
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={open}
        className={cn(menuItemClass, "justify-between gap-2")}
        onClick={() => (open ? setOpen(false) : openFromKeyboard())}
        onKeyDown={onTriggerKeyDown}
      >
        {label}
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m9 18 6-6-6-6" />
        </svg>
      </button>
      {open && (
        <div
          ref={panelRef}
          role="menu"
          aria-label={label}
          data-placement={placement.left ? "left" : "right"}
          onKeyDown={onPanelKeyDown}
          style={placement.shiftUp > 0 ? { top: -placement.shiftUp } : undefined}
          className={cn(
            "absolute top-0 z-50 min-w-[8rem] overflow-hidden rounded-md border bg-slate-950 p-1 text-popover-foreground shadow-md",
            placement.left ? "right-[calc(100%-2px)]" : "left-[calc(100%-2px)]",
          )}
        >
          {children}
        </div>
      )}
    </div>
  );
};
