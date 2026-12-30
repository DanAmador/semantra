import { describe, expect, it, vi } from "vitest";

const loadEmbedRunner = vi.fn();
vi.mock("@/entities/query/lib/importedConnector/loadEmbedRunner", () => ({ loadEmbedRunner: () => loadEmbedRunner() }));

import type { PlanCompileContext } from "./compilePlan";
import { kindByWords, planLocally, type Embed } from "./localAsk";

const nodes = [
  { id: "n:ada", label: "Ada", type: "Person", properties: {} },
  { id: "n:babbage", label: "Babbage", type: "Person", properties: {} },
  { id: "n:engine", label: "Analytical Engine", type: "Machine", properties: {} },
];
const context: PlanCompileContext = {
  nodes,
  kinds: ["Person", "Machine"],
  fields: ["label"],
  relations: [],
  selectedNodeIds: [],
  groups: [],
};

/** A fake model: each word hashes to a slot, so questions that share words are near. */
const fakeEmbed: Embed = async (text) => {
  const vector = new Float32Array(128);
  for (const word of text.toLowerCase().split(/[^a-z']+/)) {
    if (!word) continue;
    let hash = 0;
    for (const char of word) hash = (hash * 31 + char.charCodeAt(0)) % 128;
    vector[hash]! += 1;
  }
  const norm = Math.hypot(...vector) || 1;
  return vector.map((value) => value / norm);
};

const commandsOf = (result: Awaited<ReturnType<typeof planLocally>>) => {
  if (!result || "message" in result) return null;
  return result.outcome.compiled.steps.flatMap((step) => step.commands);
};

describe("planLocally", () => {
  for (const [name, embed] of [
    ["with an embedder", fakeEmbed],
    ["by word rules (no embedder)", null],
  ] as const) {
    describe(name, () => {
      it("turns 'how is Ada connected to Babbage' into the path between the two nodes", async () => {
        const commands = commandsOf(await planLocally("how is Ada connected to Babbage", context, { embed }));
        expect(commands).toHaveLength(1);
        expect(commands![0]).toMatchObject({
          family: "traversal",
          kind: "applyEffect",
          action: "highlight",
          source: { kind: "path" },
        });
        expect(JSON.stringify(commands![0])).toContain("n:ada");
        expect(JSON.stringify(commands![0])).toContain("n:babbage");
      });

      it("turns 'what is around Ada' into a highlight of Ada's neighbours", async () => {
        const commands = commandsOf(await planLocally("what is around Ada", context, { embed }));
        expect(commands).toHaveLength(1);
        expect(commands![0]).toMatchObject({ family: "traversal", kind: "applyEffect", action: "highlight" });
        const text = JSON.stringify(commands![0]);
        expect(text).toContain("n:ada");
        expect(text).toContain("neighbors");
        expect(text).not.toContain("n:babbage");
      });

      it("gives no command for 'write me a poem'", async () => {
        expect(await planLocally("write me a poem", context, { embed })).toBeNull();
      });
    });
  }

  it("reads a name of several words as that name, not as its words", async () => {
    const many = [
      ...nodes,
      { id: "n:rate", label: "Learning Rate", type: "Note", properties: {} },
      { id: "n:ml", label: "Machine Learning", type: "Note", properties: {} },
      { id: "n:stats", label: "Statistics", type: "Note", properties: {} },
    ];
    const [command] = commandsOf(await planLocally("How is Machine Learning connected to Statistics?", { ...context, nodes: many }, { embed: null }))!;
    const text = JSON.stringify(command);
    expect(text).toContain("n:ml");
    expect(text).toContain("n:stats");
    expect(text).not.toContain("n:rate");
    expect(text.indexOf("n:ml")).toBeLessThan(text.indexOf("n:stats"));
  });

  it("never starts the Similar model for a question", async () => {
    expect(commandsOf(await planLocally("what is around Ada", context))).toHaveLength(1);
    expect(loadEmbedRunner).not.toHaveBeenCalled();
  });

  it("falls back to word rules when the embedder fails", async () => {
    const broken: Embed = async () => {
      throw new Error("no model");
    };
    expect(commandsOf(await planLocally("what is around Ada", context, { embed: broken }))).toHaveLength(1);
  });

  it("says so when the question names nothing in the Scene", async () => {
    expect(await planLocally("what is around Zed", context, { embed: null })).toEqual({
      message: expect.stringContaining("could not find"),
    });
  });

  it("says no path is drawn when the Scene has no route", async () => {
    const result = await planLocally("how is Ada connected to Babbage", context, { embed: null, sceneRoute: () => false });
    expect(result && "outcome" in result && result.outcome.plan.steps).toEqual([]);
  });

  it("reads the word rules", () => {
    expect(kindByWords("path between a and b")).toBe("connected");
    expect(kindByWords("what is near a")).toBe("around");
    expect(kindByWords("what is connected to a")).toBe("connected");
    expect(kindByWords("hello")).toBeNull();
  });
});
