import { CircleDashed, LayoutGrid } from "lucide-react";
import { useMemo } from "react";

import { ColourNodesSwitch } from "./ColourNodesSwitch";
import { FoldStepper } from "./FoldStepper";

import { groupingFlagHolders, type GroupingQuery } from "@/entities/query/command/groupingCommands";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import type { GroupingFlag } from "@/entities/query/model/grouping";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { cn } from "@/shared/lib/utils";

const SWITCH =
  "inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2 text-caption font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
/** Desktop keeps the 28px switch; a phone gets the 40px touch floor. */
const SWITCH_SIZE = { desktop: "h-7", phone: "h-[40px]" } as const;
const SWITCH_OFF = "border-border bg-card text-muted-foreground hover:text-primary";
const SWITCH_ON = "border-primary bg-primary text-primary-foreground";

const setFlag = (line: GroupingQuery, flag: GroupingFlag, on: boolean) => {
  void runQueryCommand({ family: "grouping", kind: "setFlag", id: line.id, flag, on });
};

/**
 * A Grouping line's switches: Arrange, Outline, the layer stepper (Collapse and Expand) and, while it outlines, Colour nodes. One component
 * wherever they show (the toolbar's Group menu, scene-chrome R27), so the
 * two cannot drift; every change is a query command. A fragment: the caller lays the row out.
 */
export const GroupingSwitches = ({
  line,
  variant = "desktop",
}: {
  line: GroupingQuery;
  variant?: "desktop" | "phone";
}) => {
  const queries = useNamedQueryStore((state) => state.queries);
  const holders = useMemo(() => groupingFlagHolders(queries), [queries]);
  const arranges = holders.arrange?.id === line.id;
  const outlines = holders.outline?.id === line.id;
  return (
    <>
      <button
        type="button"
        aria-pressed={arranges}
        title="Lay the Scene out by these Groups"
        onClick={() => setFlag(line, "arrange", !arranges)}
        className={cn(SWITCH, SWITCH_SIZE[variant], arranges ? SWITCH_ON : SWITCH_OFF)}
      >
        <LayoutGrid aria-hidden className="h-3.5 w-3.5" />
        Arrange
      </button>
      <button
        type="button"
        aria-pressed={outlines}
        title="Draw a territory behind each Group"
        onClick={() => setFlag(line, "outline", !outlines)}
        className={cn(SWITCH, SWITCH_SIZE[variant], outlines ? SWITCH_ON : SWITCH_OFF)}
      >
        <CircleDashed aria-hidden className="h-3.5 w-3.5" />
        Outline
      </button>
      <FoldStepper variant={variant} />
      {outlines ? <ColourNodesSwitch line={line} variant={variant} /> : null}
    </>
  );
};
