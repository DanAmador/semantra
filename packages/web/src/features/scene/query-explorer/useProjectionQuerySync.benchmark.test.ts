import { describe, it } from "vitest";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import type { Source } from "@/entities/query/model/derivedQuery";
import { evaluatePipelineCached } from "@/features/scene/derivation/pipelineResolvers";

describe("useProjectionQuerySync Benchmark", () => {
  it("profiles evaluatePipelineCached with 1000 seeds", () => {
    const brain = createGraphologyBrain();
    const mutate = brain.mutate;

    console.time("Graph creation");
    for (let i = 0; i < 4000; i++) {
      mutate.addNode(`n_${i}`, {
        id: `n_${i}`,
        type: "concept",
        label: `Node ${i}`,
        active: true,
      });
    }

    for (let i = 1; i < 4000; i++) {
      const source = `n_${i}`;
      const target = `n_${Math.floor(Math.random() * i)}`;
      mutate.addEdge(
        `e_${i}`,
        source,
        target,
        { id: `e_${i}`, source, target, active: true }
      );
    }
    for (let i = 0; i < 11000; i++) {
      const u = Math.floor(Math.random() * 4000);
      const v = Math.floor(Math.random() * 4000);
      if (u !== v) {
        const source = `n_${u}`;
        const target = `n_${v}`;
        mutate.addEdge(
          `e_rand_${i}`,
          source,
          target,
          { id: `e_rand_${i}`, source, target, active: true }
        );
      }
    }
    console.timeEnd("Graph creation");

    const seeds: string[] = [];
    for (let i = 0; i < 1000; i++) {
      seeds.push(`n_${Math.floor(Math.random() * 4000)}`);
    }

    const source: Source = {
      kind: "derive",
      source: { kind: "byId", ids: seeds },
      effectors: [
        {
          kind: "neighbors",
          depth: 4,
          direction: "both",
        },
      ],
    };

    console.time("Evaluation (depth=4, 1000 seeds)");
    const _targets = evaluatePipelineCached(brain, source, []);
    console.timeEnd("Evaluation (depth=4, 1000 seeds)");

  });
});
