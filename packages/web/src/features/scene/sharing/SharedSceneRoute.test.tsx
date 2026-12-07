// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { loadSharedWorkspace, hydrateWorkspace, parseWorkspaceDocV1, runSceneRestore, configured } = vi.hoisted(() => ({
  loadSharedWorkspace: vi.fn(),
  hydrateWorkspace: vi.fn(),
  parseWorkspaceDocV1: vi.fn(),
  runSceneRestore: vi.fn(),
  configured: vi.fn(() => true),
}));

vi.mock("@/features/scene/sharing/sharedWorkspaceStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./sharedWorkspaceStore")>()),
  loadSharedWorkspace,
}));
vi.mock("@/entities/workspace/workspaceDoc", () => ({ hydrateWorkspace, parseWorkspaceDocV1 }));
vi.mock("@/features/scene/query-explorer/restoreScene", () => ({ runSceneRestore }));
vi.mock("@/features/scene/SceneRoute", () => ({ SceneRoute: () => <div>scene</div> }));
vi.mock("@/shared/api/supabaseClient", () => ({ isSupabaseConfigured: configured, supabase: null }));
vi.mock("@/entities/brain/store", () => ({
  useGraphStore: { getState: () => ({ requestResync: vi.fn() }) },
}));

const { SharedLoadError, SharedWorkspaceNotFoundError } = await import("./sharedWorkspaceStore");
const { SharedSceneRoute } = await import("./SharedSceneRoute");
const { useSceneSessionStore } = await import("@/features/scene/state/sceneSessionStore");

const open = () =>
  render(
    <MemoryRouter initialEntries={["/shared/abc123"]}>
      <Routes>
        <Route path="/shared/:slug" element={<SharedSceneRoute />} />
      </Routes>
    </MemoryRouter>,
  );

// Sharing polish: whoever opens a link must never read raw server or engine
// text. Each failure is a plain sentence; the raw error goes to console.debug.
describe("SharedSceneRoute failures", () => {
  let debug: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    loadSharedWorkspace.mockReset();
    hydrateWorkspace.mockReset().mockResolvedValue(undefined);
    parseWorkspaceDocV1.mockReset().mockImplementation((doc: unknown) => doc);
    runSceneRestore.mockReset().mockResolvedValue(undefined);
    configured.mockReturnValue(true);
    debug = vi.spyOn(console, "debug").mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    debug.mockRestore();
  });

  it("says a missing link is missing", async () => {
    loadSharedWorkspace.mockRejectedValue(new SharedWorkspaceNotFoundError("abc123"));
    open();
    expect(
      await screen.findByText("This shared scene couldn't be found. The link may be wrong or removed."),
    ).toBeTruthy();
  });

  // A dead-ended visitor still gets one way into the product: a plain link to
  // the app root (#170 replaced the signup button that used to sit here).
  it("offers a plain link into the app from the error screen", async () => {
    loadSharedWorkspace.mockRejectedValue(new SharedWorkspaceNotFoundError("abc123"));
    open();

    const link = await screen.findByRole("link", { name: "Open Semantra" });
    expect(link.getAttribute("href")).toBe("/");
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("shows a plain sentence, not the raw database text, and logs the raw error for debugging", async () => {
    const raw = new SharedLoadError("unknown", "Failed to load shared scene: permission denied for table");
    loadSharedWorkspace.mockRejectedValue(raw);
    open();

    expect(
      await screen.findByText("Couldn't open this shared scene. Try again in a moment."),
    ).toBeTruthy();
    expect(screen.queryByText(/permission denied/)).toBeNull();
    expect(debug).toHaveBeenCalledWith(expect.any(String), raw);
  });

  // The row loaded, but the document's version or shape check rejected it
  // (an older document version or query shape). That used to print
  // "Unsupported workspace document version: 2" at the visitor.
  it("says a scene this version cannot read cannot be opened, without the parser's words", async () => {
    loadSharedWorkspace.mockResolvedValue({ version: 2 });
    parseWorkspaceDocV1.mockImplementation(() => {
      throw new Error("Unsupported workspace document version: 2");
    });
    open();

    expect(
      await screen.findByText("This shared scene can't be opened in this version of Semantra."),
    ).toBeTruthy();
    expect(screen.queryByText(/Unsupported/)).toBeNull();
    expect(hydrateWorkspace).not.toHaveBeenCalled();
  });

  // Review Important 2: only the version and shape check means "this version".
  // A failure while RESTORING a document that parsed fine is a bug or an edge
  // case, not a version mismatch, so it gets the safe generic sentence.
  it("does not blame the version for a restore failure on a document that parsed fine", async () => {
    loadSharedWorkspace.mockResolvedValue({ version: 1, sources: [], namedQueries: [] });
    hydrateWorkspace.mockRejectedValue(new Error("attachSource: cannot read properties of undefined"));
    open();

    expect(
      await screen.findByText("Couldn't open this shared scene. Try again in a moment."),
    ).toBeTruthy();
    expect(screen.queryByText(/version of Semantra/)).toBeNull();
  });

  it("opens the scene when everything loads", async () => {
    loadSharedWorkspace.mockResolvedValue({ version: 1, sources: [], namedQueries: [] });
    open();
    expect(await screen.findByText("scene")).toBeTruthy();
  });
});

// Settings (#178) is a page a visitor can leave the Scene for. Coming back to the share with the
// browser's Back remounts this route; loading the share again would wipe the visitor's fork.
describe("SharedSceneRoute coming back to an open fork", () => {
  beforeEach(() => {
    loadSharedWorkspace.mockReset().mockResolvedValue({ version: 1, sources: [], namedQueries: [] });
    hydrateWorkspace.mockReset().mockResolvedValue(undefined);
    parseWorkspaceDocV1.mockReset().mockImplementation((doc: unknown) => doc);
    runSceneRestore.mockReset().mockResolvedValue(undefined);
    configured.mockReturnValue(true);
  });

  afterEach(() => {
    cleanup();
    useSceneSessionStore.setState({ sceneOpen: false, sceneVisible: false, originSlug: null });
  });

  it("keeps the fork instead of loading the share again", async () => {
    open();
    await screen.findByText("scene");
    expect(loadSharedWorkspace).toHaveBeenCalledTimes(1);
    // AppShell shows the Scene layer; the visitor then edits, leaves and comes back.
    useSceneSessionStore.getState().showScene();
    cleanup();

    open();
    expect(screen.getByText("scene")).toBeTruthy();
    expect(loadSharedWorkspace).toHaveBeenCalledTimes(1);
    expect(hydrateWorkspace).toHaveBeenCalledTimes(1);
  });

  it("loads the share again once the Scene was closed", async () => {
    open();
    await screen.findByText("scene");
    useSceneSessionStore.setState({ sceneOpen: false });
    cleanup();

    open();
    await screen.findByText("scene");
    expect(loadSharedWorkspace).toHaveBeenCalledTimes(2);
  });
});
