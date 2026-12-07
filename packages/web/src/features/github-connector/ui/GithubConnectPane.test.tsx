// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  connected: false,
  githubAppStatus: vi.fn(),
  startGithubAuthorize: vi.fn(),
  disconnectGithub: vi.fn(),
}));
vi.mock("../auth/githubAuth", () => ({
  githubAppStatus: auth.githubAppStatus,
  startGithubAuthorize: auth.startGithubAuthorize,
  disconnectGithub: auth.disconnectGithub,
  githubInstallUrl: (slug: string) => `https://github.com/apps/${slug}/installations/select_target`,
  useGithubConnected: () => auth.connected,
}));

const gh = vi.hoisted(() => ({ client: { GET: vi.fn() }, fetchPage: vi.fn() }));
const session = vi.hoisted(() => ({ anonymous: false }));
vi.mock("../githubSession", () => ({
  githubClient: () => gh,
  withGithubAccess: (run: (access: unknown) => Promise<unknown>) =>
    run({ gh, exact: !session.anonymous, graphql: !session.anonymous, anonymous: session.anonymous }),
}));

const fetching = vi.hoisted(() => ({
  fetchRepositoryBundle: vi.fn(),
  refreshBundle: vi.fn(),
  fetchOlderReleases: vi.fn(),
}));
vi.mock("../bundle/fetchBundle", () => fetching);

const dataset = vi.hoisted(() => ({
  importGithubBundle: vi.fn(),
  isGithubDataset: vi.fn(),
  readGithubBundle: vi.fn(),
  replaceGithubBundle: vi.fn(),
}));
vi.mock("../githubDataset", () => dataset);

const timeline = vi.hoisted(() => ({ buildReleaseTimeline: vi.fn() }));
vi.mock("../timeline/releaseTimeline", () => timeline);

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { GithubRateLimitError } from "../api/githubFetch";

import { GithubConnectPane } from "./GithubConnectPane";

import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import type { ConnectorEntry } from "@/entities/query/model/connectorEntries";
import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";

const ENTRY = {
  id: "github",
  name: "GitHub",
  kind: "official",
  takes: { kind: "connect" },
  working: { by: "fetching", connectorId: "imported" },
} satisfies ConnectorEntry;

const repository = (id: number, fullName: string, isPrivate = false) => ({
  id,
  full_name: fullName,
  name: fullName.split("/")[1],
  owner: { login: fullName.split("/")[0] },
  private: isPrivate,
});

/** GitHub's two listing endpoints, answering with these installations and their repositories. */
const listing = (byInstallation: Record<number, ReturnType<typeof repository>[]>) => {
  gh.client.GET.mockImplementation(async (path: string, options: { params: { path?: { installation_id: number } } }) => {
    const response = new Response(null, { status: 200 });
    if (path === "/user/installations") {
      const installations = Object.keys(byInstallation).map((id) => ({ id: Number(id) }));
      return { data: { total_count: installations.length, installations }, response };
    }
    const repositories = byInstallation[options.params.path!.installation_id] ?? [];
    return { data: { total_count: repositories.length, repositories }, response };
  });
};

const BUNDLE = { repository: [{ id: "repo:1", name: "acme/one" }], releases: [], pulls: [], people: [], commits: [] };

const renderPane = () => render(<GithubConnectPane entry={ENTRY} />);

