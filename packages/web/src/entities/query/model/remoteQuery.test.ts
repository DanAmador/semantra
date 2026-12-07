import { describe, expect, it } from "vitest";

import { remoteResultId, validateRemoteOperation } from "./remoteQuery";
describe("remote query plans", () => {
  it("derives remote results from query identity", () => expect(remoteResultId("query-42")).toBe("named:remote:query-42"));
  it("rejects invalid lookup depth", () => expect(() => validateRemoteOperation({ kind: "lookup", entity: { id: "Q42", label: "Douglas Adams" }, depth: 3 as never, direction: "both", limit: 80 })).toThrow("lookup depth must be 0, 1, or 2"));
  it("rejects a load within no roots", () => expect(() => validateRemoteOperation({ kind: "load", within: { roots: [] } })).toThrow("load within needs at least one root"));
  it("rejects a load within with hops other than 1 or 2", () => expect(() => validateRemoteOperation({ kind: "load", within: { roots: ["a"], hops: 3 as never } })).toThrow("load within hops must be 1 or 2"));
  it("rejects a load within with a depth that is not a whole number, 0 or more", () => {
    for (const depth of [-1, 1.5, Number.NaN]) {
      expect(() => validateRemoteOperation({ kind: "load", within: { roots: ["a"], depth } })).toThrow("load within depth must be a whole number");
    }
    expect(() => validateRemoteOperation({ kind: "load", within: { roots: ["a"], depth: 0 } })).not.toThrow();
  });
  it("accepts a load, whole or within roots", () => {
    expect(() => validateRemoteOperation({ kind: "load" })).not.toThrow();
    expect(() => validateRemoteOperation({ kind: "load", within: { roots: ["a"], hops: 2 } })).not.toThrow();
  });
});
