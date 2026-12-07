// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { RequireAuth } from "./RequireAuth";

type Session = { user: { id: string; email: string | null } } | null;
const auth = vi.hoisted(() => ({ session: null as Session, loading: false }));
vi.mock("@/shared/auth/AuthProvider", () => ({ useAuth: () => auth }));

/** The sign-in page, showing where the gate said the visitor was going. */
const SignIn = () => {
  const state = useLocation().state as { from?: { pathname?: string } } | null;
  return <p>{`Sign in, then ${state?.from?.pathname ?? "nowhere"}`}</p>;
};

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/login" element={<SignIn />} />
        <Route element={<RequireAuth />}>
          <Route path="/account" element={<p>Account page</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );

afterEach(() => {
  cleanup();
  auth.session = null;
  auth.loading = false;
});

// The gate alone, with no layout of its own (#178): what it wraps renders as it is.
describe("RequireAuth", () => {
  it("sends a visitor with no session to sign in, remembering where they were going", () => {
    renderAt("/account");
    expect(screen.getByText("Sign in, then /account")).toBeTruthy();
    expect(screen.queryByText("Account page")).toBeNull();
  });

  it("renders the route inside it, and nothing else, once there is a session", () => {
    auth.session = { user: { id: "dev", email: null } };
    const { container } = renderAt("/account");
    expect(container.innerHTML).toBe("<p>Account page</p>");
  });

  it("renders nothing while the session is not known yet", () => {
    auth.loading = true;
    const { container } = renderAt("/account");
    expect(container.innerHTML).toBe("");
  });
});
