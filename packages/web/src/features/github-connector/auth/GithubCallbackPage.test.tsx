// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ finishGithubAuthorize: vi.fn() }));
vi.mock("./githubAuth", () => auth);

import { GithubCallbackPage } from "./GithubCallbackPage";

import { useDatasetsDrawerStore } from "@/features/datasets/drawer/datasetsDrawerStore";

const Where = () => {
  const location = useLocation();
  return <p data-testid="where">{location.pathname + location.search}</p>;
};

const renderAt = (url: string) =>
  render(
    <StrictMode>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/connect/github" element={<GithubCallbackPage />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </StrictMode>,
  );

describe("GithubCallbackPage", () => {
  beforeEach(() => {
    auth.finishGithubAuthorize.mockReset();
    useDatasetsDrawerStore.setState({ open: false, face: "scene", openedEntryId: null });
  });
  afterEach(cleanup);

  it("finishes once, then returns with the drawer open on the GitHub entry", async () => {
    auth.finishGithubAuthorize.mockResolvedValue({ returnTo: "/scene?x=1" });
    renderAt("/connect/github?code=c&state=s");

    expect(screen.getByText("Connecting GitHub…")).toBeTruthy();
    expect((await screen.findByTestId("where")).textContent).toBe("/scene?x=1");
    expect(auth.finishGithubAuthorize).toHaveBeenCalledTimes(1);
    expect((auth.finishGithubAuthorize.mock.calls[0]![0] as URLSearchParams).get("code")).toBe("c");
    expect(useDatasetsDrawerStore.getState()).toMatchObject({
      open: true,
      face: "library",
      openedEntryId: "connector:github",
    });
  });

  it("a failure says why, with a way back to the Scene", async () => {
    auth.finishGithubAuthorize.mockRejectedValue(new Error("This GitHub sign-in did not start here."));
    renderAt("/connect/github?code=c&state=s");

    expect((await screen.findByRole("alert")).textContent).toContain("This GitHub sign-in did not start here.");
    expect(screen.getByRole("link", { name: "Back to the Scene" }).getAttribute("href")).toBe("/scene");
  });
});
