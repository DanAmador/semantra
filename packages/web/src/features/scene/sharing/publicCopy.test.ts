import { OBSIDIAN_READY_MAPPING } from "@semantra/core";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/shared/config/staticMode", () => ({ isStaticMode: false }));

import { forPublicCopy } from "./publicCopy";

import type { ImportedDataset } from "@/entities/query/lib/importedConnector/datasetGraph";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { hasVaultDataset } from "@/features/obsidian-connector/obsidianDataset";

describe("forPublicCopy (ticket 004, plugin spec §13)", () => {
  it("drops a vault bundle's vectors, and leaves everything else as it is", () => {
    const vault = { vault: { name: "V", format: "vault", notes: 0 }, nodes: [], links: [], embedding: { model: "m" } };
    expect(forPublicCopy(vault)).toEqual({ vault: { name: "V", format: "vault", notes: 0 }, nodes: [], links: [] });
    const corpus = { corpus: { name: "C" }, nodes: [], links: [], embedding: { model: "m" } };
    expect(forPublicCopy(corpus)).toBe(corpus);
    const bare = { vault: { name: "V", format: "vault", notes: 0 }, nodes: [], links: [] };
    expect(forPublicCopy(bare)).toBe(bare);
    expect(forPublicCopy("text")).toBe("text");
  });

  it("never changes the bundle it was given: the private copy keeps its vectors", () => {
    const vault = { vault: { name: "V", format: "vault", notes: 0 }, nodes: [], links: [], embedding: { model: "m" } };
    forPublicCopy(vault);
    expect(vault.embedding).toEqual({ model: "m" });
  });
});

describe("hasVaultDataset (plugin spec §13)", () => {
  afterEach(() => useImportedDatasetStore.getState().clear());

  const dataset = (id: string, readWith: string | null) =>
    ({ id, name: id, files: [], readWith: readWith ? { id: readWith, name: readWith } : null }) as unknown as ImportedDataset;

  it("is true only while an imported Dataset was read as an Obsidian vault", () => {
    expect(hasVaultDataset()).toBe(false);
    useImportedDatasetStore.getState().add(dataset("imported-other", null));
    expect(hasVaultDataset()).toBe(false);
    useImportedDatasetStore.getState().add(dataset("imported-vault", OBSIDIAN_READY_MAPPING.id));
    expect(hasVaultDataset()).toBe(true);
  });
});
