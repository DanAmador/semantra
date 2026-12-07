import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Group } from "three";
import { Vector3 } from "three";

import { EdgeLabel } from "./EdgeLabel";
import {
  edgeLabelMidpoint,
  hoverEdgeLabelKey,
  hoverLinkLabel,
  pathLinkLabels,
  pathQueryRoutes,
  sameLabels,
  type PathProducer,
  type PathLinkLabel,
} from "./pathLinkLabels";

import { useGraphEvents, useGraphStore } from "@/entities/brain/store";
import { useHoverStore } from "@/entities/brain/store/hoverStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useGraphRenderRuntime } from "@/features/scene/graph/runtime/GraphRenderRuntime";
import { useLabelStore } from "@/shared/store/labelStore";

const _labelPos = new Vector3();

/**
 * The relation names a found path shows, one per link (audit F19), whenever a path is shown;
 * the "Link labels" toggle governs only the hover label. The links come from each path Query's
 * route, not a painter of their own.
 * They are looked up when the path or the topology changes (coalesced to one look on the next
 * frame), never per frame and never by a pass over every link.
 */
const usePathLinkLabels = (): PathLinkLabel[] => {
  const brain = useGraphStore((s) => s.brain);
  const queries = useNamedQueryStore((s) => s.queries);
  const pathProducers = useMemo(
    () =>
      queries.flatMap((q): PathProducer[] =>
        q.enabled !== false && q.producer.kind === "pipeline" && q.producer.source.kind === "path"
          ? [{ source: q.producer.source, effectors: q.producer.effectors }]
          : [],
      ),
    [queries],
  );
  const [labels, setLabels] = useState<PathLinkLabel[]>([]);
  const dirty = useRef(false);
  const active = pathProducers.length > 0;

  const look = () => {
    const next = active
      ? pathLinkLabels(brain, pathQueryRoutes(brain, pathProducers))
      : [];
    setLabels((prev) => (sameLabels(prev, next) ? prev : next));
  };
  const lookRef = useRef(look);
  lookRef.current = look;

  useEffect(() => {
    lookRef.current();
  }, [brain, active, pathProducers]);

  // Topology changes can arrive one per row while ingesting: note them, look once on a frame.
  const note = () => {
    if (active) dirty.current = true;
  };
  useGraphEvents({
    nodeAdded: note,
    nodeDropped: note,
    edgeAdded: note,
    edgeDropped: note,
    cleared: note,
  });

  useFrame(() => {
    if (!dirty.current) return;
    dirty.current = false;
    lookRef.current();
  });

  return labels;
};

interface FollowingLabelsProps {
  links: readonly PathLinkLabel[];
}

/** Labels that ride the middle of their links as the nodes move: positions are rewritten each frame from the pool. */
const FollowingLabels = ({ links }: FollowingLabelsProps) => {
  const { nodeGpuPoolRef } = useGraphRenderRuntime();
  const groups = useRef(new Map<string, Group>());
  const linksRef = useRef(links);
  linksRef.current = links;

  const place = (group: Group, link: PathLinkLabel) => {
    // The pool's buffers can be replaced when it grows: read it fresh every time.
    const pool = nodeGpuPoolRef.current;
    const from = pool.getSlot(link.sourceId);
    const to = pool.getSlot(link.targetId);
    if (from === undefined || to === undefined) {
      group.visible = false;
      return;
    }
    edgeLabelMidpoint(pool.positionData, from, to, link.curvature, _labelPos);
    group.position.copy(_labelPos);
    group.visible = true;
  };

  useFrame(() => {
    for (const link of linksRef.current) {
      const group = groups.current.get(link.key);
      if (group) place(group, link);
    }
  });

  return (
    <>
      {links.map((link) => (
        <EdgeLabel
          key={link.key}
          label={link.label}
          groupRef={(group) => {
            if (group) {
              groups.current.set(link.key, group);
              place(group, link);
            } else {
              groups.current.delete(link.key);
            }
          }}
        />
      ))}
    </>
  );
};

export const EdgeLabelInjector = () => {
  const showEdgeLabelsOnHover = useLabelStore((s) => s.showEdgeLabelsOnHover);
  const hoveredEdgeKeys = useHoverStore((s) => s.hoveredEdgeKeys);
  const brain = useGraphStore((s) => s.brain);
  const pathLinks = usePathLinkLabels();

  const links = useMemo(() => {
    // Path labels show whenever a path is shown; the toggle gates only the hover label.
    if (!showEdgeLabelsOnHover) return pathLinks;
    const hovered = hoveredEdgeKeys.size === 0 ? null : [...hoveredEdgeKeys][0]!;
    const hoverKey = hoverEdgeLabelKey(hovered, pathLinks);
    const hover = hoverKey === null ? null : hoverLinkLabel(brain, hoverKey);
    return hover ? [...pathLinks, hover] : pathLinks;
  }, [showEdgeLabelsOnHover, hoveredEdgeKeys, pathLinks, brain]);

  // Endpoint label ids are published by the system:edge-hover-label derivation; this only renders the mid-edge labels.
  return links.length > 0 ? <FollowingLabels links={links} /> : null;
};
