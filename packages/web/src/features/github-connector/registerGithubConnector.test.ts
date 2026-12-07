import { describe, expect, it } from "vitest";

import { loadCommitsAction } from "./loadCommitsAction";
import { GITHUB_CONNECTOR_ENTRY_ID, registerGithubConnector } from "./registerGithubConnector";
import { GithubConnectPane } from "./ui/GithubConnectPane";

import { importedNodeActions } from "@/entities/query/lib/importedConnector/nodeActions";
import { connectorEntries } from "@/entities/query/model/connectorEntries";
import { connectPaneFor } from "@/features/connectors/connectPanes";

describe("registerGithubConnector", () => {
  it("registers the GitHub entry's pane and Load commits, once however often it is called", () => {
    registerGithubConnector();
    registerGithubConnector();
    expect(connectPaneFor(GITHUB_CONNECTOR_ENTRY_ID)).toBe(GithubConnectPane);
    expect(importedNodeActions().filter((action) => action.id === loadCommitsAction.id)).toEqual([loadCommitsAction]);
  });

  it("names the GitHub entry that takes a connection", () => {
    const entry = connectorEntries().find((candidate) => candidate.id === GITHUB_CONNECTOR_ENTRY_ID);
    expect(entry?.takes.kind).toBe("connect");
  });
});
