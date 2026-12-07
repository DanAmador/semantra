import type { ReactNode } from "react";

import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/shared/ui";

/** What the list shows of a Panel; the dock's `PanelDefinition` fits it. */
interface MenuPanel {
  id: string;
  label: string;
  description?: string;
}

interface PanelContextMenuProps<Id extends string> {
  children: ReactNode;
  /** The offered Panels and their open state; the dock gives them (`usePanelsMenu`), so the Panels do not import it. */
  menu: {
    panels: (MenuPanel & { id: Id })[];
    isOpen: (id: Id) => boolean;
    toggle: (id: Id) => void;
  };
}

/** The Scene's right-click Panel list (spec R21): the same offered Panels as the View menu. */
export const PanelContextMenu = <Id extends string>({ children, menu }: PanelContextMenuProps<Id>) => {
  const { panels, isOpen, toggle } = menu;

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent className="w-64">
        <ContextMenuLabel className="text-xs uppercase tracking-[0.3em] text-muted-foreground">
          Panels
        </ContextMenuLabel>
        <ContextMenuSeparator />
        {panels.map((panel) => (
          <ContextMenuCheckboxItem
            key={panel.id}
            checked={isOpen(panel.id)}
            onCheckedChange={() => toggle(panel.id)}
            className="flex flex-col gap-0.5"
          >
            <span className="text-sm font-medium text-foreground">
              {panel.label}
            </span>
            {panel.description ? (
              <span className="text-xs text-muted-foreground">
                {panel.description}
              </span>
            ) : null}
          </ContextMenuCheckboxItem>
        ))}
      </ContextMenuContent>
    </ContextMenu>
  );
};
