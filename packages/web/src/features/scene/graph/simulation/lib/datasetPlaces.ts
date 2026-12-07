import type { Vector3Like } from "three";

import { placedTargets, placeOf } from "./placedLayout";
import { placesRunner } from "./placesRunner";
import type { PlacesInput, PlacesOutput, placesTasks } from "./placesTasks";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import type { TaskRunner } from "@/shared/lib/offThread";

/**
 * Real places mode's targets, read from the whole Dataset graph: every node the brain holds, the
 * hidden ones too. A folded CAD model shows its assemblies, which have no place of their own and
 * take their parts' centre, and those parts are hidden; reading only what is shown left every
 * assembly without a place. Reading everything also keeps the scale and every target the same as
 * Groups open and close, so opening one moves nothing else.
 *
 * Laid out on the places Worker (owner, 2026-09-29): until a new layout lands the caller gets the
 * last one for this brain (or none), and when it lands `onReady` listeners re-apply the forces, so
 * nodes spring to their places rather than pop. Where there is no Worker (tests) it is laid out
 * here, at once. Rebuilt only when the brain's topology or the arranging Grouping changes (a hide
 * or a show is paint, not topology).
 */

type Arrange = { key: string; innerGroupOf: (nodeId: string) => string | null } | null;

/** No targets yet (the first layout is on its way). Shared and never written. */
const EMPTY = new Map<string, Vector3Like>();

const inputOf = (brain: GraphologyBrain, arrange: Arrange): PlacesInput => {
  const nodes: PlacesInput["nodes"] = [];
  const groups: Record<string, string> | null = arrange ? {} : null;
  brain.graph.forEachNode((id, attrs) => {
    const nodeId = String(id);
    const position = (attrs.properties as Record<string, unknown> | undefined)?.position;
    // Only the place crosses to the Worker, not every property.
    nodes.push({ id: nodeId, properties: position === undefined ? null : { position } });
    const group = arrange?.innerGroupOf(nodeId);
    if (groups && group) groups[nodeId] = group;
  });
  const links: PlacesInput["links"] = [];
  brain.graph.forEachEdge((_key, _attrs, source, target) => {
    links.push({ source: String(source), target: String(target) });
  });
  return { nodes, links, groups };
};

const toTargets = (output: PlacesOutput): Map<string, Vector3Like> =>
  new Map(output.map(([id, x, y, z]) => [id, { x, y, z }]));

export const createDatasetPlaces = (runner: TaskRunner<typeof placesTasks>) => {
  let ready: { brain: object; key: string; targets: Map<string, Vector3Like> } | null = null;
  let pending: { brain: object; key: string } | null = null;
  let version = 0;
  const listeners = new Set<() => void>();

  const land = (brain: object, key: string, targets: Map<string, Vector3Like>) => {
    ready = { brain, key, targets };
    version += 1;
  };

  const targetsFor = (brain: GraphologyBrain, arrange: Arrange): Map<string, Vector3Like> => {
    const key = `${brain.topologyVersion}|${arrange?.key ?? ""}`;
    if (ready?.brain === brain && ready.key === key) return ready.targets;
    if (!runner.offloads()) {
      const input = inputOf(brain, arrange);
      const groups = input.groups;
      land(
        brain,
        key,
        placedTargets(input.nodes, {
          links: input.links,
          ...(groups ? { groupOf: (nodeId: string) => groups[nodeId] ?? null } : {}),
        })
      );
      return ready!.targets;
    }
    if (pending?.brain !== brain || pending.key !== key) {
      pending = { brain, key };
      void runner.run("placedTargets", inputOf(brain, arrange)).then(
        (output) => {
          // A newer layout was asked for meanwhile: this one is stale.
          if (pending?.brain !== brain || pending.key !== key) return;
          pending = null;
          land(brain, key, toTargets(output));
          for (const listener of listeners) listener();
        },
        () => {
          if (pending?.brain === brain && pending.key === key) pending = null;
        }
      );
    }
    return ready?.brain === brain ? ready.targets : EMPTY;
  };

  return {
    targetsFor,
    /** Bumps each time a layout lands: part of the simulation's target signature. */
    version: () => version,
    /** Called when a layout lands off the main thread; returns the unsubscribe. */
    onReady: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
};

const hasPlacesByBrain = new WeakMap<object, { topologyVersion: number; has: boolean }>();

/**
 * Whether any node the brain holds has a place of its own, read in this thread (a place is a
 * property, so no layout is needed) and kept per topology version. With none, Real places has
 * nothing to place: its x/y/z would pull every node onto the origin (#185).
 */
export const datasetHasPlaces = (brain: GraphologyBrain): boolean => {
  const known = hasPlacesByBrain.get(brain);
  if (known?.topologyVersion === brain.topologyVersion) return known.has;
  let has = false;
  brain.graph.forEachNode((_id, attrs) => {
    if (!has && placeOf(attrs.properties as Record<string, unknown> | undefined) !== null) has = true;
  });
  hasPlacesByBrain.set(brain, { topologyVersion: brain.topologyVersion, has });
  return has;
};

const shared = createDatasetPlaces(placesRunner);

export const datasetPlacedTargets = shared.targetsFor;
export const datasetPlacesVersion = shared.version;
export const onDatasetPlacesReady = shared.onReady;
