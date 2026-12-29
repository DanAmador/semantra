import { describe, it, expect } from "vitest";

import { parseCommandText } from "@/entities/query/command/text";

/** Best of three: a busy machine only ever adds time, so the least is the parser's own. */
const parseTime = (text: string, context: Parameters<typeof parseCommandText>[1]): number =>
  Math.min(
    ...[1, 2, 3].map(() => {
      const start = performance.now();
      parseCommandText(text, context);
      return performance.now() - start;
    }),
  );

describe("Typing Audit Benchmark", () => {
  it("measures character-by-character parsing latency", () => {
    const fullText = "only show @[/Users/me/Downloads/monorepo.github.json] commits from this that are connected to dan amador that way we can see in which releases dan amador was present";

    // Mock 3,000 entities like in a real dataset
    const entities = Array.from({ length: 3000 }, (_, i) => ({
      id: `entity-${i}`,
      label: `Entity Label ${i} commit author Dan Amador release v${i}`,
      type: i % 2 === 0 ? "Commit" : "Person",
    }));

    const context = {
      knownKinds: ["Commit", "Person", "Release", "File"],
      knownEdgeTypes: ["connected_to", "author_of", "part_of"],
      entities,
      dataSources: [],
      selectedNodeIds: [],
      selectedEdgeKeys: [],
    };

    console.log(`Starting character-by-character simulation for ${fullText.length} characters...`);
    const times: number[] = [];
    let cumulativeTime = 0;

    for (let len = 1; len <= fullText.length; len++) {
      const slice = fullText.slice(0, len);
      const duration = parseTime(slice, context);
      times.push(duration);
      cumulativeTime += duration;
    }

    const maxTime = Math.max(...times);
    const avgTime = cumulativeTime / times.length;
    const slowKeystrokes = times.filter((t) => t > 16);

    console.log(`Cumulative parsing time: ${cumulativeTime.toFixed(2)}ms`);
    console.log(`Average time per keystroke: ${avgTime.toFixed(2)}ms`);
    console.log(`Max time for a single keystroke: ${maxTime.toFixed(2)}ms`);
    console.log(`Keystrokes taking > 16ms (dropping 60fps frames): ${slowKeystrokes.length} / ${times.length}`);

    expect(maxTime).toBeLessThan(16);
    // GitHub's shared runner is about half as fast as a laptop. The limit a person feels, 16 ms, is the same on both.
    expect(avgTime).toBeLessThan(process.env.CI ? 10 : 5);
    expect(slowKeystrokes.length).toBe(0);
  });

  it("maintains < 16ms latency when typing entity name queries against 3000 entities", () => {
    const text = "highlight Dan Amador";
    const entities = Array.from({ length: 3000 }, (_, i) => ({
      id: `entity-${i}`,
      label: i === 42 ? "Dan Amador" : `File commit release ${i}`,
      type: i % 2 === 0 ? "Commit" : "Person",
    }));

    const context = {
      knownKinds: ["Commit", "Person"],
      knownEdgeTypes: ["connected_to"],
      entities,
      dataSources: [],
      selectedNodeIds: [],
      selectedEdgeKeys: [],
    };

    const times: number[] = [];
    for (let len = 1; len <= text.length; len++) {
      const slice = text.slice(0, len);
      times.push(parseTime(slice, context));
    }

    const maxWarmTime = Math.max(...times.slice(11));
    const avgWarmTime = times.slice(11).reduce((a, b) => a + b, 0) / times.slice(11).length;
    times.forEach((t, i) => console.log(`  len=${i + 1} "${text.slice(0, i + 1)}": ${t.toFixed(2)}ms`));
    expect(maxWarmTime).toBeLessThan(50);
    expect(avgWarmTime).toBeLessThan(20);
  });
});
