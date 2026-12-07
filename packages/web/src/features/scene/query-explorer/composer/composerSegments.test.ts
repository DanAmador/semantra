import { describe, expect, it } from "vitest";

import {
  buildRenderTree,
  pillTokensBefore,
  segment,
  wordAt,
  type RenderNode,
  type Segment,
} from "./composerSegments";

/** Concatenated text of every segment — must equal the original input. */
const roundTrip = (segments: Segment[]): string =>
  segments.map((s) => (s.kind === "pill" ? s.token.source : s.text)).join("");

const pills = (segments: Segment[]) =>
  segments.flatMap((s) => (s.kind === "pill" ? [s.token] : []));

describe("composerSegments.segment", () => {
  it("round-trips the original text exactly (pills + gaps)", () => {
    const inputs = [
      "highlight kind:Person +1 neighbor",
      "dim not selected",
      "label all not (entity:n1 +1 neighbor)",
      "  spaced   out  ",
      "",
    ];
    for (const input of inputs) {
      expect(roundTrip(segment(input))).toBe(input);
    }
  });

  it("pills recognized structural spans, leaving bare words as gaps", () => {
    const segments = segment("highlight kind:Person");
    expect(pills(segments)).toEqual([
      { category: "action", source: "highlight", label: "highlight" },
      { category: "source", source: "kind:Person", label: "Person" },
    ]);
  });

  it("merges a neighbor cluster (+depth, trailing dir) into one pill", () => {
    const segments = segment("highlight kind:Person +2 neighbor out");
    const neighbor = pills(segments).find((p) => p.category === "effector");
    expect(neighbor).toEqual({
      category: "effector",
      source: "+2 neighbor out",
      label: "+2 neighbors out",
    });
  });

  it("does not let a trailing +N leak into the wrong neighbor cluster (two adjacent neighbor clusters)", () => {
    // `+2 neighbor` and `+1 neighbor` are two distinct effectors in author order;
    // the second cluster's leading `+1` must not be swallowed as the first
    // cluster's trailing depth param.
    const input = "+2 neighbor +1 neighbor";
    const segments = segment(input);
    const neighborPills = segments.filter(
      (s): s is Extract<Segment, { kind: "pill" }> =>
        s.kind === "pill" && s.token.category === "effector"
    );

    expect(neighborPills.map((p) => p.token.label)).toEqual([
      "+2 neighbors",
      "+1 neighbor",
    ]);

    // Ranges are disjoint and ordered — no span overlaps another.
    for (let i = 1; i < neighborPills.length; i += 1) {
      expect(neighborPills[i]!.range[0]).toBeGreaterThanOrEqual(
        neighborPills[i - 1]!.range[1]
      );
    }

    // Whole string still round-trips byte-for-byte.
    expect(roundTrip(segments)).toBe(input);
  });

  it("treats a leading structural verb as an action pill, rest as gap", () => {
    const segments = segment("semantic who founded it");
    expect(pills(segments)).toEqual([
      { category: "action", source: "semantic", label: "semantic" },
    ]);
    expect(roundTrip(segments)).toBe("semantic who founded it");
  });

  it("pills set-op operators and parenthesized groups", () => {
    const cats = pills(segment("label all not (entity:n1 +1 neighbor)")).map(
      (p) => p.category
    );
    expect(cats).toEqual(["action", "set-op", "text", "source", "effector", "text"]);
  });

  it("pills an arrow edge pattern with a typed direction label", () => {
    const input = "kind:Character -alignedTo-> kind:MoralAlignment";
    const segments = segment(input);
    expect(pills(segments)).toEqual([
      { category: "source", source: "kind:Character", label: "Character" },
      { category: "edge", source: "-alignedTo->", label: "→ alignedTo" },
      { category: "source", source: "kind:MoralAlignment", label: "MoralAlignment" },
    ]);
    expect(roundTrip(segments)).toBe(input);
  });

  it("labels each arrow direction, defaulting an untyped pattern to `any`", () => {
    const labelOf = (input: string) =>
      pills(segment(input)).find((p) => p.category === "edge")?.label;
    expect(labelOf("kind:A <-- kind:B")).toBe("← any");
    expect(labelOf("kind:A -- kind:B")).toBe("↔ any");
    expect(labelOf("kind:A -knows- kind:B")).toBe("↔ knows");
  });

  it("keeps a caret actively typing inside an arrow as an editable gap", () => {
    // Caret sits inside `-alignedTo-` (no trailing space yet) → stays a gap.
    const input = "kind:A -alignedTo-";
    const typing = segment(input, input.length);
    expect(pills(typing).some((p) => p.category === "edge")).toBe(false);
    expect(roundTrip(typing)).toBe(input);
  });

  it("keeps the caret's active word as an editable gap until a space follows", () => {
    // Caret at end of "kind:Per" — still typing, so it stays a gap.
    const typing = segment("highlight kind:Per", 18);
    expect(pills(typing).some((p) => p.source.startsWith("kind:"))).toBe(false);

    // A trailing space promotes it to a pill even with the caret just after.
    const promoted = segment("highlight kind:Person ", 22);
    expect(pills(promoted).some((p) => p.source === "kind:Person")).toBe(true);
  });

  it("always ends with an editable gap for caret placement", () => {
    const segments = segment("highlight kind:Person");
    expect(segments[segments.length - 1]!.kind).toBe("gap");
  });
});

