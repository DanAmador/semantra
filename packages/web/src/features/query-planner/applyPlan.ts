import { generateUUID } from "@semantra/core";

import type { CompiledPlan } from "./compilePlan";
import type { RankedAnswer } from "./compileRank";

import type { QueryCommand } from "@/entities/query/command/queryCommand";
import { remoteQueryIdFor } from "@/entities/query/command/remoteCommandHandler";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { queryHandleSet } from "@/entities/query/lib/queryHelpers";
import { byId, byQueryResult } from "@/entities/query/model/derivedQuery";
import { uniqueHandle, slugifyHandle, type NamedQuery } from "@/entities/query/model/namedQuery";
import { QUERY_FOLDER_ROLE } from "@/entities/query/model/queryOrigin";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { buildOrderedTimeline } from "@/features/scene/sequence/orderedTimeline";

/**
 * Run a compiled plan: its effect queries under one query folder named after the plan (one row
 * in Scene Queries, one switch, one removal), its Groupings as Grouping lines, its Timelines built
 * and made active. Running only authors queries, so the Scene stays a function of them.
 */

export interface AppliedPlan {
  queries: number;
  timelines: number;
  /** The ids of the effect and remote queries it ran: what they hold is what the plan drew. */
  queryIds: string[];
}

/** The names of a ranking's nodes on the graph, each with its place in the list in front. */
const rankNames = (ranked: RankedAnswer): QueryCommand => ({
  family: "traversal",
  kind: "applyEffect",
  source: byId(ranked.rows.map((row) => row.id)),
  effectors: [],
  action: "label",
  label: "Names, in the answer's order",
  params: { ranked: true },
});

/** A step's commands, and for a ranking the names of what it lists. Last: its nodes are in the Scene by then. */
const commandsOf = (step: CompiledPlan["steps"][number]): QueryCommand[] =>
  step.kind === "commands" && step.ranked?.rows.length ? [...step.commands, rankNames(step.ranked)] : step.commands;

const isEffect = (command: QueryCommand): command is Extract<QueryCommand, { kind: "applyEffect" }> =>
  command.family === "traversal" && command.kind === "applyEffect";

export const applyPlan = async (
  label: string,
  compiled: CompiledPlan,
  context: { sourceId?: string } = {}
): Promise<AppliedPlan> => {
  const effects = compiled.steps.flatMap((step) => (step.kind === "commands" ? commandsOf(step).filter(isEffect) : []));
  const folderId = effects.length > 1 ? `group:${generateUUID()}` : undefined;
  const children: string[] = [];
  const queryIds: string[] = [];
  let timelines = 0;
  let failure: unknown;

  for (const step of compiled.steps) {
    for (const command of commandsOf(step)) {
      if (isEffect(command) && folderId) {
        const id = `query:effect:${generateUUID()}`;
        await runQueryCommand({ ...command, id, parentId: folderId }, context);
        children.push(id);
        queryIds.push(id);
      } else if (isEffect(command)) {
        const id = command.id ?? `query:effect:${generateUUID()}`;
        await runQueryCommand({ ...command, id }, context);
        queryIds.push(id);
      } else if (command.family === "remote") {
        // A source that finds no route throws: the other steps still run, and the reason is said after.
        await runQueryCommand(command, context)
          .then(() => queryIds.push(remoteQueryIdFor(command.proposal)))
          .catch((error: unknown) => {
            failure ??= error;
          });
      } else {
        await runQueryCommand(command, context);
      }
    }
    if (step.kind === "timeline") {
      if (buildOrderedTimeline({ id: `plan-timeline:${generateUUID()}`, ...step.timeline })) timelines += 1;
    }
  }

  if (folderId) {
    const store = useNamedQueryStore.getState();
    const made = children.flatMap((id) => store.queries.filter((query) => query.id === id));
    const folder: NamedQuery = {
      id: folderId,
      handle: uniqueHandle(slugifyHandle(label) || "plan", queryHandleSet(store.queries)),
      label,
      role: QUERY_FOLDER_ROLE,
      origin: "user",
      producer: {
        kind: "compound",
        op: "union",
        children: made.map((child) => ({
          id: `group-ref:${child.id}`,
          handle: `autogen_groupref_${child.id.replace(/[^a-zA-Z0-9]/g, "")}`,
          producer: { kind: "pipeline", source: byQueryResult(child.id), effectors: [] },
          origin: "system",
          transient: true,
        })),
      },
    };
    store.upsert(folder);
  }

  if (failure !== undefined) throw failure instanceof Error ? failure : new Error(String(failure));
  return { queries: effects.length, timelines, queryIds };
};
