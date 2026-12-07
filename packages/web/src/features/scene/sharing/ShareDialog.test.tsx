// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const shareWorkspaceMock = vi.fn();
vi.mock("./sharedWorkspaceStore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./sharedWorkspaceStore")>();
  return { ...actual, shareWorkspace: shareWorkspaceMock };
});

const { configuredMock } = vi.hoisted(() => ({
  configuredMock: vi.fn((): boolean => true),
}));
vi.mock("@/shared/api/supabaseClient", () => ({
  isSupabaseConfigured: configuredMock,
  supabase: null,
}));
// Signed out: the link carries no imported files (its own suite: datasetCopies).
vi.mock("@/shared/auth/AuthProvider", () => ({ useAuth: () => ({ session: null }) }));

const { importedMock } = vi.hoisted(() => ({
  importedMock: vi.fn((): Array<{ name: string }> => []),
}));
vi.mock("@/features/scene/saved/datasetCopies", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/scene/saved/datasetCopies")>();
  return { ...actual, importedDatasetsInScene: importedMock };
});

const LEFT_OUT_BEFORE = /files you imported won.t be in this link/i;
const LEFT_OUT_AFTER = /imported files aren.t in this link/i;

const clickShareButton = () => {
  const btn = screen
    .getAllByRole("button")
    .find((b) => /^(share|try again)$/i.test(b.textContent?.trim() ?? ""));
  if (!btn) throw new Error("confirm button not found");
  fireEvent.click(btn);
};

