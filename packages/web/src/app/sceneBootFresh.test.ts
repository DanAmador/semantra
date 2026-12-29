// packages/web/src/app/sceneBootFresh.test.ts
import { describe, expect, it, vi } from "vitest";

const init = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/entities/query/lib/connectors", () => ({}));
vi.mock("@/features/github-connector/registerGithubConnector", () => ({ registerGithubConnector: () => undefined }));
vi.mock("@/features/obsidian-connector/registerObsidianConnector", () => ({ registerObsidianConnector: () => undefined }));
vi.mock("@/features/trustgraph-connector/registerTrustGraphConnector", () => ({ registerTrustGraphConnector: () => undefined }));
vi.mock("@/features/query-planner/registerAskPanel", () => ({ registerAskPanel: () => undefined }));
vi.mock("@/features/private-connectors/loadPrivateConnectorPacks", () => ({ loadPrivateConnectorPacks: async () => undefined }));
vi.mock("@/entities/query/lib/importedConnector/savedMappings", () => ({ loadSavedMappings: async () => undefined }));
vi.mock("@/features/scene/persistence/staticWorkspacePersistence", () => ({ initStaticWorkspacePersistence: init }));

import { bootScene } from "./sceneBoot";

describe("bootScene for an embedded Scene (plugin spec R7)", () => {
  it("never restores the browser Workspace when asked not to", async () => {
    await bootScene({ restoreWorkspace: false });
    expect(init).not.toHaveBeenCalled();
  });
});