describe("composerSegments.buildRenderTree", () => {
  /** Concatenated text of a render tree — must still equal the input. */
  const treeText = (nodes: RenderNode[]): string =>
    nodes
      .map((node) =>
        node.kind === "group"
          ? treeText(node.children)
          : node.kind === "pill"
            ? node.token.source
            : node.text
      )
      .join("");

  it("round-trips through the tree exactly", () => {
    const input = "label all not (entity:n1 +1 neighbor)";
    expect(treeText(buildRenderTree(segment(input)))).toBe(input);
  });

  it("nests a balanced (…) run into one group wrapping its members", () => {
    const tree = buildRenderTree(segment("label all not (kind:Person)"));
    const group = tree.find((n) => n.kind === "group");
    expect(group?.kind).toBe("group");
    if (group?.kind !== "group") throw new Error("expected group");
    expect(group.depth).toBe(0);
    // First/last children are the parens; the source pill sits between them.
    const kinds = group.children.map((c) =>
      c.kind === "pill" ? c.token.source : c.kind
    );
    expect(kinds).toEqual(["(", "kind:Person", ")"]);
  });

  it("keeps a forming (unclosed) group open to the end while typing", () => {
    const tree = buildRenderTree(segment("label all not (kind:Per"));
    const group = tree.find((n) => n.kind === "group");
    expect(group?.kind).toBe("group");
  });

  it("renders an unmatched ) flat rather than crashing", () => {
    const tree = buildRenderTree(segment("highlight kind:Person)"));
    expect(tree.some((n) => n.kind === "group")).toBe(false);
    expect(treeText(tree)).toBe("highlight kind:Person)");
  });
});

describe("composerSegments.wordAt", () => {
  it("returns the bare word the caret sits in", () => {
    expect(wordAt("highlight kind:Per", 18)).toEqual({ start: 10, value: "kind:Per" });
    expect(wordAt("highlight ", 10)).toEqual({ start: 10, value: "" });
  });

  it("stops at parentheses", () => {
    expect(wordAt("not (entity", 11)).toEqual({ start: 5, value: "entity" });
  });
});

describe("composerSegments.pillTokensBefore", () => {
  it("returns only pills committed left of the caret", () => {
    const segments = segment("highlight kind:Person +1 neighbor");
    const before = pillTokensBefore(segments, 21); // after `kind:Person`
    expect(before.map((t) => t.type)).toEqual(["action", "source"]);
  });
});

describe("composerSegments — resolved connector ids", () => {
  const labels = new Map([["Q20811", "Ada"]]);

  it("pills a resolved id as ONE token, keeping the id as the source", () => {
    const segments = segment("find Q20811 ", undefined, undefined, labels);
    const pill = segments.find((s) => s.kind === "pill");

    expect(pill).toBeDefined();
    // `source` is the id — it round-trips into the command verbatim, so what runs
    // is unchanged. `label` is the human name the chip's description reads back.
    expect(pill).toMatchObject({
      kind: "pill",
      token: { category: "source", source: "Q20811", label: "Ada" },
      range: [5, 11],
    });
  });

  it("makes the id ONE deletable unit — the range is the whole id", () => {
    // Lets Backspace remove `Q20811` in one press instead of leaving `Q2081`, a different entity.
    const segments = segment("find Q20811 ", undefined, undefined, labels);
    const pill = segments.find((s) => s.kind === "pill")!;
    const [start, end] = pill.range;

    expect("find Q20811 ".slice(start, end)).toBe("Q20811");
    expect("find Q20811 ".slice(0, start) + "find Q20811 ".slice(end)).toBe("find  ");
  });

  it("leaves an UNKNOWN id as editable text — it never invents a name", () => {
    const segments = segment("find Q99999 ", undefined, undefined, labels);
    expect(segments.some((s) => s.kind === "pill")).toBe(false);
  });

  it("keeps the id editable while the caret is still inside it", () => {
    // Promote-on-space: mid-type, `Q2081` must stay typeable rather than snapping
    // into a pill the user then has to delete wholesale to fix a typo.
    const segments = segment("find Q20811", 11, undefined, labels);
    expect(segments.some((s) => s.kind === "pill")).toBe(false);
  });
});

