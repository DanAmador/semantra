// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CommandPaletteContent } from "./CommandPalette";

import { wikidataConnector } from "@/entities/query/lib/wikidataConnector";
import { connectorRegistry } from "@/entities/query/model/connector";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { getHost, setHost } from "@/shared/host/currentHost";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";

installCommandPaletteDom();

const Harness = () => {
  const [query, setQuery] = useState("");
  return <CommandPaletteContent sourceId="demo-wikidata" query={query} setQuery={setQuery} inline autocompleteSettleMs={0} />;
};

const type = (value: string) =>
  fireEvent.change(screen.getByRole("textbox", { name: "Query composer" }), { target: { value } });

/** Past the palette's own debounces (entity search, phrase resolve). */
const settle = () => new Promise((done) => setTimeout(done, 700));

describe("the palette in the plugin and Wikidata", () => {
  const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ search: [{ id: "Q61509", label: "travel", description: "movement of people" }] })));
  let restoreHost: (() => void) | undefined;

  beforeEach(() => {
    fetchSpy.mockClear();
    vi.stubGlobal("fetch", fetchSpy);
    connectorRegistry.register(wikidataConnector);
    useSceneDataSourceStore.getState().attachSource("demo-wikidata", "Wikidata", "wikidata");
    restoreHost = setHost({ ...getHost(), kind: "obsidian" });
  });

  afterEach(() => {
    cleanup();
    restoreHost?.();
    vi.unstubAllGlobals();
    useSceneDataSourceStore.getState().detachSource("demo-wikidata");
  });

  it("sends nothing while words, a find or a path are typed", async () => {
    render(<Harness />);
    for (const text of ["Travel", "find Travel", "path Travel to Lisbon"]) {
      type(text);
      await settle();
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("asks once when the Wikidata row is picked, not on a bare Enter", async () => {
    render(<Harness />);
    type("Travel");
    await screen.findByText("Search Wikidata for “Travel”");
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Query composer" }), { key: "Enter" });
    await settle();
    expect(fetchSpy).not.toHaveBeenCalled();

    type("Travel");
    fireEvent.click(await screen.findByText("Search Wikidata for “Travel”"));
    await waitFor(() => expect(screen.getByText("movement of people")).toBeTruthy());
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("keeps searching as before in the web app", async () => {
    // Its own word: the search before cached "Travel".
    restoreHost?.();
    restoreHost = undefined;
    render(<Harness />);
    type("Marathon");
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    expect(screen.queryByText("Search Wikidata for “Marathon”")).toBeNull();
  });
});
