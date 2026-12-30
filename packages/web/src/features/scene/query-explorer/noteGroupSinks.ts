import { clusterNotes, encodeInt8 } from "@semantra/core";
import { Quaternion, Vector3 } from "three";

import { SINK_GAP, staggeredColumns } from "./staggeredColumns";

import { sinkOverlapMatrix } from "@/entities/query/lib/embedding/sinkOverlap";
import type { ImportedDataset } from "@/entities/query/lib/importedConnector/datasetGraph";
import { getImportedDataset } from "@/entities/query/lib/importedConnector/datasetStore";
import { datasetMeaning } from "@/entities/query/lib/importedConnector/meaning";
import { queryHandleSet, queryMapById } from "@/entities/query/lib/queryHelpers";
import { slugifyHandle, uniqueHandle, type NamedQuery } from "@/entities/query/model/namedQuery";
import { clampNoteGroupCount, noteGroupSinks, type NoteGroupsQuery } from "@/entities/query/model/noteGroups";
import { DEFAULT_SINK_LIMIT, groupSinkDescriptorId } from "@/entities/query/model/semanticQuery";
import { semanticSinkQueryResultId } from "@/entities/query/model/sinkResultId";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSemanticQueryResultStore } from "@/entities/query/store/semanticQueryResultStore";
import { readFitBox } from "@/features/scene/camera/fitCameraToGraph";
import type { SemanticShellFieldParams } from "@/features/scene/graph/simulation/domain/forceEngine/forceParams";
import { planeNormalFromQuaternion } from "@/features/scene/graph/simulation/forces/planeConstraintForce";
import {
  resolveSemanticShellRadiusMapping,
  resolveSemanticShellSinkRadius,
} from "@/features/scene/graph/simulation/forces/semanticShellFieldForce";
import { arrangeSinks } from "@/features/scene/ui/arrangeSinks";
import { SEMANTIC_SINK_SPEC_ID } from "@/features/scene/ui/semanticSinkModel";
import { createSemanticSink, resolveRadius01, toSemanticSinkColorHex } from "@/shared/lib/sinks";
import { useSimulationConfigStore } from "@/shared/store";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";

interface Position {
  x: number;
  y: number;
  z: number;
}

const distance = (a: Position, b: Position): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

const sinkRadius = (radius01: number): number => {
  const spec = useSimulationConfigStore.getState().getForceSpecById(SEMANTIC_SINK_SPEC_ID);
  const { mapping } = (spec?.params ?? {}) as SemanticShellFieldParams;
  return resolveSemanticShellSinkRadius({ shell: { radius01 } }, resolveSemanticShellRadiusMapping(mapping)).radius;
};

/** The screen's own directions as it is seen now: with no flat frame, the camera may look from anywhere. */
const screenRotation = (): Quaternion => {
  const frame = useSimulationConfigStore.getState().projectionFrame;
  if (frame) return new Quaternion(...frame.quaternion);
  return useCameraControlsStore.getState().cameraControls?.camera.quaternion ?? new Quaternion();
};

interface Disc {
  position: Position;
  radius: number;
}

/**
 * Where a new sink goes among ones that stay: the first of `places` that is clear of them, else the
 * nearest clear spot around the last of those. None of theirs moves, as the person may have put it there.
 */
const clearPlace = (places: readonly Position[], radius: number, standing: readonly Disc[]): Position => {
  const isClear = (at: Position) => standing.every((disc) => distance(at, disc.position) >= (radius + disc.radius) * SINK_GAP * 0.999);
  const free = places.find(isClear);
  if (free) return free;
  const from = places.at(-1)!;
  const rotation = screenRotation();
  // Ends: past the farthest disc, every spot is clear.
  for (let ring = 1; ; ring += 1) {
    for (let step = 0; step < 24; step += 1) {
      const angle = (2 * Math.PI * step) / 24;
      const offset = new Vector3(Math.cos(angle), Math.sin(angle), 0).multiplyScalar((ring * radius) / 2).applyQuaternion(rotation);
      const at = { x: from.x + offset.x, y: from.y + offset.y, z: from.z + offset.z };
      if (isClear(at)) return at;
    }
  }
};