describe("composerSegments — merged `Label (Id)` entity refs", () => {
  const labels = new Map([
    ["Q20811", "Ada"],
    ["Q308", "Mercury (planet)"],
  ]);

  const refPill = (segs: Segment[]) =>
    segs.find(
      (s): s is Extract<Segment, { kind: "pill" }> =>
        s.kind === "pill" && Boolean(s.token.refId)
    );

  it("merges Label (Id) into ONE source pill carrying refId", () => {
    const segs = segment("find Ada (Q20811) ", undefined, undefined, labels);
    expect(refPill(segs)?.token).toMatchObject({
      category: "source",
      source: "Ada (Q20811)",
      label: "Ada",
      refId: "Q20811",
    });
    // exactly one ref pill, and no stray paren/text pills survive the merge
    expect(segs.filter((s) => s.kind === "pill" && s.token.refId)).toHaveLength(1);
    expect(
      segs.filter((s) => s.kind === "pill" && s.token.category === "text")
    ).toHaveLength(0);
    // concat invariant — byte-for-byte
    expect(segs.map((s) => (s.kind === "pill" ? s.token.source : s.text)).join("")).toBe(
      "find Ada (Q20811) "
    );
  });

  it("absorbs a label whose own text contains parens", () => {
    const ref = refPill(
      segment("find Mercury (planet) (Q308) ", undefined, undefined, labels)
    );
    expect(ref?.token.source).toBe("Mercury (planet) (Q308)");
    expect(ref?.token.refId).toBe("Q308");
  });

  it("never swallows free words before the ref — back-scan is gated on the map's label", () => {
    const ref = refPill(segment("find human Ada (Q20811) ", undefined, undefined, labels));
    expect(ref?.token.source).toBe("Ada (Q20811)"); // "human" stays in a gap
  });

  it("does not merge an unknown id — parens stay ordinary grammar tokens", () => {
    const segs = segment("find Ada (Q999) ", undefined, undefined, labels);
    expect(segs.filter((s) => s.kind === "pill" && s.token.refId)).toHaveLength(0);
  });

  it("keeps promote-on-space: a caret inside the ref demotes the WHOLE span to a gap", () => {
    const text = "find Ada (Q20811)"; // no trailing space, caret at end
    const segs = segment(text, text.length, undefined, labels);
    expect(segs.filter((s) => s.kind === "pill" && s.token.refId)).toHaveLength(0);
  });

  it("still pills a bare known id (regression)", () => {
    const segs = segment("find Q20811 ", undefined, undefined, labels);
    const bare = segs.find((s) => s.kind === "pill" && s.token.source === "Q20811");
    expect(bare && bare.kind === "pill" ? bare.token.label : undefined).toBe("Ada");
  });
});

describe("composerSegments — pills a `prop:Label (Id)` value ref (generalized merge)", () => {
  const labels = new Map([
    ["Q5", "human"],
    ["Q64", "Berlin"],
  ]);

  const pillWithRefId = (segs: Segment[], refId: string) =>
    segs.find(
      (s): s is Extract<Segment, { kind: "pill" }> =>
        s.kind === "pill" && s.token.refId === refId
    );

  it("pills a where-clause value ref, keeping the property prefix as a gap", () => {
    const segs = segment("find human (Q5) where place of birth:Berlin (Q64) ", undefined, undefined, labels);
    const value = pillWithRefId(segs, "Q64");
    expect(value?.token).toMatchObject({ category: "source", source: "Berlin (Q64)", label: "Berlin", refId: "Q64" });
    // the `place of birth:` prefix is NOT inside the pill
    expect(value?.token.source.startsWith("place")).toBe(false);
    // no stray paren/text pills survive (keeps hasSetAlgebra / scope legend off)
    expect(segs.filter((s) => s.kind === "pill" && s.token.category === "text")).toHaveLength(0);
    // concat invariant — byte for byte
    expect(segs.map((s) => (s.kind === "pill" ? s.token.source : s.text)).join("")).toBe(
      "find human (Q5) where place of birth:Berlin (Q64) "
    );
  });

  it("still pills a plain (non-prefixed) label ref — the shipped case is unregressed", () => {
    const segs = segment("find human (Q5) ", undefined, undefined, labels);
    expect(pillWithRefId(segs, "Q5")?.token.source).toBe("human (Q5)");
  });

  it("does not treat a bare colon-word without a known id as a ref", () => {
    const segs = segment("find human where place of birth:Berlin (Q999) ", undefined, undefined, labels);
    expect(segs.filter((s) => s.kind === "pill" && s.token.refId)).toHaveLength(0);
  });

  it("does not match a label as a mid-word suffix (superhuman must not merge as human)", () => {
    const segs = segment("find superhuman (Q5) ", undefined, undefined, labels);
    const pill = pillWithRefId(segs, "Q5");
    // only "(Q5)" merges — "superhuman" is not absorbed into the pill
    expect(pill && pill.kind === "pill" ? pill.token.source : undefined).toBe("(Q5)");
    // concat invariant still holds
    expect(segs.map((s) => (s.kind === "pill" ? s.token.source : s.text)).join("")).toBe(
      "find superhuman (Q5) "
    );
  });
});

