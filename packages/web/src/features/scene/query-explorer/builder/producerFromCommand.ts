import type { QueryCommand } from "@/entities/query/command/queryCommand";
import type { Producer } from "@/entities/query/model/namedQuery";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";

/** Maps a composer-authored {@link QueryCommand} to a NamedQuery {@link Producer}; a sub-query has no appearance action, so only `source` + `effectors` define the pipeline. Edit/shortcut commands yield `null`. */
const producerFromCommand = (command: QueryCommand): Producer | null => {
  if (command.family === "traversal") {
    if (command.kind === "applyEffect") {
      if (command.producer) {
        return command.producer;
      }
      return {
        kind: "pipeline",
        source: command.source!,
        effectors: command.effectors!,
      };
    }
    return null;
  }

  if (command.family === "remote") {
    return { kind: "remote", plan: command.proposal.plan };
  }

  if (command.kind === "load" && command.target.scope === "source") {
    const { sourceId, sourceName } = command.target;
    const connectorId = useSceneDataSourceStore.getState().attachedSources.get(sourceId)?.connectorId;
    if (!connectorId) return null;
    return {
      kind: "remote",
      plan: {
        kind: "remote",
        connectorId,
        sourceId,
        sourceName,
        operation: { kind: "load" },
      },
    };
  }

  return null;
};

/** First producer derivable from a command list (composer runs usually emit one). */
export const producerFromCommands = (
  commands: QueryCommand[]
): Producer | null => {
  for (const command of commands) {
    const producer = producerFromCommand(command);
    if (producer) return producer;
  }
  return null;
};
