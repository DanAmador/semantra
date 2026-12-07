// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The static build: frontend only, a production build, and a public one (no private Connector).
vi.mock("@/shared/config/staticMode", () => ({ isStaticMode: true, mockApiEnabled: true }));

import { ConnectorPage } from "./ConnectorPage";
import { ConnectorsPage } from "./ConnectorsPage";

import { useSavedMappingsStore } from "@/entities/query/lib/importedConnector/savedMappings";
import { ROUTES } from "@/shared/config/routes";

/** `/connectors` and `/connectors/:id` in the static build (#201): the same pages, with nothing behind them. */

const open = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path={ROUTES.connectors} element={<ConnectorsPage />} />
        <Route path={ROUTES.connectorPage} element={<ConnectorPage />} />
      </Routes>
    </MemoryRouter>,
  );

beforeEach(() => {
  vi.stubEnv("DEV", false);
  vi.stubEnv("PROD", true);
  useSavedMappingsStore.getState().replaceAll([]);
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe("the Connectors pages in the static build (#201)", () => {
  it("list the official Connectors and Your mappings, and no Private or Pro group", async () => {
    open("/connectors");
    const groups = [...document.querySelectorAll("[data-connectors-group]")].map((group) => group.getAttribute("data-connectors-group"));
    expect(groups).toEqual(["official", "mine"]);
    expect(within(screen.getByRole("region", { name: "Official" })).getAllByRole("link").map((link) => link.textContent)).toEqual([
      "Graphify",
      "Corpus",
      "Lean",
      "Wikidata",
      "Obsidian",
      "GitHub",
      "TrustGraph",
    ]);
  });

  it("open each Connector's page, with its way into the Scene", () => {
    for (const id of ["graphify", "wikidata"]) {
      open(`/connectors/${id}`);
      expect(document.querySelector(`[data-connector-page="${id}"]`)).not.toBeNull();
      expect(screen.getByRole("link", { name: "Use it in the Scene" }).getAttribute("href")).toBe("/scene");
      cleanup();
    }
  });
});
