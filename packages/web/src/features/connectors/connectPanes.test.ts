import { describe, expect, it } from "vitest";

import { connectPaneFor, registerConnectPane, type ConnectPaneProps } from "./connectPanes";

const PaneA = (_props: ConnectPaneProps) => null;
const PaneB = (_props: ConnectPaneProps) => null;

describe("connect panes", () => {
  it("has no pane for an entry nobody registered", () => {
    expect(connectPaneFor("nobody")).toBeUndefined();
  });

  it("gives back the pane registered for an entry, and forgets it when taken back", () => {
    const takeBack = registerConnectPane("acme", PaneA);
    expect(connectPaneFor("acme")).toBe(PaneA);
    takeBack();
    expect(connectPaneFor("acme")).toBeUndefined();
  });

  it("replaces a pane registered again, and an old take-back leaves the new one alone", () => {
    const takeBackA = registerConnectPane("acme", PaneA);
    const takeBackB = registerConnectPane("acme", PaneB);
    expect(connectPaneFor("acme")).toBe(PaneB);
    takeBackA();
    expect(connectPaneFor("acme")).toBe(PaneB);
    takeBackB();
    expect(connectPaneFor("acme")).toBeUndefined();
  });
});
