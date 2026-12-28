import { MoreHorizontal } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type HTMLAttributes,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";

import { FILTERS_COPY } from "./filtersCopy";

import { isHtmlElement } from "@/shared/lib/dom";
import { cn } from "@/shared/lib/utils";
import { IconButton, Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/shared/ui";

/**
 * The attribute that marks a row's own control (its name button): the one focus goes back to when
 * the row's menu closes after a right-click or a key, which have no button of their own to return to.
 */
export const ROW_MAIN_ATTR = "data-row-main";

interface RowMenuApi {
  /** Closes the menu: an item that is done calls it, a slider or a colour that is still being set does not. */
  close: () => void;
}

const RowMenuContext = createContext<RowMenuApi | null>(null);

export const useRowMenu = (): RowMenuApi => {
  const api = useContext(RowMenuContext);
  if (!api) throw new Error("useRowMenu is used inside a RowMenu.");
  return api;
};

type RowProps = HTMLAttributes<HTMLElement> & Record<`data-${string}`, string | number | undefined>;

/**
 * A row of the Filters card with its menu (scene-chrome R18, R19). The menu is a `Popover`
 * (`role="dialog"`, `aria-label` "<label> options"), anchored to the row. It opens on:
 * - a right-click of the row (the browser's own menu is suppressed),
 * - the ContextMenu key, or Shift+F10, while the row has focus,
 * - the row's ⋯ button, which shows on hover, on focus inside the row, and always on a coarse
 *   pointer, where there is no right-click.
 *
 * Why a Popover and not a Radix `ContextMenu` or `DropdownMenu`: over the live Scene a
 * `role="menu"` is portalled out of every dialog, so the Scene's Escape row takes the key first
 * and clears the Scene's selection with it (AGENTS.md #195, #202); a `role="dialog"` is left the
 * key. The menu also holds sliders, which a menu's keyboard has no room for. Escape closes it and
 * focus goes back to where the menu was opened from: the ⋯ button, or the row's own control.
 *
 * `trigger` is the row's content (its swatch, name, count); `children` is the menu's, and may use
 * `useRowMenu().close`. The row is an `li` unless `as` says `div`; `rowProps` carries the row's
 * own handlers and data attributes.
 */
export const RowMenu = ({
  label,
  trigger,
  children,
  as = "li",
  className,
  style,
  rowProps,
}: {
  /** What the row is, for the menu's name: "human" gives "human options". */
  label: string;
  trigger: ReactNode;
  children: ReactNode;
  as?: "li" | "div";
  className?: string;
  style?: React.CSSProperties;
  rowProps?: RowProps;
}) => {
  const [open, setOpen] = useState(false);
  const rowRef = useRef<HTMLElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const leftByPointerRef = useRef(false);
  const name = FILTERS_COPY.optionsName(label);
  const Row = as as "li";

  const rowMain = (): HTMLElement | null => rowRef.current?.querySelector<HTMLElement>(`[${ROW_MAIN_ATTR}]`) ?? null;

  const openFrom = (opener: HTMLElement | null) => {
    openerRef.current = opener;
    leftByPointerRef.current = false;
    setOpen(true);
  };

  const close = useCallback(() => setOpen(false), []);
  const api = useMemo<RowMenuApi>(() => ({ close }), [close]);

  // An event from a popover the row's own content opens (the swatch's picker) is portalled out of
  // the row's DOM but bubbles through React to it: it is not the row's.
  const isOnRow = (event: { currentTarget: HTMLElement; target: EventTarget }): boolean =>
    event.currentTarget.contains(event.target as Node);

  const onContextMenu = (event: MouseEvent<HTMLElement>) => {
    rowProps?.onContextMenu?.(event);
    if (!isOnRow(event)) return;
    event.preventDefault();
    event.stopPropagation();
    openFrom(rowMain());
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    rowProps?.onKeyDown?.(event);
    if (event.key !== "ContextMenu" && !(event.key === "F10" && event.shiftKey)) return;
    if (!isOnRow(event)) return;
    event.preventDefault();
    event.stopPropagation();
    const active = document.activeElement;
    openFrom(isHtmlElement(active) && rowRef.current?.contains(active) ? active : rowMain());
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <Row
          {...rowProps}
          ref={rowRef as React.Ref<HTMLLIElement>}
          data-row-menu=""
          style={style}
          className={cn("group/row", className)}
          onContextMenu={onContextMenu}
          onKeyDown={onKeyDown}
        >
          {trigger}
          <PopoverTrigger asChild>
            <IconButton
              icon={MoreHorizontal}
              label={name}
              size="xs"
              onClick={(event) => {
                openerRef.current = event.currentTarget;
                leftByPointerRef.current = false;
              }}
              className={cn(
                "opacity-0 transition-opacity focus-visible:opacity-100 data-[state=open]:opacity-100",
                "group-hover/row:opacity-100 group-focus-within/row:opacity-100",
                "[@media(pointer:coarse)]:h-9 [@media(pointer:coarse)]:w-9 [@media(pointer:coarse)]:opacity-100"
              )}
            />
          </PopoverTrigger>
        </Row>
      </PopoverAnchor>
      <PopoverContent
        side="right"
        align="start"
        sideOffset={8}
        collisionPadding={8}
        aria-label={name}
        // Escape and a pick hand focus back to the row (Radix would look for a trigger, and the
        // row's right-click and key have none); a click elsewhere keeps focus where it went.
        onInteractOutside={() => {
          leftByPointerRef.current = true;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (!leftByPointerRef.current) (openerRef.current ?? rowMain())?.focus();
        }}
        className="max-h-[min(var(--radix-popover-content-available-height,480px),480px)] w-64 overflow-y-auto border-slate-700/70 bg-slate-900/95 p-2.5 text-slate-200 shadow-xl backdrop-blur-md"
      >
        <RowMenuContext.Provider value={api}>
          <div className="flex flex-col gap-2.5">{children}</div>
        </RowMenuContext.Provider>
      </PopoverContent>
    </Popover>
  );
};

/** A menu's first line: what it is for, and how many. */
export const RowMenuHeading = ({ name, count }: { name: string; count?: number }) => (
  <div className="flex items-baseline justify-between gap-3 px-0.5">
    <span className="min-w-0 truncate text-xs font-semibold text-slate-100" title={name}>
      {name}
    </span>
    {count !== undefined ? <span className="font-mono text-[10px] text-slate-500">{count}</span> : null}
  </div>
);

/** One action of a menu. It runs, then the menu closes, unless `keepOpen` says the action goes on. */
export const RowMenuItem = ({
  onSelect,
  children,
  keepOpen = false,
  disabled = false,
}: {
  onSelect: (event: MouseEvent<HTMLButtonElement>) => void;
  children: ReactNode;
  keepOpen?: boolean;
  disabled?: boolean;
}) => {
  const { close } = useRowMenu();
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={(event) => {
        onSelect(event);
        if (!keepOpen) close();
      }}
      className="flex w-full items-center rounded-md px-2 py-1 text-left text-xs text-slate-200 transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40"
    >
      {children}
    </button>
  );
};

/** A named run of controls in a menu: Colour, Size. The name is its accessible name too. */
export const RowMenuSection = ({ label, children }: { label: string; children: ReactNode }) => (
  <div role="group" aria-label={label} className="flex flex-col gap-1.5 border-t border-white/10 pt-2.5">
    <span className="px-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">{label}</span>
    {children}
  </div>
);

/** The items of a menu, kept together above the settings. */
export const RowMenuActions = ({ children }: { children: ReactNode }) => (
  <div className="flex flex-col gap-0.5">{children}</div>
);
