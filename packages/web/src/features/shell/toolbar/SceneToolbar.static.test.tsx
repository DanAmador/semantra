// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SceneToolbar } from "./SceneToolbar";

import { SceneFitProvider, fitForWidth } from "@/features/shell/zones/sceneFit";

vi.mock("@/shared/config/staticMode", () => ({ isStaticMode: true }));
vi.mock("@/shared/auth/AuthProvider", () => ({ useAuth: () => ({ session: null, loading: false }) }));

afterEach(cleanup);

describe("SceneToolbar in the static demo", () => {
  // #170 deleted the signup button that used to close the bar; the account slot (#218) stays out of
  // the static build until static mode retires: it has no accounts, only its guest session. The bar ends
  // on More actions, which holds the shortcuts and no Sign in.
  it("ends with More actions, whose menu has Keyboard shortcuts and no Sign in", () => {
    render(
      <MemoryRouter>
        <SceneToolbar />
      </MemoryRouter>,
    );
    const buttons = screen.getAllByRole("button");
    expect(buttons.at(-1)?.getAttribute("aria-label")).toBe("More actions");
    fireEvent.click(buttons.at(-1)!);
    expect(screen.getByRole("button", { name: "Keyboard shortcuts" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Account/ })).toBeNull();
  });

  it("folds no Save and no account into the overflow either", () => {
    render(
      <MemoryRouter>
        <SceneFitProvider value={fitForWidth(17.25)}>
          <SceneToolbar />
        </SceneFitProvider>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
    expect(screen.getByRole("button", { name: "Keyboard shortcuts" })).toBeTruthy();
  });
});
