import { describe, expect, it } from "vitest";

import { parseCommandText } from "./parseCommandText";
import type { CommandCandidate, QueryTextContext } from "./queryTextTypes";
import { actsUnpicked } from "./sourceResolution";
import { isCommandShaped, isOrderCommandShaped } from "./structuralVerbs";

const orderFields = (kind?: string) =>
  kind === "note"
    ? [{ field: "created", distinct: 40 }]
    : [
        { field: "created", distinct: 40 },
        { field: "modified", distinct: 30 },
        { field: "status", distinct: 3 },
      ];

const CONTEXT: QueryTextContext = {
  knownKinds: ["note", "image"],
  entities: [],
  selectedNodeIds: [],
  selectedEdgeKeys: [],
  orderFields,
};

const rows = (text: string, context: QueryTextContext = CONTEXT) => parseCommandText(text, context);
const labels = (candidates: CommandCandidate[]) => candidates.map((candidate) => candidate.label);

describe("the order by palette row", () => {
  it("reads order by <field> as one runnable row that makes the Timeline", () => {
    const [row, ...rest] = rows("order by created");
    expect(row).toMatchObject({
      label: "order by created",
      resolution: "exact",
      disabled: false,
      commands: [{ family: "structural", kind: "orderBy", field: "created" }],
    });
    expect(actsUnpicked(row!)).toBe(true);
    // Capped at 12 steps, and it divides the Scene by them (review finding 13).
    expect(row!.hint).toBe("Makes a Timeline of up to 12 steps by created (40 values), smallest first, and divides the Scene by them. Opens the Timeline Panel.");
    expect(rest).toEqual([]);
  });

  it("reads the field in any case, and quoted", () => {
    expect(rows("Order BY Created")[0]).toMatchObject({ label: "order by created", resolution: "exact" });
    expect(rows('order by "created"')[0]).toMatchObject({ label: "order by created" });
  });

  it("reads order <kind> by <field> and keeps the kind", () => {
    expect(rows("order notes by created")[0]).toMatchObject({
      label: "order note by created",
      commands: [{ family: "structural", kind: "orderBy", field: "created", nodeKind: "note" }],
    });
  });

  it("offers only the fields the kind has values for", () => {
    expect(labels(rows("order note by "))).toEqual(["order note by created"]);
  });

  it("offers the fields with values after `order by`, none of which runs unpicked", () => {
    const candidates = rows("order by ");
    expect(labels(candidates)).toEqual(["order by created", "order by modified", "order by status"]);
    expect(candidates.some(actsUnpicked)).toBe(false);
  });

  it("offers the fields a partial word matches", () => {
    const candidates = rows("order by mod");
    expect(labels(candidates)).toEqual(["order by modified"]);
    expect(actsUnpicked(candidates[0]!)).toBe(false);
    expect(labels(rows("order by atus"))).toEqual(["order by status"]);
  });

  it("answers a field with no values in words, and makes nothing", () => {
    const [row] = rows("order by colour");
    expect(row).toMatchObject({ disabled: true, commands: [] });
    expect(row!.diagnostics[0]!.message).toBe('No field called "colour" has a value. Try created, modified or status.');
  });

  it("answers a Scene with no values, and an unknown kind, in words", () => {
    const empty = rows("order by created", { ...CONTEXT, orderFields: () => [] });
    expect(empty[0]).toMatchObject({ disabled: true, commands: [] });
    expect(empty[0]!.diagnostics[0]!.message).toBe("No node in the Scene has a value to order by.");
    expect(rows("order cats by created")[0]!.diagnostics[0]!.message).toBe('No kind called "cats" in the Scene. Try note or image.');
  });

  it("takes the word at face value when there is no data at hand", () => {
    const { orderFields: _unused, ...bare } = CONTEXT;
    expect(rows("order by created", bare)[0]).toMatchObject({ label: "order by created", resolution: "exact" });
  });

  it("is grammar only when `by` follows: a name that starts with Order is still a name", () => {
    expect(isOrderCommandShaped("order by created")).toBe(true);
    expect(isOrderCommandShaped("order notes by created")).toBe(true);
    expect(isOrderCommandShaped("Order of the Phoenix")).toBe(false);
    expect(isOrderCommandShaped("order")).toBe(false);
    expect(isCommandShaped("order by created")).toBe(true);
    expect(isCommandShaped("Order of the Phoenix")).toBe(false);
  });
});
