import { describe, expect, it } from "vitest";

import { groupingGraphInputOf } from "./brainGroupingInput";
import { algorithmGraphOf, createGroupingAlgorithmResults } from "./groupingAlgorithmResults";
import { groupingAlgorithmTasks } from "./groupingAlgorithmTasks";
import { computeGroupingMembership } from "./groupingMembership";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { GROUPING_ALGORITHMS } from "@/entities/query/model/grouping";

/**
 * #126's timing check at the owner's CAD model's size: 4,800 nodes and 11,000 links. The graph is
 * CAD-shaped: 150 assemblies each containing 31 parts (a hub per assembly), liaison links
 * between parts mostly inside an assembly, some across. Prints a table of medians; the ceilings
 * are generous so a slow machine does not fail it, and only catch a runaway (a quadratic step).
 */

const NODES = 4800;
const LINKS = 11000;
const ASSEMBLIES = 150;

const seeded = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const cadBrain = () => {
  const random = seeded(126);
  const brain = createGraphologyBrain();
  const parts = NODES - ASSEMBLIES;
  const assemblyOf = (part: number) => part % ASSEMBLIES;
  for (let index = 0; index < ASSEMBLIES; index += 1) {
    brain.mutate.addNode(`asm${index}`, { id: `asm${index}`, label: `Assembly ${index}`, type: "Part group", active: true, properties: {} });
  }
  for (let index = 0; index < parts; index += 1) {
    brain.mutate.addNode(`p${index}`, { id: `p${index}`, label: `Part ${index}`, type: "Part", active: true, properties: {} });
  }
  let links = 0;
  const link = (source: string, target: string, type: string) => {
    const id = `e${links}`;
    brain.mutate.addEdge(id, source, target, { id, source, target, type, active: true });
    links += 1;
  };
  for (let index = 0; index < parts; index += 1) link(`asm${assemblyOf(index)}`, `p${index}`, "contains");
  const byAssembly = Array.from({ length: ASSEMBLIES }, (_, assembly) =>
    Array.from({ length: Math.ceil(parts / ASSEMBLIES) }, (_empty, slot) => slot * ASSEMBLIES + assembly).filter((part) => part < parts)
  );
  while (links < LINKS) {
    const a = Math.floor(random() * parts);
    // Four in five liaisons stay inside the part's assembly.
    const siblings = byAssembly[assemblyOf(a)]!;
    const b = random() < 0.8 ? siblings[Math.floor(random() * siblings.length)]! : Math.floor(random() * parts);
    if (a !== b) link(`p${a}`, `p${b}`, "liaison");
  }
  return brain;
};

const median = (samples: number[]) => [...samples].sort((a, b) => a - b)[Math.floor(samples.length / 2)]!;

const time = <T,>(runs: number, work: () => T): { ms: number; value: T } => {
  const samples: number[] = [];
  let value!: T;
  for (let run = 0; run < runs; run += 1) {
    const started = performance.now();
    value = work();
    samples.push(performance.now() - started);
  }
  return { ms: median(samples), value };
};

describe("Grouping algorithms at CAD size (4,800 nodes, 11,000 links)", () => {
  it("runs each algorithm well inside a Worker's budget, and keeps the main thread's share small", () => {
    const brain = cadBrain();
    expect(brain.graph.order).toBe(NODES);
    expect(brain.graph.size).toBe(LINKS);

    const rows: Array<[string, string, number]> = [];
    const input = time(5, () => groupingGraphInputOf(brain));
    rows.push(["main", "read the brain (per topology version, as before)", input.ms]);
    const graph = time(5, () => algorithmGraphOf(input.value, null));
    rows.push(["main", "algorithm graph: sort, index, dedupe links", graph.ms]);
    // A version bump that left the graph as it was (a property edit): the read builds the
    // algorithm graph again and compares it with the landed one, and asks the Worker nothing.
    const results = createGroupingAlgorithmResults({ offloads: () => false, stop: () => undefined, run: () => Promise.reject(new Error("unused")) });
    const fakeBrain = { topologyVersion: 1 };
    const subject = { brain: fakeBrain, scopeKey: "", graph: () => algorithmGraphOf(input.value, null) };
    results.read(subject, "components");
    const bump = time(5, () => {
      fakeBrain.topologyVersion += 1;
      return results.read(subject, "components");
    });
    expect(bump.value.current).toBe(true);
    rows.push(["main", "read after a version bump that kept the graph (rebuild + compare)", bump.ms]);

    const task = (algorithm: (typeof GROUPING_ALGORITHMS)[number]) => ({
      algorithm,
      order: graph.value.nodes.length,
      links: graph.value.links,
    });
    for (const algorithm of GROUPING_ALGORITHMS) {
      const run = time(5, () => groupingAlgorithmTasks.runGroupingAlgorithm(task(algorithm)));
      rows.push(["worker", `${algorithm}`, run.ms]);
      expect(run.ms, algorithm).toBeLessThan(2000);
      const values = new Map(graph.value.nodes.map((id, index) => [id, run.value.clusters[index]!]));
      const membership = time(3, () =>
        computeGroupingMembership(input.value, [{ kind: "algorithm", algorithm }], {
          algorithm: () => ({ values, current: true }),
        })
      );
      rows.push(["main", `${algorithm} membership from the result (${membership.value.groups.length} Groups)`, membership.ms]);
    }
    rows.push(["main (before #126)", "brain.getCommunities(): Louvain on the main thread", time(1, () => brain.getCommunities()).ms]);

    // A table for the lane report.
    console.log(
      `\n#126 timings, median ms at ${NODES} nodes / ${LINKS} links:\n${rows
        .map(([where, what, ms]) => `  ${where.padEnd(18)} ${what.padEnd(64)} ${ms.toFixed(1).padStart(8)}`)
        .join("\n")}`
    );
  }, 60_000);
});
