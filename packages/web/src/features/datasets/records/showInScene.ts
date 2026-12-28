import { useMemo, useState } from "react";

import { RECORDS_COPY } from "./recordsCopy";
import type { RecordRow } from "./recordsModel";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import { useGraphEvents } from "@/entities/brain/store/useGraphEvents";
import { foldedKinds, groupFoldQueryId, isGroupFolded, openFoldedMembers } from "@/entities/query/command/groupFold";
import { groupingQueries } from "@/entities/query/command/groupingCommands";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { planFor, proposalForPlan, remoteHostForSource } from "@/entities/query/lib/remoteHost";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { LOOKUP_LIMIT_DEFAULT } from "@/entities/query/model/remoteQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { fillMessage } from "@/features/datasets/drawer/datasetsCopy";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { selectEdge, selectNode } from "@/features/interaction/state/selectionActions";
import { groupingMembershipFor } from "@/features/scene/derivation/groupings/activeGroupings";
import { evaluatePipelineCached } from "@/features/scene/derivation/pipelineResolvers";
import { setLineEnabled } from "@/features/scene/query-explorer/registry/queryLineCommands";
import { assertNever } from "@/shared/lib/assertNever";
import { isEntityActive } from "@/shared/lib/graphAttrHelpers";
import { requestAnimationFrame, setTimeout } from "@/shared/lib/timers";
import { useCoalescedCallback } from "@/shared/lib/useCoalescedCallback";

/**
 * "Show in the Scene" for a row of a Dataset's table (#202): select what the row is, and frame it.
 * Both go the way the Scene's own gestures go, so nothing here sets selection or camera state by
 * hand. A node is selected as a click on it selects it (`selectNode`, which stamps the selection
 * Query) and framed as a double click frames it (the `cameraFocus` intent, `CameraFocusHandler`).
 * A link is selected with both its ends and framed on them, as the link's own menu does
 * (`EdgeMenu`: "Select both ends", "Frame both ends").
 *
 * What the row is may not be in view. A node folded into its Group has the Group opened first,
 * through the Grouping's own fold Query (`openFoldedMembers`); a node whose Dataset is hidden has
 * the Dataset shown first, through its load Query, as its eye in the drawer does. A node not in the
 * Scene at all (a big Dataset opens on its top level, #263) is brought in, as a search hit brings
 * one: a lookup of it alone. A node another Query hides stays hidden: the row names that Query instead.
 */

/** One Group to open for the row to come into view: a Grouping line and the members of the Group. */
export interface GroupToOpen {
  groupingId: string;
  memberIds: readonly string[];
  /** The Group's name, when the Grouping has one for it. */
  group: string | null;
}

/** Whether the Scene shows what a row is, and if not, why. */
export type RowSceneStatus =
  | { kind: "shown" }
  | { kind: "folded"; groups: readonly GroupToOpen[] }
  | { kind: "datasetHidden"; loadQueryId: string }
  | { kind: "hiddenBy"; query: string }
  /** A node not drawn at all (a big Dataset opens on its top level, #263): showing it brings it in. */
  | { kind: "notDrawn" }
  | { kind: "absent" };

interface SceneState {
  brain: GraphologyBrain;
  queries: readonly NamedQuery[];
}

const current = (): SceneState => ({
  brain: useGraphStore.getState().brain,
  queries: useNamedQueryStore.getState().queries,
});

/** The Dataset's load Query, the one its eye in the drawer switches. */
const loadQueryOf = (queries: readonly NamedQuery[], sourceId: string): NamedQuery | undefined =>
  queries.find(
    (query) =>
      query.producer.kind === "remote" &&
      query.producer.plan.sourceId === sourceId &&
      query.producer.plan.operation.kind === "load" &&
      query.producer.plan.operation.within === undefined,
  );

/** The Group a folded node sits in, from the Grouping line that folds its kind. */
const foldHolding = (nodeId: string, kind: string, { brain, queries }: SceneState): GroupToOpen | null => {
  for (const grouping of groupingQueries(queries)) {
    const fold = queries.find((query) => query.id === groupFoldQueryId(grouping.id));
    if (!fold || !foldedKinds([fold]).has(kind) || !isGroupFolded([fold], grouping.id, [nodeId])) continue;
    const { membership } = groupingMembershipFor(brain, {
      keys: grouping.producer.keys,
      ...(grouping.producer.scope ? { scope: grouping.producer.scope } : {}),
    });
    // Its innermost Group, as the Scene opens a Group: every node whose path runs through it.
    const groupId = membership.membership.get(nodeId)?.at(-1);
    if (groupId === undefined) return { groupingId: grouping.id, memberIds: [nodeId], group: null };
    const memberIds: string[] = [];
    for (const [memberId, path] of membership.membership) if (path.includes(groupId)) memberIds.push(memberId);
    const group = membership.groups.find((entry) => entry.id === groupId)?.label ?? null;
    return { groupingId: grouping.id, memberIds, group };
  }
  return null;
};

