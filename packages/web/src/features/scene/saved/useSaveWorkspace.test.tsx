// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/shared/config/staticMode", () => ({ isStaticMode: false }));

const m = vi.hoisted(() => ({
  saveOver: vi.fn(),
  session: { isStub: false } as { isStub: boolean } | null,
  toast: { loading: vi.fn(() => "t"), success: vi.fn(), error: vi.fn(), dismiss: vi.fn() },
}));

vi.mock("./saveWorkspace", () => ({ saveOverWorkspace: m.saveOver }));
vi.mock("sonner", () => ({ toast: m.toast }));
vi.mock("@/shared/auth/AuthProvider", () => ({ useAuth: () => ({ session: m.session }) }));

import { useSaveWorkspace } from "./useSaveWorkspace";

import { SavedWorkspaceError } from "@/features/saved-workspaces/savedWorkspaceApi";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";

beforeEach(() => {
  m.saveOver.mockReset().mockResolvedValue({ id: "w1" });
  Object.values(m.toast).forEach((f) => f.mockClear());
  m.session = { isStub: false };
  useSceneSessionStore.setState({ savedWorkspace: { id: "w1", name: "Bridges" } });
});
afterEach(cleanup);

describe("useSaveWorkspace", () => {
  it("saves over the held Workspace at once, without the dialog", async () => {
    const { result } = renderHook(() => useSaveWorkspace());
    act(() => result.current.save());
    await waitFor(() => expect(m.toast.success).toHaveBeenCalled());
    expect(m.saveOver).toHaveBeenCalledWith("w1");
    expect(result.current.dialogOpen).toBe(false);
  });

  it("opens the dialog when the Scene holds no saved Workspace", () => {
    useSceneSessionStore.setState({ savedWorkspace: null });
    const { result } = renderHook(() => useSaveWorkspace());
    act(() => result.current.save());
    expect(result.current.dialogOpen).toBe(true);
    expect(m.saveOver).not.toHaveBeenCalled();
  });

  it("not-found: forgets the Workspace and opens the dialog to save it as a new one", async () => {
    m.saveOver.mockRejectedValue(new SavedWorkspaceError("not-found", "gone"));
    const { result } = renderHook(() => useSaveWorkspace());
    act(() => result.current.save());
    await waitFor(() => expect(result.current.dialogOpen).toBe(true));
    expect(useSceneSessionStore.getState().savedWorkspace).toBeNull();
    expect(m.toast.error).not.toHaveBeenCalled();
  });

  it("any other failure toasts the error and keeps the Workspace", async () => {
    m.saveOver.mockRejectedValue(new SavedWorkspaceError("unavailable", "down"));
    const { result } = renderHook(() => useSaveWorkspace());
    act(() => result.current.save());
    await waitFor(() => expect(m.toast.error).toHaveBeenCalled());
    expect(useSceneSessionStore.getState().savedWorkspace).toEqual({ id: "w1", name: "Bridges" });
    expect(result.current.dialogOpen).toBe(false);
  });
});
