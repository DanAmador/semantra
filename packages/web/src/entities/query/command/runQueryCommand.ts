import { handleGroupingCommand } from "./groupingCommands";
import type {
  QueryCommand,
  QueryCommandContext,
} from "./queryCommand";
import { handleRemoteCommand } from "./remoteCommandHandler";
import { handleStructuralCommand } from "./structuralCommandHandler";
import { handleTraversalCommand } from "./traversalCommandHandler";

import { groupSceneByMeaning } from "@/features/scene/query-explorer/noteGroupsDoor";
import { useSessionQueryActivityStore } from "@/shared/store/sessionQueryActivityStore";

/**
 * Single dispatcher for every authored/edited query. The palette and the Query
 * Explorer both construct `QueryCommand`s and route them here so there is one
 * mutation path.
 */
export const runQueryCommand = async (
  cmd: QueryCommand,
  ctx: QueryCommandContext = {}
): Promise<void> => {
  // PG1: every run, whichever chrome started it, marks the session as
  // "has run a query" so the quick-start rail's gate can retire. Set first
  // (synchronously, before any branch/await) so it can't be skipped by an
  // early return or a rejected proposal below.
  useSessionQueryActivityStore.getState().markQueryRun();
  if (cmd.family === "remote") {
    await handleRemoteCommand(cmd, ctx);
    return;
  }
  if (cmd.family === "structural") {
    await handleStructuralCommand(cmd, ctx);
    return;
  }
  if (cmd.family === "grouping") {
    if (cmd.kind === "byMeaning") await groupSceneByMeaning();
    else handleGroupingCommand(cmd);
    return;
  }
  await handleTraversalCommand(cmd);
};