describe("GithubConnectPane", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.connected = false;
    session.anonymous = false;
    auth.githubAppStatus.mockResolvedValue({ configured: true, clientId: "Iv1", slug: "semantra" });
    auth.startGithubAuthorize.mockResolvedValue(undefined);
    dataset.isGithubDataset.mockReturnValue(false);
    useImportedDatasetStore.getState().clear();
  });
  afterEach(cleanup);

  it("says so when this server has no GitHub App", async () => {
    auth.githubAppStatus.mockResolvedValue({ configured: false });
    renderPane();
    expect(screen.getByText("Checking GitHub…")).toBeTruthy();
    expect(await screen.findByText("Private repositories need GitHub to be set up on this server.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Connect GitHub" })).toBeNull();
  });

  it("offers to connect, saying what it asks for, and leaves for GitHub from where the person is", async () => {
    window.history.replaceState(null, "", "/scene?ws=1");
    renderPane();
    const connect = await screen.findByRole("button", { name: "Connect GitHub" });
    expect(screen.getByText(/read-only access to the repositories you choose/)).toBeTruthy();
    fireEvent.click(connect);
    expect(auth.startGithubAuthorize).toHaveBeenCalledWith("/scene?ws=1");
    expect(gh.client.GET).not.toHaveBeenCalled();
  });

  // F3: inside Obsidian, Connect would send Obsidian's own window to GitHub. A token kept from
  // before still works (the connected path), and a pasted address still comes in without one.
  it("offers no Connect inside another app and never leaves the window", async () => {
    const assign = vi.fn();
    vi.spyOn(window, "location", "get").mockReturnValue({ ...window.location, assign } as Location);
    const undo = setHost({ ...browserHost, kind: "obsidian" });
    try {
      renderPane();
      expect(await screen.findByText(/public repositories/i)).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Connect GitHub" })).toBeNull();
      expect(auth.startGithubAuthorize).not.toHaveBeenCalled();
      expect(assign).not.toHaveBeenCalled();
    } finally {
      undo();
      vi.restoreAllMocks();
    }
  });

  it("lists the repositories of every installation once connected, with a filter past eight", async () => {
    auth.connected = true;
    listing({
      1: [repository(10, "acme/one", true), ...Array.from({ length: 5 }, (_, i) => repository(20 + i, `acme/tool-${i}`))],
      2: [repository(10, "acme/one", true), repository(30, "dana/notes"), repository(31, "dana/site"), repository(32, "dana/cli")],
    });
    renderPane();
    const list = await screen.findByRole("list", { name: "Your repositories on GitHub" });
    // acme/one is listed once though both installations reach it.
    expect(list.querySelectorAll("li")).toHaveLength(9);
    expect(screen.getAllByText("Private")).toHaveLength(1);
    const install = screen.getByRole("link", { name: /Add repositories on GitHub/ });
    expect(install.getAttribute("href")).toBe("https://github.com/apps/semantra/installations/select_target");
    expect(install.getAttribute("target")).toBe("_blank");
    expect(install.getAttribute("rel")).toContain("noopener");

    fireEvent.change(screen.getByRole("textbox", { name: "Filter repositories" }), { target: { value: "DANA/" } });
    expect(screen.getByRole("list", { name: "Your repositories on GitHub" }).querySelectorAll("li")).toHaveLength(3);
    fireEvent.change(screen.getByRole("textbox", { name: "Filter repositories" }), { target: { value: "nothing" } });
    expect(screen.getByText("No repository matches “nothing”.")).toBeTruthy();
  });

  it("has no filter for a few repositories, and Disconnect forgets the connection", async () => {
    auth.connected = true;
    listing({ 1: [repository(10, "acme/one")] });
    renderPane();
    await screen.findByRole("button", { name: /acme\/one/ });
    expect(screen.queryByRole("textbox", { name: "Filter repositories" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    expect(auth.disconnectGithub).toHaveBeenCalledTimes(1);
  });

  it("explains, with the install link, when the App is installed nowhere the person can see", async () => {
    auth.connected = true;
    listing({});
    renderPane();
    expect(await screen.findByText(/not installed on any of your accounts/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /Install the GitHub App/ }).getAttribute("href")).toContain("/apps/semantra/");
  });

  it("fetches a picked repository with its progress in view, imports it and draws its Timeline", async () => {
    auth.connected = true;
    listing({ 1: [repository(10, "acme/one"), repository(11, "acme/two")] });
    let finish!: (bundle: typeof BUNDLE) => void;
    fetching.fetchRepositoryBundle.mockImplementation(
      (_gh: unknown, options: { onProgress: (words: string) => void }) =>
        new Promise((resolve) => {
          options.onProgress("Reading the releases of acme/one…");
          finish = resolve;
        }),
    );
    dataset.importGithubBundle.mockResolvedValue("imported-acme-one-1");
    renderPane();
    fireEvent.click(await screen.findByRole("button", { name: /acme\/one/ }));

    expect(fetching.fetchRepositoryBundle).toHaveBeenCalledWith(gh, expect.objectContaining({ owner: "acme", repo: "one" }));
    expect(screen.getByText("Reading the releases of acme/one…")).toBeTruthy();
    expect((screen.getByRole("button", { name: /acme\/two/ }) as HTMLButtonElement).disabled).toBe(true);

    await act(async () => finish(BUNDLE));
    expect(dataset.importGithubBundle).toHaveBeenCalledWith(BUNDLE);
    expect(timeline.buildReleaseTimeline).toHaveBeenCalledWith("imported-acme-one-1", BUNDLE);
    expect(toast.success).toHaveBeenCalledWith("acme/one is in the Scene, with a Timeline of its releases", undefined);
    expect((screen.getByRole("button", { name: /acme\/two/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("says how long GitHub asks to wait when the rate limit is reached", async () => {
    auth.connected = true;
    listing({ 1: [repository(10, "acme/one")] });
    fetching.fetchRepositoryBundle.mockRejectedValue(new GithubRateLimitError(Date.now() + 60_000));
    renderPane();
    fireEvent.click(await screen.findByRole("button", { name: /acme\/one/ }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(toast.error.mock.calls[0]![0]).toMatch(/^GitHub asks to wait until .+\.$/);
    expect(dataset.importGithubBundle).not.toHaveBeenCalled();
    expect(timeline.buildReleaseTimeline).not.toHaveBeenCalled();
  });

  it("refreshes a GitHub Dataset of this session in place and draws its Timeline again", async () => {
    auth.connected = true;
    listing({ 1: [repository(10, "acme/one")] });
    useImportedDatasetStore.getState().add({ id: "imported-acme-one-1", name: "GitHub · acme/one" } as never);
    dataset.isGithubDataset.mockImplementation((id: string) => id === "imported-acme-one-1");
    dataset.readGithubBundle.mockReturnValue(BUNDLE);
    const next = { ...BUNDLE, releases: [{ id: "release:1" }] };
    fetching.refreshBundle.mockResolvedValue(next);
    fetching.fetchOlderReleases.mockResolvedValue(next);
    dataset.replaceGithubBundle.mockResolvedValue(undefined);
    renderPane();

    fireEvent.click(await screen.findByRole("button", { name: "Refresh GitHub · acme/one" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("acme/one is up to date", undefined));
    expect(fetching.refreshBundle).toHaveBeenCalledWith(gh, BUNDLE, undefined, expect.objectContaining({ exact: true, graphql: true }));
    expect(dataset.replaceGithubBundle).toHaveBeenCalledWith("imported-acme-one-1", next);
    expect(timeline.buildReleaseTimeline).toHaveBeenCalledWith("imported-acme-one-1", next);

    fireEvent.click(screen.getByRole("button", { name: "Load older releases of GitHub · acme/one" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Older releases of acme/one are in the Scene", undefined));
    expect(fetching.fetchOlderReleases).toHaveBeenCalledWith(gh, BUNDLE, expect.any(Object));
  });

  it("brings in a pasted address without connecting: by merge date, and says so", async () => {
    session.anonymous = true;
    fetching.fetchRepositoryBundle.mockResolvedValue(BUNDLE);
    dataset.importGithubBundle.mockResolvedValue("imported-vite-1");
    renderPane();
    fireEvent.change(screen.getByRole("textbox", { name: "Repository address" }), {
      target: { value: "https://github.com/vitejs/vite.git" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Bring in" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(fetching.fetchRepositoryBundle).toHaveBeenCalledWith(gh, expect.objectContaining({ owner: "vitejs", repo: "vite", exact: false, graphql: false }));
    expect(toast.success.mock.calls[0]![1]).toEqual({ description: expect.stringMatching(/merge date/) });
    expect(timeline.buildReleaseTimeline).toHaveBeenCalledWith("imported-vite-1", BUNDLE);
  });

  it("says what is wrong with an address that names no GitHub repository, and fetches nothing", async () => {
    renderPane();
    const field = screen.getByRole("textbox", { name: "Repository address" });
    fireEvent.change(field, { target: { value: "https://gitlab.com/acme/rocket" } });
    fireEvent.click(screen.getByRole("button", { name: "Bring in" }));
    expect(screen.getByRole("alert").textContent).toMatch(/Only GitHub/);
    fireEvent.change(field, { target: { value: "rocket" } });
    fireEvent.click(screen.getByRole("button", { name: "Bring in" }));
    expect(screen.getByRole("alert").textContent).toMatch(/does not name a repository/);
    expect(fetching.fetchRepositoryBundle).not.toHaveBeenCalled();
  });
});
