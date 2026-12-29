import type { DigestGrouping } from "@semantra/core/api";

import type { PlanCompileContext } from "./compilePlan";
import { sceneRankSource } from "./compileRank";
import type { PlannerScene } from "./sceneDigest";

import { useGraphStore } from "@/entities/brain/store";
import type { QueryTextContext } from "@/entities/query/command/text/queryTextTypes";
import { resolveRemoteHost } from "@/entities/query/lib/remoteHost";
import { isUserQuery } from "@/entities/query/model/queryOrigin";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";
import { groupingGraphInputOf } from "@/features/scene/derivation/groupings/brainGroupingInput";

/**
 * The Scene as the planner reads it, once per request: the brain's nodes and links (one pass),
 * the palette's context for the selection, the attached Datasets and the shown Groups, and the
 * query and Timeline stores. Never read while typing.
 */
export const readPlannerScene = (
  context: QueryTextContext
): { scene: PlannerScene; compileContext: PlanCompileContext } => {
  const input = groupingGraphInputOf(useGraphStore.getState().brain);
  const queries = useNamedQueryStore.getState().queries;

  const groupings = new Map<string, DigestGrouping>();
  for (const group of context.groups ?? []) {
    let grouping = groupings.get(group.groupingQueryId);
    if (!grouping) {
      const line = queries.find((query) => query.id === group.groupingQueryId);
      grouping = { id: group.groupingQueryId, label: line?.label ?? line?.handle ?? "Grouping", groups: [] };
      groupings.set(group.groupingQueryId, grouping);
    }
    grouping.groups.push({ id: group.groupId, name: group.name, count: group.memberIds.length });
  }

  const scene: PlannerScene = {
    nodes: input.nodes,
    edgeTypes: input.links.map((link) => link.type),
    datasets: (context.dataSources ?? [])
      .filter((source) => source.attached)
      .map((source) => ({ id: source.sourceId, name: source.sourceName })),
    groupings: [...groupings.values()],
    queries: queries.filter(isUserQuery).map((query) => ({
      handle: query.handle,
      label: query.label ?? query.handle,
      action: query.action ?? query.producer.kind,
      enabled: query.enabled !== false,
    })),
    timelines: useSequenceStore.getState().sequences.map((sequence) => ({
      id: sequence.id,
      title: sequence.title,
      blocks: sequence.blocks.length,
    })),
    selected: context.selectedNodeIds.length,
  };

  // The host the typed `path A to B` asks: the palette's source when it finds paths.
  const pathHost = resolveRemoteHost(context.dataSources ?? [], "path", { activeSourceId: context.activeSourceId });
  const whole = pathHost?.connector.rankSource?.(pathHost.sourceId);
  const drawnKinds = new Set(input.nodes.map((node) => node.type));
  const undrawnKinds = whole?.kinds.filter((kind) => !drawnKinds.has(kind)) ?? [];
  if (undrawnKinds.length > 0) scene.undrawnKinds = undrawnKinds;

  const fields = new Set<string>(["label"]);
  for (const node of input.nodes) for (const key of Object.keys(node.properties ?? {})) fields.add(key);

  return {
    scene,
    compileContext: {
      nodes: input.nodes,
      kinds: context.knownKinds,
      fields: [...fields],
      relations: context.knownEdgeTypes ?? [],
      selectedNodeIds: context.selectedNodeIds,
      groups: context.groups ?? [],
      ...(context.sceneRoute ? { sceneRoute: context.sceneRoute } : {}),
      pathHost,
      rankSources: [...(whole && pathHost ? [{ ...whole, host: pathHost }] : []), sceneRankSource(input.nodes, input.links)],
    },
  };
};
