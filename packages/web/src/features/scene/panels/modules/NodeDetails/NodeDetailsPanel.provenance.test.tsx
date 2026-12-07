// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./WikidataProvenanceSection", () => ({
  WikidataProvenanceSection: () => <div>run provenance</div>,
}));

import { NodeProvenanceTabBody } from "./NodeDetailsPanel";

import type { ConnectorDefinition } from "@/entities/query/model/connector";

afterEach(cleanup);

const owner = (materialization: ConnectorDefinition["materialization"]) =>
  ({ materialization }) as ConnectorDefinition;

const renderBody = (connector: ConnectorDefinition | undefined, sourceName?: string) =>
  render(
    <NodeProvenanceTabBody
      owner={connector}
      properties={{}}
      nodeSourceName={sourceName}
    />,
  );

describe("NodeProvenanceTabBody", () => {
  it("an imported node gets a local note", () => {
    renderBody(owner("client-import"), "obsidian-library-linker");
    expect(screen.getByText(/From obsidian-library-linker, a file imported in this browser session/)).toBeTruthy();
    expect(screen.queryByText("run provenance")).toBeNull();
  });

  it("a live-fetched node shows its run provenance", () => {
    renderBody(owner("client-fetch"));
    expect(screen.getByText("run provenance")).toBeTruthy();
  });

  it("a node no connector owns says none fetched it", () => {
    renderBody(undefined);
    expect(screen.getByText("No Connector brought this node into the Scene.")).toBeTruthy();
  });
});
