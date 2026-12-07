// @vitest-environment jsdom
import { existsSync, readFileSync } from "node:fs";

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { foldPlanOf } from "./foldPlanStore";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import { liveGroupingLine, setLiveGrouping } from "@/entities/query/command/groupingCommands";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { wholeGraphAlgorithmRead } from "@/features/scene/derivation/groupings/activeGroupings";
import { useDerivationSync } from "@/features/scene/derivation/useDerivationSync";
import { useSimulationStore } from "@/features/scene/graph/simulation/state";
import { foldHubScale } from "@/features/scene/graph/view/Graph/Nodes/runtime/computeDegreeScale";
import { useGraphProjection } from "@/features/scene/graph/view/Graph/projection/useGraphProjection";
import { COMMUNITIES_KEY } from "@/features/shell/console/groupingKeyLabels";

/**
 * The fold on the 33,446-node Graphify graph (ticket semantra/supernodes/044), at each kept
 * Louvain level: how long a press takes, and that the counts still add up. Slow (it runs Louvain
 * and the whole derivation here, in jsdom with no GPU), so it stays out of the default suite:
 *
 *   SEMANTRA_FOLD_SCALE=1 pnpm --filter web exec vitest run src/features/scene/derivation/fold/foldScale.test.tsx
 *
 * It prints the timings (`FOLD SCALE ...`) for the ticket. Name the graph file in
 * `SEMANTRA_FOLD_SCALE_GRAPH`: a Graphify export of about 33k nodes.
 */
const BIG = process.env.SEMANTRA_FOLD_SCALE_GRAPH ?? "";
const RUN = process.env.SEMANTRA_FOLD_SCALE === "1" && existsSync(BIG);

/** Ticket 044 asks for under 1 s a press in jsdom; this leaves a slower machine some room. */
const PRESS_BUDGET_MS = 1_500;

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  useNamedQueryStore.getState().clear();
});

const nextFrame = async () => {
  await act(async () => {
    vi.advanceTimersToNextFrame();
  });
};

