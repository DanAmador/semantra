import { Command as Cmdk } from "cmdk";
import * as React from "react";

import { cn } from "@/shared/lib/utils";

const Command = React.forwardRef<
  React.ElementRef<typeof Cmdk>,
  React.ComponentPropsWithoutRef<typeof Cmdk>
>(({ className, ...props }, ref) => (
  <Cmdk
    ref={ref}
    className={cn(
      "flex h-full w-full flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-950/95 text-slate-100 shadow-xl",
      className
    )}
    {...props}
  />
));
Command.displayName = "Command";

type CommandInputProps = React.ComponentPropsWithoutRef<typeof Cmdk.Input>;

const CommandInput = React.forwardRef<
  React.ElementRef<typeof Cmdk.Input>,
  CommandInputProps
>(({ className, ...props }, ref) => (
  <Cmdk.Input
    ref={ref}
    className={cn(
      "flex h-9 w-full rounded-md border border-slate-800 bg-slate-900/70 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 outline-none focus-visible:ring-2 focus-visible:ring-ring",
      className
    )}
    {...props}
  />
));
CommandInput.displayName = "CommandInput";

const CommandList = React.forwardRef<
  React.ElementRef<typeof Cmdk.List>,
  React.ComponentPropsWithoutRef<typeof Cmdk.List>
>(({ className, tabIndex, ...props }, ref) => {
  // cmdk writes its own `tabIndex={-1}` after the props it is given, so a caller's never reached
  // the element. A list that scrolls has to take Tab (axe `scrollable-region-focusable`, #187), so
  // a `tabIndex` passed here goes on the element itself; React leaves it, as cmdk's prop never
  // changes. With the list focused, cmdk's own arrows and Enter act on the highlighted row.
  const setList = React.useCallback(
    (list: HTMLDivElement | null) => {
      if (list && tabIndex !== undefined) list.tabIndex = tabIndex;
      if (typeof ref === "function") ref(list);
      else if (ref) ref.current = list;
    },
    [ref, tabIndex]
  );
  return (
    <Cmdk.List
      ref={setList}
      className={cn("max-h-[320px] overflow-y-auto p-1", className)}
      {...props}
    />
  );
});
CommandList.displayName = "CommandList";

const CommandEmpty = React.forwardRef<
  React.ElementRef<typeof Cmdk.Empty>,
  React.ComponentPropsWithoutRef<typeof Cmdk.Empty>
>(({ className, ...props }, ref) => (
  <Cmdk.Empty
    ref={ref}
    className={cn("px-3 py-6 text-center text-xs text-slate-500", className)}
    {...props}
  />
));
CommandEmpty.displayName = "CommandEmpty";

type CommandGroupProps = React.ComponentPropsWithoutRef<typeof Cmdk.Group>;

const CommandGroup = React.forwardRef<
  React.ElementRef<typeof Cmdk.Group>,
  CommandGroupProps
>(({ className, heading, children, ...props }, ref) => (
  <Cmdk.Group
    ref={ref}
    heading={heading}
    className={cn(
      "space-y-1 px-1 py-1.5 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:text-[10px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-[0.2em] [&_[cmdk-group-heading]]:text-slate-500",
      className
    )}
    {...props}
  >
    {children}
  </Cmdk.Group>
));
CommandGroup.displayName = "CommandGroup";

const CommandSeparator = React.forwardRef<
  React.ElementRef<typeof Cmdk.Separator>,
  React.ComponentPropsWithoutRef<typeof Cmdk.Separator>
>(({ className, ...props }, ref) => (
  <Cmdk.Separator
    ref={ref}
    className={cn("mx-2 h-px bg-slate-800/80", className)}
    {...props}
  />
));
CommandSeparator.displayName = "CommandSeparator";

const CommandItem = React.forwardRef<
  React.ElementRef<typeof Cmdk.Item>,
  React.ComponentPropsWithoutRef<typeof Cmdk.Item>
>(({ className, ...props }, ref) => (
  <Cmdk.Item
    ref={ref}
    className={cn(
      "flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm transition hover:bg-slate-800/80 focus:bg-slate-800/80 focus:outline-none data-[selected=true]:bg-slate-800/80 data-[selected=true]:text-slate-100 data-[disabled=true]:opacity-50 data-[disabled=true]:pointer-events-none",
      className
    )}
    {...props}
  />
));
CommandItem.displayName = "CommandItem";

export {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
};