describe("ShareDialog", () => {
  beforeEach(() => {
    shareWorkspaceMock.mockReset();
    configuredMock.mockReturnValue(true);
    importedMock.mockReturnValue([]);
    // Failures are logged with console.debug for whoever is debugging; keep
    // the test output clean.
    vi.spyOn(console, "debug").mockImplementation(() => {});
  });
  afterEach(async () => {
    // RTL has no auto-cleanup in this package (no global setup) — unmount
    // between renders so a prior dialog's DOM doesn't bleed into the next test.
    cleanup();
    // A vault Dataset a test added goes, even when the test failed (before the module reset, so
    // this is the store that test used).
    const { useImportedDatasetStore } = await import("@/entities/query/lib/importedConnector/datasetStore");
    useImportedDatasetStore.getState().clear();
    vi.resetModules();
    vi.useRealTimers();
    vi.restoreAllMocks();
    // @ts-expect-error -- jsdom's navigator.clipboard is not normally settable
    delete navigator.clipboard;
  });

  it("says a signed-out link leaves the person's own imported files out, before it exists", async () => {
    importedMock.mockReturnValue([{ name: "my-assembly" }]);
    const { ShareDialog } = await import("./ShareDialog");
    shareWorkspaceMock.mockResolvedValue({ slug: "abc123def456" });

    render(<ShareDialog open onOpenChange={vi.fn()} />);
    expect(screen.getByText(LEFT_OUT_BEFORE)).toBeTruthy();

    clickShareButton();
    expect(await screen.findByText(LEFT_OUT_AFTER)).toBeTruthy();
  });

  it("never says the bundled sample is left out: the visitor's browser downloads it", async () => {
    const { GRAPHIFY_SAMPLE } = await import("@/features/datasets/model/sampleGraphs");
    importedMock.mockReturnValue([{ name: GRAPHIFY_SAMPLE.name }]);
    const { ShareDialog } = await import("./ShareDialog");
    shareWorkspaceMock.mockResolvedValue({ slug: "abc123def456" });

    render(<ShareDialog open onOpenChange={vi.fn()} />);
    expect(screen.queryByText(LEFT_OUT_BEFORE)).toBeNull();

    clickShareButton();
    expect(await screen.findByText("Your link is ready.")).toBeTruthy();
    expect(screen.queryByText(LEFT_OUT_AFTER)).toBeNull();
  });

  // Plugin spec §13: a vault in the Workspace is shared only after an explicit confirmation.
  const PUBLIC_WORDS = "This will be public. Anyone with the link can open it. Note vectors are left out of the shared copy.";
  const shareButton = () =>
    screen.getAllByRole("button").find((b) => /^share$/i.test(b.textContent?.trim() ?? "")) as HTMLButtonElement;

  it("with a vault Dataset, keeps Share off until the public confirmation is ticked", async () => {
    const { OBSIDIAN_READY_MAPPING } = await import("@semantra/core");
    const { useImportedDatasetStore } = await import("@/entities/query/lib/importedConnector/datasetStore");
    useImportedDatasetStore.getState().add({
      id: "imported-vault-1",
      name: "Vault · Second Brain",
      files: [],
      readWith: { id: OBSIDIAN_READY_MAPPING.id, name: OBSIDIAN_READY_MAPPING.name },
    } as never);
    const { ShareDialog } = await import("./ShareDialog");
    shareWorkspaceMock.mockResolvedValue({ slug: "abc123def456" });

    render(<ShareDialog open onOpenChange={vi.fn()} />);
    const confirm = screen.getByRole("checkbox", { name: PUBLIC_WORDS });
    expect(shareButton().disabled).toBe(true);
    fireEvent.click(shareButton());
    expect(shareWorkspaceMock).not.toHaveBeenCalled();

    fireEvent.click(confirm);
    expect(shareButton().disabled).toBe(false);
    fireEvent.click(shareButton());
    expect(shareWorkspaceMock).toHaveBeenCalledTimes(1);
  });

  it("with no vault Dataset, asks for no confirmation and Share works as before", async () => {
    const { ShareDialog } = await import("./ShareDialog");
    shareWorkspaceMock.mockResolvedValue({ slug: "abc123def456" });

    render(<ShareDialog open onOpenChange={vi.fn()} />);
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByText(PUBLIC_WORDS)).toBeNull();
    expect(shareButton().disabled).toBe(false);
    fireEvent.click(shareButton());
    expect(shareWorkspaceMock).toHaveBeenCalledTimes(1);
  });

  it("does NOT publish on open — the POST fires only after confirm", async () => {
    const { ShareDialog } = await import("./ShareDialog");
    shareWorkspaceMock.mockResolvedValue({ slug: "abc123def456" });

    render(<ShareDialog open onOpenChange={vi.fn()} />);
    expect(shareWorkspaceMock).not.toHaveBeenCalled();

    clickShareButton();
    expect(shareWorkspaceMock).toHaveBeenCalledTimes(1);
  });

  it("shows the configured-message on a relation-missing (404) failure, never a silent close", async () => {
    const { ShareDialog, ShareError } = await import("./sharedWorkspaceStore").then(
      async (store) => ({
        ShareError: store.ShareError,
        ShareDialog: (await import("./ShareDialog")).ShareDialog,
      })
    );
    shareWorkspaceMock.mockRejectedValue(
      new ShareError("not-configured", "Failed to share scene: schema cache miss")
    );
    const onOpenChange = vi.fn();

    render(<ShareDialog open onOpenChange={onOpenChange} />);
    clickShareButton();

    expect(
      await screen.findByText("Sharing isn't configured in this build.")
    ).toBeTruthy();
    expect(onOpenChange).not.toHaveBeenCalled(); // did not silently close
  });

  // #64 (audit F23): "Mints a new immutable copy" is engine jargon. The owner's
  // wording says what happens in plain words and keeps the reassurance.
  it("explains sharing in plain words", async () => {
    const { ShareDialog } = await import("./ShareDialog");
    render(<ShareDialog open onOpenChange={vi.fn()} />);

    expect(
      screen.getByText(
        "Creates a public link to a copy of this scene. Your scene stays editable.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/mints|immutable/i)).toBeNull();
  });

  // Sharing polish: the visitor reads a sentence; the raw error goes to
  // console.debug for whoever is debugging.
  it("never shows raw server text when sharing fails, and logs it for debugging", async () => {
    const debug = vi.spyOn(console, "debug").mockImplementation(() => {});
    const { ShareDialog, ShareError } = await import("./sharedWorkspaceStore").then(
      async (store) => ({
        ShareError: store.ShareError,
        ShareDialog: (await import("./ShareDialog")).ShareDialog,
      }),
    );
    const raw = new ShareError("unknown", "Failed to share scene: new row violates row-level security");
    shareWorkspaceMock.mockRejectedValue(raw);

    render(<ShareDialog open onOpenChange={vi.fn()} />);
    clickShareButton();

    expect(
      await screen.findByText("Couldn't share this scene. Try again in a moment."),
    ).toBeTruthy();
    expect(screen.queryByText(/row-level security/)).toBeNull();
    expect(debug).toHaveBeenCalledWith(expect.any(String), raw);
  });

  it("surfaces the share URL on success", async () => {
    const { ShareDialog } = await import("./ShareDialog");
    shareWorkspaceMock.mockResolvedValue({ slug: "abc123def456" });

    render(<ShareDialog open onOpenChange={vi.fn()} />);
    clickShareButton();

    const linkInput = (await screen.findByLabelText("Share link")) as HTMLInputElement;
    expect(linkInput.value).toContain("shared/abc123def456");
  });

  it("shows the honest gated state when Supabase env is absent (visible-but-gated)", async () => {
    configuredMock.mockReturnValue(false);
    const { ShareDialog } = await import("./ShareDialog");
    render(<ShareDialog open onOpenChange={() => {}} />);
    await screen.findByText("Sharing isn't configured in this build.");
    // No confirm affordance in a gated build — sharing must be impossible, not just failing.
    const confirm = screen
      .getAllByRole("button")
      .find((b) => /^(share|try again)$/i.test(b.textContent?.trim() ?? ""));
    expect(confirm).toBeUndefined();
    expect(shareWorkspaceMock).not.toHaveBeenCalled();
  });

  it("clears the copy-reset timer on unmount (no leaked setTimeout)", async () => {
    const { ShareDialog } = await import("./ShareDialog");
    shareWorkspaceMock.mockResolvedValue({ slug: "abc123def456" });

    // jsdom has no real clipboard/execCommand backend; stub `writeText` so the
    // copy handler resolves cleanly instead of falling through to the
    // execCommand fallback (which throws in jsdom and would otherwise surface
    // as an unrelated unhandled rejection in this test).
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: writeTextMock },
      configurable: true,
    });

    const { unmount } = render(<ShareDialog open onOpenChange={vi.fn()} />);
    clickShareButton();
    // Flush the resolved shareWorkspace promise so the dialog reaches the
    // success phase (with the copy button).
    await screen.findByLabelText("Share link");

    // Spy on the real timer APIs (rather than vi fake timers) so unrelated
    // timers scheduled elsewhere in the tree (e.g. Radix focus/dismiss
    // handling) don't make the assertion fragile — we isolate the exact
    // 2000ms copy-reset timer by its delay.
    const setTimeoutSpy = vi.spyOn(window, "setTimeout");
    const copyBtn = screen.getByLabelText("Copy link");
    fireEvent.click(copyBtn);

    const copyTimerCallIndex = setTimeoutSpy.mock.calls.findIndex(
      ([, delay]) => delay === 2000
    );
    expect(copyTimerCallIndex).toBeGreaterThanOrEqual(0);
    const copyTimerId = setTimeoutSpy.mock.results[copyTimerCallIndex]!.value;

    const clearTimeoutSpy = vi.spyOn(window, "clearTimeout");
    unmount();
    // Unmounting must clear the pending copy-reset timer — no leaked timer.
    expect(clearTimeoutSpy).toHaveBeenCalledWith(copyTimerId);
  });
});
