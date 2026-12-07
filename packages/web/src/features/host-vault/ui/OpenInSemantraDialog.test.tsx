// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/shared/config/staticMode", () => ({ isStaticMode: false }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), loading: vi.fn(), dismiss: vi.fn() } }));
vi.mock("../openInSemantra", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../openInSemantra")>()),
  signInThroughHost: vi.fn(async () => undefined),
}));

import { openHostSignIn, signInThroughHost, useOpenInSemantraStore } from "../openInSemantra";

import { OpenInSemantraDialog } from "./OpenInSemantraDialog";

describe("OpenInSemantraDialog (plugin spec §13)", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    useOpenInSemantraStore.setState({ signInOpen: false, pending: false });
  });

  it("offers the sign-in page's providers, each through the browser, in the owner's words", () => {
    render(<OpenInSemantraDialog />);
    expect(screen.queryByText("Sign in to open this vault in Semantra")).toBeNull();

    act(() => useOpenInSemantraStore.setState({ signInOpen: true, pending: true }));
    expect(screen.getByText("Sign in to open this vault in Semantra")).toBeTruthy();
    expect(
      screen.getByText("Your browser opens to sign in, then brings you back here. Nothing is uploaded until you are signed in."),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Continue with GitHub" }));
    expect(signInThroughHost).toHaveBeenCalledWith("github");
    expect(screen.getByRole("button", { name: "Continue with Google" })).toBeTruthy();
  });

  it("uses neutral words when nothing waits on the sign-in (the Account slot, the Save dialog)", () => {
    render(<OpenInSemantraDialog />);
    act(() => openHostSignIn());
    expect(screen.getByText("Sign in to Semantra")).toBeTruthy();
    expect(screen.getByText("Your browser opens to sign in, then brings you back here.")).toBeTruthy();
    expect(screen.queryByText(/open this vault|Nothing is uploaded/)).toBeNull();
  });

  it("says a sign-in that could not start did not finish", async () => {
    vi.mocked(signInThroughHost).mockResolvedValueOnce("did-not-start");
    useOpenInSemantraStore.setState({ signInOpen: true, pending: true });
    render(<OpenInSemantraDialog />);
    fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledWith("Sign-in did not finish. Try again."));
  });

  it("Cancel closes it, and Open in Semantra no longer waits", () => {
    useOpenInSemantraStore.setState({ signInOpen: true, pending: true });
    render(<OpenInSemantraDialog />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(useOpenInSemantraStore.getState()).toEqual({ signInOpen: false, pending: false });
  });
});