/** The groups in a row, each next to the one most like it that is not placed yet. */
const rowByLikeness = (ids: readonly string[], likeness: ReadonlyMap<string, ReadonlyMap<string, number>>): string[] => {
  const left = [...ids];
  const row = left.splice(0, 1);
  while (left.length > 0) {
    const alike = likeness.get(row.at(-1)!);
    const next = left.reduce((best, id) => ((alike?.get(id) ?? 0) > (alike?.get(best) ?? 0) ? id : best));
    row.push(...left.splice(left.indexOf(next), 1));
  }
  return row;
};

/**
 * Where the sinks of `groups` go, by id: groups alike in meaning nearer each other, none touching.
 * In a pane taller than wide they go down two columns, as the pane is when they are made: one resized
 * later leaves them where they are. Elsewhere they start on a ring (the same one every time) and "Arrange sinks" settles them. The centers of a
 * vault's groups are all fairly alike, so their likeness is first stretched over the range that
 * layout reads; the result is then scaled up until the closest two stand clear.
 */
const layOutByMeaning = (groups: readonly { id: string; center: Float32Array }[], radius01: number): Map<string, Position> => {
  const radius = sinkRadius(radius01);
  const frame = useSimulationConfigStore.getState().projectionFrame;
  const origin = frame?.origin ?? { x: 0, y: 0, z: 0 };
  const rotation = new Quaternion(...(frame?.quaternion ?? [0, 0, 0, 1]));
  const likeness = sinkOverlapMatrix(groups.map(({ id, center }) => ({ sinkId: id, matchedVectors: [center] })));

  const pane = readFitBox();
  if (pane && pane.height > pane.width) {
    const facing = screenRotation();
    const spots = staggeredColumns(groups.length, radius, pane);
    return new Map(
      rowByLikeness(groups.map(({ id }) => id), likeness).map((id, index) => {
        const { right, up } = spots[index]!;
        const at = new Vector3(right, up, 0).applyQuaternion(facing).add(origin);
        return [id, { x: at.x, y: at.y, z: at.z }];
      }),
    );
  }

  const ring = groups.length < 2 ? 0 : (radius * SINK_GAP) / Math.sin(Math.PI / groups.length);
  const nodes = groups.map(({ id }, index) => {
    const angle = (2 * Math.PI * index) / groups.length;
    const at = new Vector3(Math.cos(angle) * ring, Math.sin(angle) * ring, 0).applyQuaternion(rotation).add(origin);
    return { id, radius, position: { x: at.x, y: at.y, z: at.z } };
  });

  const values = [...likeness.values()].flatMap((row) => [...row.values()]);
  const low = Math.min(...values);
  const spread = Math.max(...values) - low;
  const stretched = new Map(
    [...likeness].map(([a, row]) => [
      a,
      new Map([...row].map(([b, cos]) => [b, 0.2 + 0.6 * (spread > 0 ? (cos - low) / spread : 0)])),
    ]),
  );
  const settled = arrangeSinks(nodes, stretched, undefined, {
    frame: frame ? { normal: planeNormalFromQuaternion(frame.quaternion), origin: frame.origin } : null,
  });

  const placed = [...settled.values()];
  let closest = Infinity;
  for (let i = 0; i < placed.length; i += 1) {
    for (let j = i + 1; j < placed.length; j += 1) closest = Math.min(closest, distance(placed[i], placed[j]));
  }
  const scale = Math.max(1, (2 * radius * SINK_GAP) / closest);
  return new Map(
    [...settled].map(([id, at]) => [
      id,
      {
        x: origin.x + (at.x - origin.x) * scale,
        y: origin.y + (at.y - origin.y) * scale,
        z: origin.z + (at.z - origin.z) * scale,
      },
    ]),
  );
};

const titleOf = (dataset: ImportedDataset, noteId: string): string => {
  const { compact } = dataset.index;
  const node = compact.indexOf(noteId);
  return (node >= 0 && compact.label(node)) || noteId;
};

