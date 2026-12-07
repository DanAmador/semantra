// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { RowToggleIcon, StatusPip } from "./registryComponents";
import {
  appearanceRowStatus,
  type AppearanceQueryItem,
  type NamedQueryItem,
} from "./useQueryRegistry";

import { semanticQueryDescriptor } from "@/entities/query/model/semanticQuery";
import { useSemanticQueryResultStore } from "@/entities/query/store/semanticQueryResultStore";

const pipItem = (
  overrides: Partial<AppearanceQueryItem> = {},
): AppearanceQueryItem => ({
  id: "q1",
  type: "appearance",
  badge: "select",
  label: "Selection 1",
  summary: "Selection 1 · 1 node",
  status: "done",
  count: 0,
  nodeIds: [],
  enabled: true,
  canToggleEnabled: true,
  system: false,
  parentIds: [],
  ...overrides,
});

afterEach(cleanup);

describe("StatusPip — not-run neutrality (D11/DX14)", () => {
  it("renders a neutral pip for a not-run row: no check, no 0n", () => {
    const { container } = render(
      <StatusPip item={pipItem({ status: "not-run", count: 0 })} />,
    );
    expect(screen.queryByText("0n")).toBeNull();
    expect(container.querySelector(".text-emerald-300")).toBeNull(); // no success styling
    expect(screen.getByText(/not run/i)).toBeTruthy();
  });

  it("explains a done-with-zero row instead of a bare 0n (PG3)", () => {
    const { container } = render(
      <StatusPip item={pipItem({ status: "done", count: 0 })} />,
    );
    expect(screen.queryByText("0n")).toBeNull();
    expect(screen.getByText("no new nodes")).toBeTruthy();
    // Still the success glyph/color — the row genuinely ran, it just resolved
    // to nothing; only the count-zero *text* is misleading, not the outcome.
    expect(container.querySelector(".text-emerald-300")).toBeTruthy();
    const pip = screen.getByText("no new nodes").closest("span");
    expect(pip?.getAttribute("title")).toBe(
      "This query completed but added no nodes to the scene.",
    );
  });

  // Ticket 072: counts in words a person reads, not the engine's "4n · 2e".
  it("keeps the honest count for a resolved row, in words", () => {
    render(<StatusPip item={pipItem({ status: "done", count: 4 })} />);
    expect(screen.getByText("4 nodes")).toBeTruthy();
    cleanup();
    render(<StatusPip item={pipItem({ status: "done", count: 1 })} />);
    expect(screen.getByText("1 node")).toBeTruthy();
  });

  it("keeps the honest count when nodes are zero but edges resolved", () => {
    render(
      <StatusPip item={pipItem({ status: "done", count: 0, edgeCount: 2 })} />,
    );
    expect(screen.getByText("0 nodes · 2 links")).toBeTruthy();
    expect(screen.queryByText("no new nodes")).toBeNull();
  });
});

describe("StatusPip — never-run selection/system rows render no badge (PG5 item 3)", () => {
  it("suppresses the badge for a never-run row whose id is a selection layer", () => {
    render(
      <StatusPip
        item={pipItem({ id: "selection:current", status: "not-run", count: 0 })}
      />,
    );
    expect(screen.queryByText(/not run/i)).toBeNull();
  });

  it("suppresses the badge for a never-run system-origin row", () => {
    render(
      <StatusPip item={pipItem({ status: "not-run", count: 0, system: true })} />,
    );
    expect(screen.queryByText(/not run/i)).toBeNull();
  });

  it("still renders 'not run' for an ordinary (non-selection, non-system) never-run row — unchanged behavior", () => {
    render(
      <StatusPip item={pipItem({ status: "not-run", count: 0, system: false })} />,
    );
    expect(screen.getByText(/not run/i)).toBeTruthy();
  });

  it("renders normally once a selection row has actually run", () => {
    render(
      <StatusPip
        item={pipItem({ id: "selection:current", status: "done", count: 3 })}
      />,
    );
    expect(screen.getByText("3 nodes")).toBeTruthy();
    expect(screen.queryByText(/not run/i)).toBeNull();
  });
});

describe("appearanceRowStatus", () => {
  it("is not-run when nothing resolved, done once anything did", () => {
    expect(appearanceRowStatus(0, 0)).toBe("not-run");
    expect(appearanceRowStatus(1, 0)).toBe("done");
    expect(appearanceRowStatus(0, 2)).toBe("done");
  });
});

describe("RowToggleIcon — restored structural rows", () => {
  it("keeps an idle, disabled connector query interactive", () => {
    const onToggle = vi.fn();
    const item: NamedQueryItem = {
      id: "wikidata:seed:bread",
      type: "named",
      badge: "connectorQuery",
      label: "Seed bread",
      summary: "bread",
      status: "idle",
      count: 0,
      nodeIds: [],
      enabled: false,
      canToggleEnabled: true,
      system: false,
      parentIds: [],
      handle: "seedbread",
    };

    render(<RowToggleIcon item={item} onToggle={onToggle} />);
    fireEvent.click(screen.getByRole("button", { name: "Enable Seed bread" }));

    expect(onToggle).toHaveBeenCalledWith(true);
  });
});

describe("StatusPip: a sink waiting for the vault's meaning", () => {
  it("reads Waiting for Similar instead of a bare 0n", () => {
    const descriptor = semanticQueryDescriptor("semantic:sink:S", {
      queryText: "user interface",
      threshold01: 0.35,
      limit: 500,
      scope: "attached-scene",
      mode: "sink",
      sinkId: "S",
    });
    useSemanticQueryResultStore.setState({
      entries: { [descriptor.id]: { descriptor, enabled: true, rows: [], statuses: [{ sourceId: "v", status: "waiting" }] } },
    });
    render(<StatusPip item={pipItem({ id: "named:sink:S", type: "named", badge: "sink", sinkId: "S", status: "done" } as never)} />);
    expect(screen.getByText("Waiting for Similar")).toBeTruthy();
    expect(screen.queryByText("0n")).toBeNull();
    useSemanticQueryResultStore.getState().clear();
  });
});