/** The first of the person's hide Queries whose nodes include this one; a fold is not one. */
const hideQueryHolding = (nodeId: string, { brain, queries }: SceneState): NamedQuery | null => {
  for (const query of queries) {
    if (query.enabled === false || query.action !== "hide" || query.target === "edges") continue;
    if (query.producer.kind !== "pipeline" || foldedKinds([query]).size > 0) continue;
    if (evaluatePipelineCached(brain, query.producer.source, query.producer.effectors).nodes.has(nodeId)) return query;
  }
  return null;
};

const nodeStatus = (nodeId: string, sourceId: string, scene: SceneState): RowSceneStatus => {
  const attributes = scene.brain.graph.getNodeAttributes(nodeId);
  if (!attributes) {
    const load = loadQueryOf(scene.queries, sourceId);
    return load && load.enabled === false ? { kind: "datasetHidden", loadQueryId: load.id } : { kind: "notDrawn" };
  }
  if (isEntityActive(attributes as unknown as Record<string, unknown>)) return { kind: "shown" };
  const fold = foldHolding(nodeId, attributes.type ?? "", scene);
  if (fold) return { kind: "folded", groups: [fold] };
  const hide = hideQueryHolding(nodeId, scene);
  return hide ? { kind: "hiddenBy", query: hide.label || hide.handle } : { kind: "absent" };
};

/** Which comes first when a link's two ends differ: what can be acted on, then what can be named. */
const STATUS_RANK: Record<RowSceneStatus["kind"], number> = {
  datasetHidden: 0,
  hiddenBy: 1,
  absent: 2,
  notDrawn: 2,
  folded: 3,
  shown: 4,
};

/**
 * Whether the Scene shows what the row is, right now: its node, or its link with both ends. If
 * not, why: folded into a Group, its Dataset hidden, a Query hiding it, or nothing the table can
 * name. A link is as shown as its less shown end.
 */
export const rowSceneStatus = (row: RecordRow, sourceId: string, scene: SceneState = current()): RowSceneStatus => {
  if (!row.ends) return nodeStatus(row.id, sourceId, scene);
  const ends = [nodeStatus(row.ends.from.id, sourceId, scene), nodeStatus(row.ends.to.id, sourceId, scene)];
  const worst = [...ends].sort((a, b) => STATUS_RANK[a.kind] - STATUS_RANK[b.kind])[0];
  // A lookup brings a node, never the link between two: a link with an end not drawn is not in the Scene.
  if (worst.kind === "notDrawn") return { kind: "absent" };
  if (worst.kind === "folded") {
    return { kind: "folded", groups: ends.flatMap((end) => (end.kind === "folded" ? end.groups : [])) };
  }
  if (worst.kind === "shown" && !scene.brain.graph.hasEdge(row.id)) return { kind: "absent" };
  return worst;
};

/**
 * The row's status, kept up with the Scene: read again when a node comes, goes, is shown or is
 * hidden (one read a frame), and when the Queries change. Null while there is no row.
 */
export const useRowSceneStatus = (row: RecordRow | undefined, sourceId: string): RowSceneStatus | null => {
  const brain = useGraphStore((state) => state.brain);
  const queries = useNamedQueryStore((state) => state.queries);
  const [revision, setRevision] = useState(0);
  const bump = useCoalescedCallback(() => setRevision((value) => value + 1));
  useGraphEvents(row ? { structuralChange: bump } : {});
  return useMemo(
    () => (row ? rowSceneStatus(row, sourceId, { brain, queries }) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `revision` stands for the graph's contents: `brain.graph` is one object that changes in place
    [row, sourceId, brain, queries, revision],
  );
};

/** What "Show in the Scene" came to: shown, or why not, in words for the pane. */
export type ShowOutcome = { shown: true } | { shown: false; why: string };

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") requestAnimationFrame(() => resolve());
    else setTimeout(resolve, 16);
  });

/** Waits, a frame at a time, for `test` to hold; false once `ms` have gone by, or once it is `abandoned`. */
const until = async (test: () => boolean, ms: number, abandoned: () => boolean): Promise<boolean> => {
  const end = Date.now() + ms;
  while (!test()) {
    if (Date.now() > end || abandoned()) return false;
    await nextFrame();
  }
  return true;
};

