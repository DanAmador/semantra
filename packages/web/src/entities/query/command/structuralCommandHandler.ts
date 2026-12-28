import { toast } from "sonner";

import { tiedSourcesOf } from "./beforeDetach";
import type { StructuralCommand, QueryCommandContext } from "./queryCommand";

import { queryHandleSet } from "@/entities/query/lib/queryHelpers";
import { byId } from "@/entities/query/model/derivedQuery";
import { producerReferencesSource, uniqueHandle } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import {
  loadableSceneSources,
  loadAllIntoScene,
  unavailableLoadableSceneSources,
} from "@/features/scene/query-explorer/loadAllControls";
import { orderTimelineByField } from "@/features/scene/sequence/orderByField";
import { errorMessage } from "@/shared/lib/errors";
import { askToConfirm } from "@/shared/ui/askToConfirm";

/**
 * The three commands that are not queries: `attach`/`detach` bind/unbind a data
 * source with no result and no print arm; `load` mints a durable `RemoteProducer`
 * (the command is the gesture, the producer the durable thing).
 */

const confirmLoadAll = async (count: number): Promise<boolean> => {
  if (count <= 1 || typeof window === "undefined") return true;
  return askToConfirm({ title: `Load ${count} sources into the Scene?`, yes: "Load", no: "Not now" });
};

/**
 * Plain, one-shot notice for "load all": which attached sources it left out because
 * their data isn't available right now. Fix round 1 (#111): a restore that can't
 * recover a source no longer detaches it, so a permanently-attached-but-unavailable
 * source (e.g. a user-dropped file a reload couldn't restore) can sit in
 * `attachedSources` looking loadable when it isn't; the user still gets told, by name,
 * same as a restore's own toast.
 */
const skippedSourcesNotice = (names: readonly string[]): string =>
  names.length === 1
    ? `Skipped "${names[0]}": it isn't loaded anymore.`
    : `Skipped ${names.length} sources that aren't loaded anymore (${names.map((name) => `"${name}"`).join(", ")}).`;

const runLoadAll = async (): Promise<void> => {
  const sources = loadableSceneSources();
  const skipped = unavailableLoadableSceneSources();

  if (sources.length === 0) {
    toast.error(
      skipped.length > 0
        ? `No loadable sources are attached. ${skippedSourcesNotice(skipped.map((s) => s.sourceName))}`
        : "No loadable sources are attached."
    );
    return;
  }
  if (!(await confirmLoadAll(sources.length))) return;
  if (skipped.length > 0) {
    toast.warning(skippedSourcesNotice(skipped.map((s) => s.sourceName)));
  }

  const controller = new AbortController();
  const toastId =
    sources.length > 1
      ? toast.loading(`Loading ${sources.length} sources`, {
          action: {
            label: "Cancel",
            onClick: () => controller.abort(),
          },
        })
      : undefined;
  let completed = 0;
  // Per-source isolation: one source's failure is recorded and the loop moves on,
  // instead of a single throw voiding every other still-attached, available source
  // (the ghost-source regression fix round 1 found).
  const failed: string[] = [];

  for (const source of sources) {
    if (controller.signal.aborted) break;
    try {
      await loadAllIntoScene(source.sourceId, source.sourceName, {
        signal: controller.signal,
      });
      completed += 1;
      if (toastId !== undefined && completed < sources.length) {
        toast.loading(`Loaded ${completed}/${sources.length} sources`, {
          id: toastId,
          action: {
            label: "Cancel",
            onClick: () => controller.abort(),
          },
        });
      }
    } catch (error) {
      // Cancellation stops the loop outright (not a per-source failure); any other
      // throw is this source's alone and never reaches the next iteration's turn.
      if (controller.signal.aborted) break;
      failed.push(`"${source.sourceName}": ${errorMessage(error, "load failed")}`);
    }
  }

  if (controller.signal.aborted) {
    if (toastId !== undefined) {
      toast.warning(`Load cancelled after ${completed}/${sources.length} sources`, {
        id: toastId,
      });
    }
    return;
  }

  const failureDescription = failed.length > 0 ? failed.join("; ") : undefined;
  if (toastId !== undefined) {
    if (failed.length > 0) {
      toast.warning(`Loaded ${completed}/${sources.length} sources`, {
        id: toastId,
        description: failureDescription,
      });
    } else {
      toast.success(`Loaded ${completed}/${sources.length} sources`, { id: toastId });
    }
  } else if (failed.length > 0) {
    toast.error("Load failed", { description: failureDescription });
  }
};

export const handleStructuralCommand = async (
  cmd: StructuralCommand,
  _ctx: QueryCommandContext
): Promise<void> => {
  switch (cmd.kind) {
    case "attach": {
      const sceneStore = useSceneDataSourceStore.getState();
      const namedStore = useNamedQueryStore.getState();
      const id = `attach:${cmd.sourceId}`;
      if (!namedStore.queries.some((q) => q.id === id)) {
        const taken = queryHandleSet(namedStore.queries);
        const handle = uniqueHandle(
          `attach_${cmd.sourceId.toLowerCase().replace(/[^a-z0-9]/g, "")}`,
          taken
        );
        namedStore.upsert({
          id,
          handle,
          label: `Attached: ${cmd.sourceName}`,
          producer: { kind: "pipeline", source: byId([]), effectors: [] },
          origin: "system",
        });
      }
      sceneStore.attachSource(cmd.sourceId, cmd.sourceName, cmd.connectorId);
      return;
    }
    case "detach": {
      const sceneStore = useSceneDataSourceStore.getState();
      const namedStore = useNamedQueryStore.getState();

      // What is tied to the source leaves with it, first (a file opened under one of its file nodes,
      // 065), in this one synchronous pass: the Queries of all of them go in one step of the query
      // history (093). Their Datasets stay in the session, so Cmd+Z brings them back.
      const leaving = [...tiedSourcesOf(cmd.sourceId).filter((id) => sceneStore.attachedSources.has(id)), cmd.sourceId];

      // Single source of truth for detach's query bookkeeping (previously
      // `sceneDataSourceStore.detachSource` missed the compound case; see
      // producerReferencesSource). The attach:<id> marker names no source, so it needs its own id check.
      for (const sourceId of leaving) {
        for (const query of useNamedQueryStore.getState().queries) {
          if (query.id === `attach:${sourceId}` || producerReferencesSource(query.producer, sourceId)) {
            namedStore.removeByHandle(query.handle);
          }
        }
        sceneStore.detachSource(sourceId);
      }
      return;
    }
    case "orderBy": {
      const made = orderTimelineByField(cmd.field, cmd.nodeKind);
      if (!made.ok) toast.error(made.message);
      return;
    }
    case "load": {
      if (cmd.target.scope === "source") {
        await loadAllIntoScene(cmd.target.sourceId, cmd.target.sourceName);
        return;
      }
      if (cmd.target.scope === "all") {
        await runLoadAll();
        return;
      }
      toast.error("Loading query results is not implemented yet.");
      return;
    }
  }
};
