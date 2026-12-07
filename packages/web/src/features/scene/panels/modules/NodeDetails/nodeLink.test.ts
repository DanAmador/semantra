import { describe, expect, it } from "vitest";

import { isWebAddress, nodeLink } from "./nodeLink";

describe("isWebAddress", () => {
  it("is an http or https address only", () => {
    expect(isWebAddress("https://github.com/acme/rocket/pull/1")).toBe(true);
    expect(isWebAddress("http://www.wikidata.org/entity/Q42")).toBe(true);
    expect(isWebAddress("javascript:alert(1)")).toBe(false);
    expect(isWebAddress("data:text/html,hi")).toBe(false);
    expect(isWebAddress("github.com/acme")).toBe(false);
    expect(isWebAddress("Fix fuel leak")).toBe(false);
    expect(isWebAddress(42)).toBe(false);
  });
});

describe("nodeLink", () => {
  it("opens a node at its url", () => {
    const attributes = { label: "Fix fuel leak", properties: { name: "Fix fuel leak", url: "https://github.com/acme/rocket/pull/2" } };
    expect(nodeLink("ds:pull:2", attributes)).toBe("https://github.com/acme/rocket/pull/2");
  });

  it("prefers the url to any other address it has, and never opens a picture", () => {
    const person = {
      properties: { avatarUrl: "https://avatars.githubusercontent.com/ada", url: "https://github.com/ada" },
    };
    expect(nodeLink("ds:person:ada", person)).toBe("https://github.com/ada");
    expect(nodeLink("ds:person:ada", { properties: { avatarUrl: "https://avatars.githubusercontent.com/ada" } })).toBeNull();
  });

  it("opens the first other web address among its properties when it has no url", () => {
    expect(nodeLink("n1", { properties: { title: "Paper", doi: "https://doi.org/10.1000/1" } })).toBe("https://doi.org/10.1000/1");
  });

  it("opens the node's own id when the id is a web address, as Wikidata's entities are", () => {
    expect(nodeLink("http://www.wikidata.org/entity/Q42", { properties: {} })).toBe("http://www.wikidata.org/entity/Q42");
  });

  it("is null for a node with no web address", () => {
    expect(nodeLink("n1", { properties: { url: "javascript:alert(1)", name: "x" } })).toBeNull();
    expect(nodeLink("n1", {})).toBeNull();
  });
});
