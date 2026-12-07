// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { readObsidianIndex } from "../../../src/graph/vault/readObsidianIndex";
import { readVault } from "../../../src/graph/vault/readVault";
import type { VaultFile } from "../../../src/graph/vault/vaultBundle";

import { fakeIndexSnapshot } from "./fakeIndex";

const file = (path: string, text: string): VaultFile => ({ path, text, modified: 1, size: text.length });
const target = file("t.md", "# T");
const from = (front: string, body = "# H") => file("h.md", `---\n${front}\n---\n${body}`);

/** Both readers on one vault: the links of h.md to t.md, as `relation:label`. */
const both = (files: VaultFile[], keys: { up?: string[]; related?: string[] } = {}) => {
  const pick = (links: { source: string; relation: string; label?: string }[]) =>
    links.filter((link) => link.source === "h.md" && link.relation !== "contains").map((link) => `${link.relation}${link.label ? `:${link.label}` : ""}`).sort();
  const snapshot = { ...fakeIndexSnapshot("v", files), upKeys: keys.up, relatedKeys: keys.related };
  return [pick(readVault("v", files, [], keys).links), pick(readObsidianIndex(snapshot).links)];
};

describe("a link in a property is typed by its key", () => {
  it("up, related and any other key, in both readers", () => {
    for (const result of both([target, from("up: '[[t]]'")])) expect(result).toEqual(["up"]);
    for (const result of both([target, from("related: ['[[t]]']")])) expect(result).toEqual(["related"]);
    for (const result of both([target, from("map: '[[t]]'")])) expect(result).toEqual(["property:map"]);
  });

  it("matches keys case-insensitively", () => {
    for (const result of both([target, from("UP: '[[t]]'")])) expect(result).toEqual(["up"]);
    for (const result of both([target, from("Related: '[[t]]'")])) expect(result).toEqual(["related"]);
  });

  it("takes the keys from the settings", () => {
    const files = [target, from("parent: '[[t]]'")];
    for (const result of both(files, { up: ["Parent"] })) expect(result).toEqual(["up"]);
    for (const result of both(files, { related: ["parent"] })) expect(result).toEqual(["related"]);
    // A custom list replaces the default.
    for (const result of both([target, from("up: '[[t]]'")], { up: ["parent"] })) expect(result).toEqual(["property:up"]);
  });

  it("gives a target named in the body and a property both links", () => {
    for (const result of both([target, from("up: '[[t]]'", "See [[t]].")])) expect(result).toEqual(["links_to", "up"]);
  });

  it("leaves blocked_by as it was", () => {
    for (const result of both([target, from("blocked_by:\n  - '[[t]]'")])) expect(result).toEqual(["blocked_by"]);
  });
});
