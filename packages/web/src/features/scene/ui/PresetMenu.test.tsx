// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { PresetMenu } from "./PresetMenu";

import { useGraphStore } from "@/entities/brain/store";
import { BUILT_IN_PRESETS } from "@/features/scene/graph/simulation/domain/presets";
import { useSimulationConfigStore } from "@/shared/store";

const initialConfig = useSimulationConfigStore.getState();

describe("PresetMenu's Height by (semantra/obsidian-demo/145)", () => {
  afterEach(() => {
    cleanup();
    useSimulationConfigStore.setState(initialConfig, true);
  });

  it("offers off, role and the number and date fields, and sets the option", () => {
    const { brain } = useGraphStore.getState();
    brain.mutate.addNode("a", { id: "a", label: "A", type: "note", active: true, properties: { created: "2025-01-02", tag: "x" } });
    brain.mutate.addNode("b", { id: "b", label: "B", type: "note", active: true, properties: { created: "2025-03-02", tag: "y" } });
    render(<PresetMenu presets={BUILT_IN_PRESETS} activePresetId="force" onPick={() => {}} open onOpenChange={() => {}} />);

    const select = screen.getByRole("combobox", { name: "Height by" }) as HTMLSelectElement;
    expect([...select.options].map((option) => option.textContent)).toEqual(["Off", "Role", "created"]);
    expect(select.value).toBe("");

    fireEvent.change(select, { target: { value: "role" } });
    expect(useSimulationConfigStore.getState().heightBy).toEqual({ by: "role" });
    fireEvent.change(select, { target: { value: "field:created" } });
    expect(useSimulationConfigStore.getState().heightBy).toEqual({ by: "field", field: "created" });
    fireEvent.change(select, { target: { value: "" } });
    expect(useSimulationConfigStore.getState().heightBy).toBeNull();
  });
});