/** The meaning of the Dataset's notes, to group them by. Throws, in words for the person, when there is none. */
export const noteGroupVectors = (datasetId: string): ReadonlyMap<string, Float32Array> => {
  const dataset = getImportedDataset(datasetId);
  if (!dataset) throw new Error("These notes are not open. Open them again to group them by meaning.");
  const vectors = datasetMeaning(dataset)?.vectors;
  if (!vectors || vectors.size === 0) {
    throw new Error("These notes have no meaning stored yet, so they cannot be grouped by it.");
  }
  return vectors;
};

/**
 * Runs a "Group by meaning" query: sorts its Dataset's notes into groups and puts one sink on each
 * group's central note, in the place of the sinks it had. Everything is one write to the query list,
 * so it is one undo step. A sink that stays (the same number asked again) keeps its place and colour,
 * and a new one beside it takes the place of one that went.
 * Throws, changing nothing, when the Dataset has no vectors to group by. Returns how many notes were sorted.
 */
export const placeNoteGroupSinks = (query: NoteGroupsQuery): number => {
  const { datasetId } = query.producer;
  const vectors = noteGroupVectors(datasetId);
  const dataset = getImportedDataset(datasetId)!;
  const count = clampNoteGroupCount(query.producer.count);
  const groups = clusterNotes(vectors, count).map((group) => ({
    ...group,
    id: groupSinkDescriptorId(count, group.centralNoteId),
  }));

  const store = useNamedQueryStore.getState();
  const byId = queryMapById(store.queries);
  const before = noteGroupSinks(store.queries, query.id);
  const ids = new Set(groups.map(({ id }) => id));
  const gone = before.filter(({ id }) => !ids.has(id)).map(({ id }) => id);
  const staying = store.queries.filter(({ id }) => !gone.includes(id));

  const handles = queryHandleSet(staying);
  const colors: { color?: string }[] = staying.flatMap(({ action, params }) =>
    action === "attract" ? [{ color: params?.color }] : [],
  );
  const positions = layOutByMeaning(groups, resolveRadius01({}));
  const placeOf = ({ params }: NamedQuery): Disc[] =>
    params?.position ? [{ position: params.position, radius: sinkRadius(params.shell?.radius01 ?? resolveRadius01({})) }] : [];
  const standing = before.filter(({ id }) => ids.has(id)).flatMap(placeOf);
  const left = before.filter(({ id }) => !ids.has(id)).flatMap(placeOf);
  const placed: Disc[] = [];
  const sinks = groups.map(({ id, centralNoteId }): NamedQuery => {
    const existing = byId.get(id);
    if (existing) return { ...existing, parentId: query.id, enabled: true };
    const title = titleOf(dataset, centralNoteId);
    const handle = uniqueHandle(slugifyHandle(title), handles);
    handles.add(handle);
    const made = createSemanticSink(colors);
    const color = toSemanticSinkColorHex(made.color);
    colors.push({ color });
    const own = positions.get(id)!;
    const radius = sinkRadius(resolveRadius01(made));
    // With none that stays, the layout is a whole of its own.
    const position = standing.length === 0 ? own : clearPlace([...left.map((disc) => disc.position), own], radius, [...standing, ...placed]);
    placed.push({ position, radius });
    return {
      id,
      handle,
      label: title,
      resultId: semanticSinkQueryResultId(id),
      parentId: query.id,
      origin: "user",
      enabled: true,
      action: "attract",
      // Being in the group is what makes a note this sink's (`scoreByNoteGroup`), so no note falls short of it.
      producer: { kind: "sink", text: title, threshold01: 0, limit: DEFAULT_SINK_LIMIT, scope: "attached-scene" },
      params: { color, radius: resolveRadius01(made), position, shell: made.shell },
    };
  });

  store.upsertMany(
    [
      {
        ...(byId.get(query.id) ?? query),
        producer: {
          kind: "noteGroups",
          datasetId,
          count,
          groups: groups.map(({ centralNoteId, center }) => ({ noteId: centralNoteId, center: encodeInt8(center) })),
        },
      },
      ...sinks,
    ],
    gone,
  );
  for (const id of gone) useSemanticQueryResultStore.getState().remove(id);

  const sim = useSimulationConfigStore.getState();
  sim.setForceGizmoEnabled(SEMANTIC_SINK_SPEC_ID, true);
  sim.setDebugForceGizmosEnabled(true);
  return vectors.size;
};
