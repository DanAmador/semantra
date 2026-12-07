// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DescriptorModeForm } from "./DescriptorModeForm";

import { getComposerDescriptor } from "@/features/scene/query-explorer/composer/composerRegistry";

afterEach(cleanup);

describe("DescriptorModeForm", () => {
  it("renders one control per field of the descriptor", () => {
    render(
      <DescriptorModeForm
        sourceId="s"
        descriptor={getComposerDescriptor("effect-by-kind")!}
        onCommit={() => {}}
        onExit={() => {}}
      />
    );
    // effect-by-kind declares fields: ["kind", "effect"]
    expect(screen.getByLabelText("Kind")).toBeTruthy();
    expect(screen.getByLabelText("Effect")).toBeTruthy();
  });

  it("gates the run affordance on isReady and commits the built command", () => {
    const onCommit = vi.fn();
    render(
      <DescriptorModeForm
        sourceId="s"
        descriptor={getComposerDescriptor("effect-by-kind")!}
        onCommit={onCommit}
        onExit={() => {}}
      />
    );
    const run = screen.getByRole("button", { name: "Run" }) as HTMLButtonElement;
    // effect-by-kind needs a non-empty kind; DEFAULT_COMPOSER_INPUTS.kind is "".
    expect(run.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText("Kind"), {
      target: { value: "Person" },
    });
    expect(run.disabled).toBe(false);

    fireEvent.click(run);
    expect(onCommit).toHaveBeenCalledWith({
      family: "traversal",
      kind: "applyEffect",
      source: { kind: "byKind", nodeKind: "Person" },
      effectors: [],
      action: "highlight",
    });
  });

  it("renders an effect select and builds an applyEffect command", () => {
    const onCommit = vi.fn();
    render(
      <DescriptorModeForm
        sourceId="s"
        descriptor={getComposerDescriptor("effect-all")!}
        onCommit={onCommit}
        onExit={() => {}}
      />
    );
    // effect-all is always ready; default effect is "highlight".
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    expect(onCommit).toHaveBeenCalledWith({
      family: "traversal",
      kind: "applyEffect",
      source: { kind: "all" },
      effectors: [],
      action: "highlight",
    });
  });

  it("shows the descriptor's live preview line", () => {
    render(
      <DescriptorModeForm
        sourceId="s"
        descriptor={getComposerDescriptor("effect-by-kind")!}
        onCommit={() => {}}
        onExit={() => {}}
      />
    );
    // preview({ kind: "" }) => "Highlight kind: …"
    expect(screen.getByText(/kind: …/)).toBeTruthy();
  });

  it("exits via the back affordance", () => {
    const onExit = vi.fn();
    render(
      <DescriptorModeForm
        sourceId="s"
        descriptor={getComposerDescriptor("effect-all")!}
        onCommit={() => {}}
        onExit={onExit}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Back to command palette" }));
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it("delegates to renderSlots for slot-based descriptors", () => {
    const renderSlots = vi.fn(() => <div>slot shell</div>);
    render(
      <DescriptorModeForm
        sourceId="s"
        descriptor={{
          id: "slot-path",
          label: "Path",
          group: "Structural",
          hint: "find a path",
          fields: [],
          isReady: () => true,
          build: () => ({
            family: "structural",
            kind: "load",
            target: { scope: "all" },
          }),
          preview: () => "path",
          slots: { kind: "path", endpoints: 2 },
          renderSlots,
        }}
        onCommit={() => {}}
        onExit={() => {}}
      />
    );
    expect(screen.getByText("slot shell")).toBeTruthy();
    expect(renderSlots).toHaveBeenCalledTimes(1);
  });
});