export interface ShowOptions {
  /**
   * Whether whoever asked has gone meanwhile (a page that sent the row to the Scene, and the person
   * went back to it): checked while a Group opens or a Dataset loads, and before anything is
   * selected, so nothing is selected or framed in a Scene nobody is looking at.
   */
  abandoned?: () => boolean;
}

/** How long a Group opening, a Dataset loading, or a node brought in may take to put the row in view. */
const ARRIVAL_MS = { folded: 2000, datasetHidden: 10000, notDrawn: 10000 } as const;

/**
 * Brings a node row's node into the Scene from its Dataset (#263): one lookup of it alone, through the
 * single lever, as picking a search hit does. False when the Dataset cannot be asked.
 */
const bringIn = async (row: RecordRow, sourceId: string): Promise<boolean> => {
  const source = useSceneDataSourceStore.getState().attachedSources.get(sourceId);
  const host = source ? remoteHostForSource(source, "lookup") : null;
  if (!host) return false;
  const plan = planFor(host, {
    kind: "lookup",
    entity: { id: row.id, label: row.name },
    depth: 0,
    direction: "both",
    limit: LOOKUP_LIMIT_DEFAULT,
  });
  await runQueryCommand(
    { family: "remote", proposal: proposalForPlan(plan, `Bring ${row.name} into the Scene from ${host.sourceName}.`) },
    { sourceId },
  );
  return true;
};

const rowName = (row: RecordRow): string => (row.ends ? `${row.ends.from.name}, ${row.ends.to.name}` : row.name);

const selectAndFrame = (row: RecordRow): void => {
  const { dispatchIntent } = useInteractionHubStore.getState();
  if (row.ends) {
    const ends = [row.ends.from.id, row.ends.to.id];
    selectNode(ends, "replace");
    selectEdge(row.id, "replace");
    dispatchIntent({ type: "cameraFocus", mode: "manual", target: { type: "nodes", ids: ends } });
    return;
  }
  selectNode(row.id, "replace");
  dispatchIntent({ type: "cameraFocus", mode: "manual", target: { type: "node", id: row.id } });
};

/**
 * Selects the row's node, or its link with both ends, and frames it; first opening the Group it is
 * folded into, or showing its hidden Dataset, and waiting for it to come into view. A row another
 * Query hides, or that is not in the Scene for a reason the table cannot act on, is not shown, and
 * the outcome says why.
 */
export const showRowInScene = async (row: RecordRow, sourceId: string, options: ShowOptions = {}): Promise<ShowOutcome> => {
  const abandoned = options.abandoned ?? (() => false);
  const status = rowSceneStatus(row, sourceId);
  const inView = () => rowSceneStatus(row, sourceId).kind === "shown";
  switch (status.kind) {
    case "shown":
      break;
    case "folded":
      for (const group of status.groups) openFoldedMembers(group.groupingId, group.memberIds);
      if (!(await until(inView, ARRIVAL_MS.folded, abandoned))) {
        return { shown: false, why: fillMessage(RECORDS_COPY.noticeStillHidden, { name: rowName(row) }) };
      }
      break;
    case "datasetHidden": {
      const load = useNamedQueryStore.getState().queries.find((query) => query.id === status.loadQueryId);
      if (load) setLineEnabled(load, true);
      if (!(await until(inView, ARRIVAL_MS.datasetHidden, abandoned))) {
        return { shown: false, why: fillMessage(RECORDS_COPY.noticeStillHidden, { name: rowName(row) }) };
      }
      break;
    }
    case "hiddenBy":
      return { shown: false, why: fillMessage(RECORDS_COPY.noticeHiddenBy, { name: rowName(row), query: status.query }) };
    case "notDrawn": {
      const notInScene = { shown: false as const, why: fillMessage(RECORDS_COPY.noticeNotInScene, { name: rowName(row) }) };
      try {
        if (!(await bringIn(row, sourceId))) return notInScene;
      } catch {
        return notInScene;
      }
      if (!(await until(inView, ARRIVAL_MS.notDrawn, abandoned))) {
        return { shown: false, why: fillMessage(RECORDS_COPY.noticeStillHidden, { name: rowName(row) }) };
      }
      break;
    }
    case "absent":
      return { shown: false, why: fillMessage(RECORDS_COPY.noticeNotInScene, { name: rowName(row) }) };
    default:
      return assertNever(status);
  }
  if (abandoned()) return { shown: false, why: fillMessage(RECORDS_COPY.noticeStillHidden, { name: rowName(row) }) };
  selectAndFrame(row);
  return { shown: true };
};
