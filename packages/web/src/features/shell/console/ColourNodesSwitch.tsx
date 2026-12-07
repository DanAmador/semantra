import { useId } from "react";

import type { GroupingQuery } from "@/entities/query/command/groupingCommands";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { paintsNodes } from "@/entities/query/model/grouping";
import { cn } from "@/shared/lib/utils";
import { Switch } from "@/shared/ui/primitives/switch";

/**
 * The Legend's "Colour nodes" switch: whether a node in one of the line's Groups is drawn in its
 * Group's colour (`GroupingProducer.paintNodes`, on by default for a Grouping by query lines).
 * The territories keep their colours either way. Runs `setPaintNodes` through `runQueryCommand`.
 */
export const ColourNodesSwitch = ({
  line,
  variant = "desktop",
}: {
  line: GroupingQuery;
  variant?: "desktop" | "phone";
}) => {
  const on = paintsNodes(line.producer);
  const id = useId();
  return (
    <label
      htmlFor={id}
      title="Draw each node in the colour of its Group"
      className={cn(
        "inline-flex shrink-0 cursor-pointer items-center gap-1.5 text-caption font-medium text-muted-foreground",
        variant === "phone" ? "min-h-[40px]" : "h-7"
      )}
    >
      <Switch
        id={id}
        checked={on}
        onCheckedChange={(next) => {
          void runQueryCommand({ family: "grouping", kind: "setPaintNodes", id: line.id, on: next });
        }}
      />
      Colour nodes
    </label>
  );
};
