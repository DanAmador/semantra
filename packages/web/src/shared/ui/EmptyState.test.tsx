// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { EmptyState } from "./EmptyState";
import { PanelEmptyState } from "./panel";
import { WorkspaceState } from "./surfaces";

afterEach(cleanup);

describe("EmptyState", () => {
  it("renders the panel variant with the dashed white/5 card classes", () => {
    const { container } = render(
      <EmptyState variant="panel" title="No results" description="Try another filter" />,
    );

    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toBe(
      "rounded-xl border border-dashed border-white/10 bg-white/5 px-4 py-5 text-center",
    );
    expect(screen.getByText("No results").className).toBe(
      "text-sm font-semibold text-slate-100",
    );
    expect(screen.getByText("Try another filter").className).toBe(
      "mt-1 text-xs text-slate-400",
    );
  });

  it("renders the page variant with the larger dashed slate-900/30 surface classes", () => {
    const { container } = render(
      <EmptyState variant="page" title="Nothing here yet" description="Create something" />,
    );

    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toBe(
      "flex h-full flex-col items-center justify-center rounded-xl border border-dashed border-slate-800/80 bg-slate-900/30 px-6 py-16 text-center",
    );
    expect(screen.getByText("Nothing here yet").className).toBe(
      "text-xl font-semibold text-slate-100",
    );
    expect(screen.getByText("Create something").className).toBe(
      "mt-2 max-w-md text-sm text-slate-400",
    );
  });

  it("renders the inline variant as a quiet centered text row", () => {
    const { container } = render(<EmptyState variant="inline" title="No triples to display." />);

    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toBe("px-3 py-10 text-center text-sm text-slate-500");
    expect(screen.getByText("No triples to display.")).toBeTruthy();
  });

  it("renders an action for each variant", () => {
    render(
      <EmptyState
        variant="panel"
        title="Empty"
        action={<button type="button">Do something</button>}
      />,
    );

    expect(screen.getByRole("button", { name: "Do something" })).toBeTruthy();
  });
});

describe("PanelEmptyState delegate", () => {
  it("produces the same DOM classes as the pre-consolidation implementation", () => {
    const { container } = render(
      <PanelEmptyState title="Nothing yet" description="Add a source to get started" />,
    );

    const root = container.firstElementChild as HTMLElement;
    expect(root.tagName).toBe("DIV");
    expect(root.className).toBe(
      "rounded-xl border border-dashed border-white/10 bg-white/5 px-4 py-5 text-center",
    );

    const title = screen.getByText("Nothing yet");
    expect(title.tagName).toBe("DIV");
    expect(title.className).toBe("text-sm font-semibold text-slate-100");

    const description = screen.getByText("Add a source to get started");
    expect(description.tagName).toBe("P");
    expect(description.className).toBe("mt-1 text-xs text-slate-400");
  });

  it("merges a caller className with the base panel classes", () => {
    const { container } = render(<PanelEmptyState title="Empty" className="mt-4" />);

    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toBe(
      "rounded-xl border border-dashed border-white/10 bg-white/5 px-4 py-5 text-center mt-4",
    );
  });
});

describe("WorkspaceState empty-branch delegate", () => {
  it("produces the same DOM classes as the pre-consolidation implementation", () => {
    const { container } = render(
      <WorkspaceState kind="empty" title="No workspace yet" description="Create one to begin" />,
    );

    const root = container.firstElementChild as HTMLElement;
    expect(root.tagName).toBe("DIV");
    expect(root.className).toBe(
      "flex h-full flex-col items-center justify-center rounded-xl border border-dashed border-slate-800/80 bg-slate-900/30 px-6 py-16 text-center",
    );

    const title = screen.getByText("No workspace yet");
    expect(title.tagName).toBe("H3");
    expect(title.className).toBe("text-xl font-semibold text-slate-100");

    const description = screen.getByText("Create one to begin");
    expect(description.tagName).toBe("P");
    expect(description.className).toBe("mt-2 max-w-md text-sm text-slate-400");
  });

  it("still renders loading and error kinds untouched", () => {
    const { container: loadingContainer } = render(
      <WorkspaceState kind="loading" message="Loading…" />,
    );
    expect(loadingContainer.textContent).toContain("Loading…");

    render(<WorkspaceState kind="error" title="Load failed" message="Try again" />);
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByText("Load failed")).toBeTruthy();
  });
});
