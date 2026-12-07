// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/shared/auth/AuthProvider", () => ({ useAuth: () => ({ session: null }) }));

import { SaveWorkspaceDialog } from "./SaveWorkspaceDialog";

import { useOpenInSemantraStore } from "@/features/host-vault/hostSignInStore";
import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";

const renderDialog = (onOpenChange = vi.fn()) => {
  render(
    <MemoryRouter initialEntries={["/scene"]}>
      <SaveWorkspaceDialog open onOpenChange={onOpenChange} />
    </MemoryRouter>,
  );
  return onOpenChange;
};

afterEach(() => {
  cleanup();
  useOpenInSemantraStore.setState({ signInOpen: false, pending: false });
});

// F5: signed out, the Save dialog's Sign in. In a tab it goes to /login; inside Obsidian there is no
// /login to visit, so it opens the host's sign-in dialog (the system browser, R24).
describe("SaveWorkspaceDialog, signed out", () => {
  it("in a tab, Sign in is a link to the sign-in page", () => {
    renderDialog();
    const signIn = screen.getByRole("link", { name: "Sign in" });
    expect(signIn.getAttribute("href")).toBe("/login");
  });

  it("inside another app, Sign in closes the dialog and opens the host's sign-in, with no link to /login", () => {
    const undo = setHost({ ...browserHost, kind: "obsidian" });
    try {
      const onOpenChange = renderDialog();
      expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
      expect(onOpenChange).toHaveBeenCalledWith(false);
      expect(useOpenInSemantraStore.getState()).toEqual({ signInOpen: true, pending: false });
    } finally {
      undo();
    }
  });
});
