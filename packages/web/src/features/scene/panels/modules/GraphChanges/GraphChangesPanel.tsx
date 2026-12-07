import { Activity } from "lucide-react";
import { useState, useCallback } from "react";

import {
  useGraphEvents,
  type NodeAttributesUpdatedPayload,
  type EdgeAttributesUpdatedPayload,
} from "@/entities/brain/store";
import {
  BasePanel,
  type FloatingPanelProps,
} from "@/features/scene/panels/shared";
import { PanelEmptyState, ToolbarGroup ,
  Item,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
  ToggleGroup,
  ToggleGroupItem,
} from "@/shared/ui";

interface GraphChange {
  id: string;
  entityType: "node" | "edge";
  key: string;
  changeType: "set" | "remove" | "merge" | "replace" | "update";
  changedAttributes: string[];
  attributeValues: Record<string, unknown>;
  timestamp: number;
}

const MAX_CHANGES = 10;

const formatValue = (value: unknown): string => {
  if (value === undefined) {
    return "removed";
  }
  if (value === null) {
    return "null";
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number") {
    return String(value);
  }
  if (typeof value === "object") {
    try {
      return JSON.stringify(value);
    } catch {
      return "[Object]";
    }
  }
  return String(value);
};

const getChangedAttributes = (
  payload: NodeAttributesUpdatedPayload | EdgeAttributesUpdatedPayload
): { names: string[]; values: Record<string, unknown> } => {
  // Cast to any to access properties that might be missing in the strict type definition
  // but are present in the runtime payload from graphology
  const { type, name, data } = payload as { type?: string; name?: string; data?: unknown };

  if (type === "set") {
    // Single attribute changed - data contains the value
    if (name && data !== undefined) {
      return {
        names: [name],
        values: { [name]: data },
      };
    }
    return { names: name ? [name] : [], values: {} };
  } else if (type === "remove") {
    // Attribute removed - value is undefined
    return {
      names: name ? [name] : [],
      values: name ? { [name]: undefined } : {},
    };
  } else if (type === "merge") {
    // Multiple attributes merged - data is an object with attribute-value pairs
    if (data && typeof data === "object") {
      return {
        names: Object.keys(data),
        values: data as Record<string, unknown>,
      };
    }
    return { names: [], values: {} };
  } else if (type === "replace" || type === "update") {
    // All attributes potentially changed - data contains all attributes
    if (data && typeof data === "object") {
      return {
        names: Object.keys(data),
        values: data as Record<string, unknown>,
      };
    }
    return { names: ["*all attributes*"], values: {} };
  }
  return { names: [], values: {} };
};

const ChangeItem = ({ change }: { change: GraphChange }) => {
  const entityLabel = `${change.entityType}: ${change.key}`;

  const attributeDisplay = change.changedAttributes
    .map((attrName) => {
      const value = change.attributeValues[attrName];
      const formattedValue = formatValue(value);
      return `${attrName}: ${formattedValue}`;
    })
    .join(", ");

  const titleText = attributeDisplay || "unknown attribute";
  const subtitleText = `${change.changeType} • ${entityLabel}`;

  return (
    <Item
      size="sm"
      className="w-full border border-primary/50 bg-primary/10 text-left text-primary shadow-[0_8px_24px_rgba(139,92,246,0.12)] transition hover:border-primary/80 hover:bg-primary/20"
    >
      <div className="flex w-full items-start gap-3">
        <ItemMedia variant="icon">
          <Activity className="h-4 w-4 text-primary" />
        </ItemMedia>
        <ItemContent>
          <ItemTitle className="text-sm font-semibold leading-tight text-primary">
            {titleText}
          </ItemTitle>
          <ItemDescription className="text-xs text-primary/80">
            {subtitleText}
          </ItemDescription>
        </ItemContent>
      </div>
    </Item>
  );
};

export const GraphChangesPanel = ({ panelId: _panelId }: FloatingPanelProps) => {
  const [changes, setChanges] = useState<GraphChange[]>([]);

  const addChange = useCallback(
    (
      entityType: "node" | "edge",
      payload: NodeAttributesUpdatedPayload | EdgeAttributesUpdatedPayload
    ) => {
      const { names, values } = getChangedAttributes(payload);
      const change: GraphChange = {
        id: `${entityType}-${payload.key}-${Date.now()}-${Math.random()}`,
        entityType,
        key: payload.key,
        changeType: payload.type as GraphChange["changeType"],
        changedAttributes: names,
        attributeValues: values,
        timestamp: Date.now(),
      };

      setChanges((prev) => {
        const updated = [change, ...prev];
        return updated.slice(0, MAX_CHANGES);
      });
    },
    []
  );

  const handleNodeAttributesUpdated = useCallback(
    (payload: NodeAttributesUpdatedPayload) => {
      addChange("node", payload);
    },
    [addChange]
  );

  const handleEdgeAttributesUpdated = useCallback(
    (payload: EdgeAttributesUpdatedPayload) => {
      addChange("edge", payload);
    },
    [addChange]
  );

  useGraphEvents({
    nodeAttributesUpdated: handleNodeAttributesUpdated,
    edgeAttributesUpdated: handleEdgeAttributesUpdated,
  });

  const [filter, setFilter] = useState<"all" | "node" | "edge">("all");

  const filteredChanges = changes.filter((change) => {
    if (filter === "all") return true;
    return change.entityType === filter;
  });

  return (
    <BasePanel>
      <div className="flex h-full min-h-0 flex-col gap-2 sm:gap-3">
        <ToolbarGroup className="self-start">
          <ToggleGroup
            type="single"
            value={filter}
            onValueChange={(value) => {
              if (value === "all" || value === "node" || value === "edge") {
                setFilter(value);
              }
            }}
            className="gap-0.5"
          >
            <ToggleGroupItem
              value="all"
              className="h-7 rounded-md px-2 text-xs data-[state=on]:bg-primary/20 data-[state=on]:text-primary"
            >
              All
            </ToggleGroupItem>
            <ToggleGroupItem
              value="node"
              className="h-7 rounded-md px-2 text-xs data-[state=on]:bg-primary/20 data-[state=on]:text-primary"
            >
              Nodes
            </ToggleGroupItem>
            <ToggleGroupItem
              value="edge"
              className="h-7 rounded-md px-2 text-xs data-[state=on]:bg-primary/20 data-[state=on]:text-primary"
            >
              Edges
            </ToggleGroupItem>
          </ToggleGroup>
        </ToolbarGroup>
        <div className="flex-1 min-h-0 overflow-y-auto pr-1">
          {filteredChanges.length === 0 ? (
            <PanelEmptyState
              title={changes.length === 0 ? "No changes detected yet" : "No matching changes"}
              description={
                changes.length === 0
                  ? "Graph mutations will appear here as nodes and edges update."
                  : "Try a different filter to see the recent attribute changes."
              }
              className="py-8"
            />
          ) : (
            <div className="space-y-2 sm:space-y-3">
              {filteredChanges.map((change) => (
                <ChangeItem key={change.id} change={change} />
              ))}
            </div>
          )}
        </div>
      </div>
    </BasePanel>
  );
};
