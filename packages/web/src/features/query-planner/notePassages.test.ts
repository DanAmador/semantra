import { ANSWER_LIMITS, AnswerRequestSchema } from "@semantra/core/api";
import { describe, expect, it, vi } from "vitest";

import { withPassages } from "./notePassages";

const node = (id: string) => ({ id, label: id, kind: "note" });
const at = (id: string) => ({ datasetId: "d", path: `${id}.md` });
const filler = Array.from({ length: 190 }, (_, i) => `filler${i}`).join(" ");

describe("withPassages", () => {
  it("sends the passage that shares the question's words, without the frontmatter", async () => {
    const text = `---\nbilling: provider\n---\n${filler}\n\nWe chose Stripe as the billing provider in May. ${filler}`;
    const [told] = await withPassages("Which billing provider did we choose?", [node("a")], at, async () => text);
    expect(told.text).toMatch(/^We chose Stripe/);
    expect(told.text!.length).toBeLessThanOrEqual(ANSWER_LIMITS.passage);
  });

  it("keeps the best few passages and every node, in order, within what the server takes", async () => {
    const nodes = Array.from({ length: 30 }, (_, i) => node(`n${i}`));
    const told = await withPassages("stripe billing", nodes, at, async ({ path }) =>
      path === "n29.md" ? "stripe billing" : "x".repeat(5000)
    );
    expect(told.map(({ id }) => id)).toEqual(nodes.map(({ id }) => id));
    expect(told.filter(({ text }) => text)).toHaveLength(ANSWER_LIMITS.passages);
    expect(told[29].text).toBe("stripe billing");
    expect(AnswerRequestSchema.safeParse({ question: "q", nodes: told, links: [] }).success).toBe(true);
  });

  it("leaves a node alone when it is no note or cannot be read", async () => {
    const read = vi.fn(async () => null);
    expect(await withPassages("q", [node("a"), node("b")], (id) => (id === "a" ? at(id) : null), read)).toEqual([node("a"), node("b")]);
    expect(read).toHaveBeenCalledTimes(1);
  });
});
