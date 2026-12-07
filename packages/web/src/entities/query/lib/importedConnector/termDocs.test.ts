import { describe, expect, it } from "vitest";

import { rememberTermDocs, termDocOf } from "./termDocs";

describe("the term docs kept in memory by text digest (059)", () => {
  it("remembers a doc for each digest, and knows none it was not given", () => {
    expect(termDocOf("td-a")).toBeUndefined();
    rememberTermDocs([{ digest: "td-a", text: "Zebras graze on the savanna." }]);
    expect(termDocOf("td-a")!.length).toBeGreaterThan(0);
    expect(termDocOf("td-a")!.counts.size).toBeGreaterThan(0);
  });

  it("keeps the doc it has for a digest, since the digest names the text", () => {
    rememberTermDocs([{ digest: "td-b", text: "first reading" }]);
    const first = termDocOf("td-b");
    rememberTermDocs([{ digest: "td-b", text: "first reading" }]);
    expect(termDocOf("td-b")).toBe(first);
  });
});