describe.skipIf(!RUN)("the fold on the Graphify graph", () => {
  it("folds each kept level inside the budget, with every source link counted once", async () => {
    const raw = JSON.parse(readFileSync(BIG, "utf8")) as {
      nodes: { id: string; label?: string }[];
      links: { source: string; target: string; relation?: string }[];
    };
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
    // The dev-only frame audit (a whole-graph check a tick after each derivation) is not part of a press in a build.
    if (process.env.SEMANTRA_FOLD_SCALE_AUDIT !== "1") vi.stubEnv("DEV", false);
    const brain = createGraphologyBrain();
    for (const node of raw.nodes) {
      const id = String(node.id);
      brain.mutate.addNode(id, { id, label: String(node.label ?? id), type: "Func", active: true, sourceId: "big", properties: {} });
    }
    let selfLinks = 0;
    raw.links.forEach((link, index) => {
      const source = String(link.source);
      const target = String(link.target);
      if (!brain.graph.hasNode(source) || !brain.graph.hasNode(target)) return;
      if (source === target) selfLinks += 1;
      brain.mutate.addEdge(`E${index}`, source, target, { id: `E${index}`, source, target, type: link.relation ?? "rel", active: true, sourceId: "big" });
    });
    useGraphStore.setState({ brain });
    const hook = renderHook(() => {
      useDerivationSync();
      return useGraphProjection();
    });
    await nextFrame();
    const sourceLinks = brain.graph.size;
    const startLinks = hook.result.current.projectionRef.current.links.length;
    const topologyBefore = brain.topologyVersion;

    const grouped = performance.now();
    await act(async () => {
      setLiveGrouping({ keys: [COMMUNITIES_KEY] });
    });
    await nextFrame();
    const rungs = wholeGraphAlgorithmRead(brain, "louvain").rungs;
    const report: string[] = [`grouping by Communities (Louvain, its levels and the first read): ${(performance.now() - grouped).toFixed(0)} ms`];
    expect(rungs).not.toBeNull();
    const top = rungs!.levels.length;
    const clusters = (level: ArrayLike<number>) => new Set(Array.from(level)).size;
    report.push(`kept levels (Groups, finest first): ${rungs!.levels.map(clusters).join(" / ")}; ${raw.nodes.length} nodes, ${sourceLinks} links (${selfLinks} self-links)`);
    expect(top).toBeGreaterThanOrEqual(2);

    const lineId = liveGroupingLine(useNamedQueryStore.getState().queries)!.id;
    const press = async (layer: number) => {
      const started = performance.now();
      await act(async () => {
        await runQueryCommand({ family: "grouping", kind: "setFold", id: lineId, fold: layer === 0 ? null : { layer } });
      });
      const derived = performance.now() - started;
      await nextFrame();
      return { derived, total: performance.now() - started };
    };
    const shownNodes = () => {
      let shown = 0;
      brain.graph.forEachNode((_id, attrs) => {
        if (attrs.active !== false) shown += 1;
      });
      return shown;
    };

    // The Scene's first simulation build (a load, not a press): the presses rebuild from its layout.
    const first = performance.now();
    const start = hook.result.current.projectionRef.current;
    useSimulationStore.getState().simulationCreate(start.nodes, start.links);
    report.push(`first simulation build (a load, not a press): ${(performance.now() - first).toFixed(0)} ms`);

    const times: number[] = [];
    const rebuilds: number[] = [];
    for (let layer = 1; layer <= top; layer += 1) {
      const { derived, total } = await press(layer);
      times.push(total);
      const plan = foldPlanOf(brain);
      const folded = plan.links.reduce((sum, link) => sum + link.count, 0);
      const covered = new Set(plan.covered);
      const hidden = new Set(plan.hubOf.keys());
      let drawnSource = 0;
      brain.graph.forEachEdge((key, _attrs, source, target) => {
        if (source === target || hidden.has(source) || hidden.has(target) || covered.has(key)) return;
        drawnSource += 1;
      });
      // Every source link is on a fold link, drawn as itself, or inside a Group (or is a self-link).
      expect(folded + drawnSource + plan.inside + selfLinks).toBe(sourceLinks);
      // One link per pair of shown nodes.
      const pairs = new Set(plan.links.map((link) => link.id));
      expect(pairs.size).toBe(plan.links.length);
      const expectedHubs = clusters(rungs!.levels[layer - 1]!) - Array.from(groupSizes(rungs!.levels[layer - 1]!)).filter((size) => size < 2).length;
      expect(plan.hubs.size).toBe(expectedHubs);
      // The runner rebuilds the simulation for a press (fold links and hub sizes): its main-thread half.
      const projection = hook.result.current.projectionRef.current;
      const rebuilt = performance.now();
      useSimulationStore.getState().simulationCreate(projection.nodes, projection.links);
      const rebuild = performance.now() - rebuilt;
      rebuilds.push(rebuild);
      report.push(
        `press ${layer}: ${plan.hubs.size} hubs, ${shownNodes()} nodes shown, ${plan.links.length} fold links (${folded} source links), ${drawnSource} drawn as themselves, ${plan.inside} inside; ` +
          `${derived.toFixed(0)} ms to the derivation, ${total.toFixed(0)} ms with the frame, ${rebuild.toFixed(0)} ms more to rebuild the simulation`
      );
      // How big the hubs draw (ticket 045): the members they hold, and the factor that gives.
      const held = [...plan.hubs.values()].map((hub) => hub.members.length).sort((a, b) => a - b);
      const at = (share: number) => held[Math.min(held.length - 1, Math.floor(share * held.length))]!;
      report.push(
        `  hubs hold p50 ${at(0.5)} (x${foldHubScale(at(0.5)).toFixed(2)}), p90 ${at(0.9)} (x${foldHubScale(at(0.9)).toFixed(2)}), ` +
          `p99 ${at(0.99)} (x${foldHubScale(at(0.99)).toFixed(2)}), max ${held.at(-1)} (x${foldHubScale(held.at(-1)).toFixed(2)}); ` +
          `${held.filter((count) => count === 2).length} hold a pair`
      );
      expect(total + rebuild).toBeLessThan(PRESS_BUDGET_MS);
      // A fold link is never a brain edge, and a press moves no topology cache.
      expect(brain.graph.size).toBe(sourceLinks);
      expect(brain.topologyVersion).toBe(topologyBefore);
    }
    for (let layer = top - 1; layer >= 0; layer -= 1) {
      const { total } = await press(layer);
      times.push(total);
      report.push(`expand to layer ${layer}: ${shownNodes()} nodes shown, ${total.toFixed(0)} ms`);
      expect(total).toBeLessThan(PRESS_BUDGET_MS);
    }
    // Back at the start: every node shown, every link back, no mark left.
    expect(shownNodes()).toBe(raw.nodes.length);
    let marked = 0;
    brain.graph.forEachNode((_id, attrs) => {
      if (attrs.foldedInto !== undefined || attrs.foldMemberCount !== undefined) marked += 1;
    });
    expect(marked).toBe(0);
    expect(hook.result.current.projectionRef.current.links.length).toBe(startLinks);
    report.push(`slowest rebuild of the simulation ${Math.max(...rebuilds).toFixed(0)} ms`);
    report.push(`slowest press ${Math.max(...times).toFixed(0)} ms; topologyVersion moved ${brain.topologyVersion - topologyBefore} over the run`);
    console.log(`FOLD SCALE\n${report.join("\n")}`);
  }, 900_000);
});

/** The size of every cluster of a level. */
const groupSizes = (level: ArrayLike<number>): Iterable<number> => {
  const sizes = new Map<number, number>();
  for (let index = 0; index < level.length; index += 1) sizes.set(level[index]!, (sizes.get(level[index]!) ?? 0) + 1);
  return sizes.values();
};