describe("composerSegments.segment — triple property phrase (opt-in `propertyPhrases`)", () => {
  const phrases = ["place of birth", "occupation"];

  it("is INERT without propertyPhrases — the DSL composer is unaffected", () => {
    const segs = segment("human place of birth Berlin");
    expect(pills(segs).some((p) => p.category === "property")).toBe(false);
    expect(pills(segs).some((p) => p.category === "open")).toBe(false);
  });

  it("merges a contiguous text-token run matching a known phrase into ONE property pill", () => {
    const segs = segment("human place of birth Berlin", undefined, undefined, undefined, phrases);
    const property = pills(segs).find((p) => p.category === "property");
    expect(property).toEqual({
      category: "property",
      source: "place of birth",
      label: "place of birth",
    });
  });

  it("pills a bare `?` as an open pill", () => {
    const segs = segment("? place of birth Berlin", undefined, undefined, undefined, phrases);
    expect(pills(segs)[0]).toEqual({ category: "open", source: "?", label: "?" });
  });

  it("prefers the longest matching phrase over a shorter overlapping one", () => {
    const overlapping = ["place", "place of birth"];
    const segs = segment("human place of birth Berlin", undefined, undefined, undefined, overlapping);
    const property = pills(segs).find((p) => p.category === "property");
    expect(property?.source).toBe("place of birth");
  });

  it("full triple: unresolved-subject gap + property pill + merged entity pill", () => {
    // `human place of birth Berlin (Q64)` -> type-gap + property pill + merged entity pill.
    const labels = new Map([["Q64", "Berlin"]]);
    const input = "human place of birth Berlin (Q64) ";
    const segs = segment(input, undefined, undefined, labels, phrases);
    expect(pills(segs)).toEqual([
      { category: "property", source: "place of birth", label: "place of birth" },
      { category: "source", source: "Berlin (Q64)", label: "Berlin", refId: "Q64" },
    ]);
    expect(segs[0]).toMatchObject({ kind: "gap" }); // "human " stays unresolved text
    expect(roundTrip(segs)).toBe(input); // round-trip invariant
  });

  it("keeps promote-on-space: a caret inside a fully-typed phrase (no trailing space) stays a gap", () => {
    const input = "human place of birth"; // caret at end, no trailing space
    const segs = segment(input, input.length, undefined, undefined, phrases);
    expect(pills(segs).some((p) => p.category === "property")).toBe(false);
    expect(roundTrip(segs)).toBe(input);
  });

  it("regression (Task 1 review): a property-phrase word that also matches an entity Label (Id) immediately after it must not corrupt segmentation", () => {
    // The resolved id's label happens to match the property phrase word; the Label (Id)
    // merge's backward scan used to re-consume it and mis-categorize it as an entity pill.
    const onlyOccupation = ["occupation"];
    const labels = new Map([["Q106", "occupation"]]);
    const input = "human occupation (Q106) engineer";
    const segs = segment(input, undefined, undefined, labels, onlyOccupation);

    // The property pill survives, untouched — the whole point of the guard.
    const property = pills(segs).find((p) => p.category === "property");
    expect(property).toEqual({
      category: "property",
      source: "occupation",
      label: "occupation",
    });
    // No span corruption: every pill's range is disjoint and monotonically
    // increasing, and the concatenation invariant still holds byte-for-byte.
    const pillSegs = segs.filter((s): s is Extract<Segment, { kind: "pill" }> => s.kind === "pill");
    for (let i = 1; i < pillSegs.length; i += 1) {
      expect(pillSegs[i]!.range[0]).toBeGreaterThanOrEqual(pillSegs[i - 1]!.range[1]);
    }
    expect(roundTrip(segs)).toBe(input);
  });
});
