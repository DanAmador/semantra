import { afterEach, expect, it, vi } from "vitest";

import { OPEN_NOW, isVaultNoteRow, startRows } from "./startRows";

import { importedSceneId, type ImportedDatasetId } from "@/entities/query/lib/importedConnector/identity";
import * as sync from "@/features/host-vault/hostVaultSync";
import * as current from "@/shared/host/currentHost";

afterEach(() => vi.restoreAllMocks());

it("outside a vault: what was picked last", () => {
  expect(startRows(["b"], [{ id: "a", label: "A" }, { id: "b", label: "B" }], () => true).map(({ label }) => label)).toEqual(["B"]);
});

it("in a vault: the open note, then the recent ones, each once; one the Scene does not show can still be opened", () => {
  const vault = "imported-vault" as ImportedDatasetId;
  vi.spyOn(sync, "presentHostVaultDatasetId").mockReturnValue(vault);
  vi.spyOn(current, "getHost").mockReturnValue({
    ...current.getHost(),
    activeNote: { get: () => "Travel/Lisbon.md", subscribe: () => () => undefined },
    recentNotes: () => ["Travel/Lisbon.md", "Travel/Kyoto.md", "Music/Fado.md"],
  });
  const kyoto = importedSceneId(vault, "Travel/Kyoto.md");
  const rows = startRows([kyoto], [{ id: kyoto, label: "Kyoto" }], () => true);
  expect(rows.map(({ label, hint }) => [label, hint])).toEqual([["Lisbon", OPEN_NOW], ["Kyoto", undefined], ["Fado", undefined]]);
  expect(rows.map(isVaultNoteRow)).toEqual([true, false, true]);
});
