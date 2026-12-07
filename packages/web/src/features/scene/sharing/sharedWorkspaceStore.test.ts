import { beforeEach, describe, expect, it, vi } from "vitest";

import type { WorkspaceDocV1 } from "@/entities/workspace/workspaceDoc";

/**
 * `sharedWorkspaceStore` imports `supabase` + `isSupabaseConfigured` directly
 * from `@/shared/api/supabaseClient` and `serializeWorkspace` from
 * `@/entities/workspace/workspaceDoc`, so both are mocked at their module
 * boundary. A shared `holder` (via `vi.hoisted`) lets each test swap in a fresh
 * fake client (or `null`, for the unconfigured path); `isSupabaseConfigured`
 * derives from the same holder so the two stay consistent. Mirrors the getter
 * pattern in `supabaseVectorTier.test.ts`.
 */
const holder = vi.hoisted(() => ({
  current: null as SupabaseMock | null,
  doc: { version: 1, sources: [], namedQueries: [] } as WorkspaceDocV1,
}));

vi.mock("@/shared/api/supabaseClient", () => ({
  get supabase() {
    return holder.current;
  },
  isSupabaseConfigured: () => holder.current !== null,
}));

vi.mock("@/entities/workspace/workspaceDoc", () => ({
  serializeWorkspace: () => holder.doc,
}));

interface InsertCall {
  slug: string;
  doc: WorkspaceDocV1;
  forked_from: string | null;
}

interface SupabaseMock {
  from: ReturnType<typeof vi.fn>;
  insertCalls: InsertCall[];
  selectSlugs: string[];
}

const makeSupabaseMock = (opts: {
  insertError?: { message: string; code?: string };
  insertThrows?: Error;
  selectResult?: { data: { doc: WorkspaceDocV1 } | null; error?: { message: string } | null };
}): SupabaseMock => {
  const insertCalls: InsertCall[] = [];
  const selectSlugs: string[] = [];

  const from = vi.fn((_table: string) => ({
    insert: vi.fn(async (row: InsertCall) => {
      insertCalls.push(row);
      if (opts.insertThrows) throw opts.insertThrows;
      return { data: null, error: opts.insertError ?? null };
    }),
    select: vi.fn(() => ({
      eq: vi.fn((_col: string, slug: string) => {
        selectSlugs.push(slug);
        return {
          maybeSingle: vi.fn(async () => opts.selectResult ?? { data: null, error: null }),
        };
      }),
    })),
  }));

  return { from, insertCalls, selectSlugs };
};

describe("sharedWorkspaceStore", () => {
  beforeEach(() => {
    holder.current = null;
    holder.doc = { version: 1, sources: [], namedQueries: [] };
  });

  describe("unconfigured (supabase === null)", () => {
    it("shareWorkspace throws instead of silently no-oping", async () => {
      const { shareWorkspace } = await import("./sharedWorkspaceStore");
      await expect(shareWorkspace()).rejects.toThrow(/isn't configured/);
    });

    it("loadSharedWorkspace throws instead of silently no-oping", async () => {
      const { loadSharedWorkspace } = await import("./sharedWorkspaceStore");
      await expect(loadSharedWorkspace("abc")).rejects.toThrow(/isn't configured/);
    });
  });

  describe("shareWorkspace (configured)", () => {
    it("inserts a new row with a >=12-char slug and forked_from null by default", async () => {
      const mock = makeSupabaseMock({});
      holder.current = mock;
      const { shareWorkspace } = await import("./sharedWorkspaceStore");

      const { slug } = await shareWorkspace();

      expect(mock.insertCalls).toHaveLength(1);
      expect(slug).toBe(mock.insertCalls[0].slug);
      expect(slug.length).toBeGreaterThanOrEqual(12);
      expect(mock.insertCalls[0].forked_from).toBeNull();
      // The Scene's doc, with the physics mode it was shared in (the default, Force, here).
      expect(mock.insertCalls[0].doc).toEqual({ ...holder.doc, simulationPresetId: "force" });
    });

    it("threads forkedFrom into the insert as forked_from", async () => {
      const mock = makeSupabaseMock({});
      holder.current = mock;
      const { shareWorkspace } = await import("./sharedWorkspaceStore");

      await shareWorkspace({ forkedFrom: "origin-slug-123456" });

      expect(mock.insertCalls[0].forked_from).toBe("origin-slug-123456");
    });

    it("mints a distinct slug on each call (never reuses/overwrites)", async () => {
      const mock = makeSupabaseMock({});
      holder.current = mock;
      const { shareWorkspace } = await import("./sharedWorkspaceStore");

      const a = await shareWorkspace();
      const b = await shareWorkspace();

      expect(a.slug).not.toBe(b.slug);
      expect(mock.insertCalls).toHaveLength(2);
    });

    it("rejects an oversized doc client-side without inserting (512 KB guard)", async () => {
      const mock = makeSupabaseMock({});
      holder.current = mock;
      // A doc whose JSON exceeds 512 KB — a big padding string does it.
      holder.doc = {
        version: 1,
        sources: [],
        namedQueries: [],
        // @ts-expect-error — test-only oversized payload
        _pad: "x".repeat(600_000),
      };
      const { shareWorkspace } = await import("./sharedWorkspaceStore");

      await expect(shareWorkspace()).rejects.toThrow(/too large/);
      expect(mock.insertCalls).toHaveLength(0);
    });

    it("surfaces an insert error as a thrown Error", async () => {
      const mock = makeSupabaseMock({ insertError: { message: "rls denied" } });
      holder.current = mock;
      const { shareWorkspace } = await import("./sharedWorkspaceStore");

      await expect(shareWorkspace()).rejects.toThrow(/rls denied/);
    });
  });

  describe("shareWorkspace error taxonomy", () => {
    it("classifies a missing-table (relation-missing) insert error as not-configured", async () => {
      const mock = makeSupabaseMock({
        insertError: {
          message: "Could not find the table 'public.shared_workspaces' in the schema cache",
          code: "PGRST205",
        },
      });
      holder.current = mock;
      const { shareWorkspace, ShareError, shareErrorMessage } = await import(
        "./sharedWorkspaceStore"
      );

      const err = await shareWorkspace().catch((e) => e);
      expect(err).toBeInstanceOf(ShareError);
      expect((err as InstanceType<typeof ShareError>).kind).toBe("not-configured");
      expect(shareErrorMessage(err)).toBe("Sharing isn't configured in this build.");
    });

    it("classifies a thrown network failure as unavailable", async () => {
      const mock = makeSupabaseMock({ insertThrows: new Error("Failed to fetch") });
      holder.current = mock;
      const { shareWorkspace, ShareError, shareErrorMessage } = await import(
        "./sharedWorkspaceStore"
      );

      const err = await shareWorkspace().catch((e) => e);
      expect(err).toBeInstanceOf(ShareError);
      expect((err as InstanceType<typeof ShareError>).kind).toBe("unavailable");
      expect(shareErrorMessage(err)).toBe(
        "Couldn't reach the sharing service, try again."
      );
    });

    it("maps the unconfigured case to the not-configured message", async () => {
      holder.current = null;
      const { shareWorkspace, shareErrorMessage } = await import(
        "./sharedWorkspaceStore"
      );
      const err = await shareWorkspace().catch((e) => e);
      expect(shareErrorMessage(err)).toBe("Sharing isn't configured in this build.");
    });

    // Sharing polish: a visitor must never read raw server text. The diagnostic
    // stays on the error (the dialog logs it with console.debug), and the visitor
    // gets a plain sentence.
    it("shows a plain sentence for unknown errors, never the raw server text", async () => {
      const mock = makeSupabaseMock({ insertError: { message: "rls denied" } });
      holder.current = mock;
      const { shareWorkspace, shareErrorMessage } = await import(
        "./sharedWorkspaceStore"
      );
      const err = await shareWorkspace().catch((e) => e);
      expect(shareErrorMessage(err)).toBe("Couldn't share this scene. Try again in a moment.");
      expect(shareErrorMessage(err)).not.toMatch(/rls denied/);
      // The diagnostic is still there for the console.
      expect((err as Error).message).toMatch(/rls denied/);
    });

    it("shows the same plain sentence for an error it has never seen", async () => {
      const { shareErrorMessage } = await import("./sharedWorkspaceStore");
      expect(shareErrorMessage(new TypeError("x is not a function"))).toBe(
        "Couldn't share this scene. Try again in a moment.",
      );
      expect(shareErrorMessage("weird")).toBe("Couldn't share this scene. Try again in a moment.");
    });
  });

  describe("loadSharedWorkspace (configured)", () => {
    it("returns the doc for a matching slug", async () => {
      const doc: WorkspaceDocV1 = { version: 1, sources: [], namedQueries: [] };
      const mock = makeSupabaseMock({ selectResult: { data: { doc }, error: null } });
      holder.current = mock;
      const { loadSharedWorkspace } = await import("./sharedWorkspaceStore");

      const result = await loadSharedWorkspace("wanted-slug");
      expect(result).toBe(doc);
      expect(mock.selectSlugs).toEqual(["wanted-slug"]);
    });

    it("throws SharedWorkspaceNotFoundError when the slug is missing", async () => {
      const mock = makeSupabaseMock({ selectResult: { data: null, error: null } });
      holder.current = mock;
      const { loadSharedWorkspace, SharedWorkspaceNotFoundError } = await import(
        "./sharedWorkspaceStore"
      );

      await expect(loadSharedWorkspace("nope")).rejects.toBeInstanceOf(
        SharedWorkspaceNotFoundError
      );
    });

    it("surfaces a query error as a thrown Error", async () => {
      const mock = makeSupabaseMock({
        selectResult: { data: null, error: { message: "boom" } },
      });
      holder.current = mock;
      const { loadSharedWorkspace } = await import("./sharedWorkspaceStore");

      await expect(loadSharedWorkspace("x")).rejects.toThrow(/boom/);
    });
  });
});

// Sharing polish: "Couldn't open this shared scene: <raw error>" showed server
// and engine text to whoever opened a link. Every failure now maps to a plain
// sentence by kind; the raw error stays on the error object for console.debug.
describe("opening a shared link: plain-language failures", () => {
  beforeEach(() => {
    holder.current = null;
  });

  const loadError = async (opts: Parameters<typeof makeSupabaseMock>[0] | null) => {
    holder.current = opts ? makeSupabaseMock(opts) : null;
    const store = await import("./sharedWorkspaceStore");
    const err = await store.loadSharedWorkspace("some-slug").catch((e: unknown) => e);
    return { err, message: store.sharedLoadErrorMessage(err) };
  };

  it("a missing link says so", async () => {
    const { message } = await loadError({ selectResult: { data: null, error: null } });
    expect(message).toBe("This shared scene couldn't be found. The link may be wrong or removed.");
  });

  it("an unreachable service is a connection problem, not a stack trace", async () => {
    const { err, message } = await loadError({
      selectResult: { data: null, error: { message: "TypeError: Failed to fetch" } },
    });
    expect(message).toBe("Couldn't reach the sharing service. Check your connection and try again.");
    expect((err as Error).message).toMatch(/Failed to fetch/);
  });

  it("an unconfigured build says so", async () => {
    const { message } = await loadError(null);
    expect(message).toBe("Sharing isn't configured on this deployment.");
  });

  // Review Important 1: a deployment with the Supabase env set but the
  // migration not applied. Share already said "isn't configured"; opening a
  // link fell through to the generic fallback because the load path dropped
  // the error `code`.
  it.each([
    ["PGRST205", "Could not find the table 'public.shared_workspaces' in the schema cache"],
    ["42P01", 'relation "public.shared_workspaces" does not exist'],
  ])("a missing table (%s) says sharing isn't configured, like Share does", async (code, msg) => {
    const { message } = await loadError({
      selectResult: { data: null, error: { message: msg, code } as { message: string } },
    });
    expect(message).toBe("Sharing isn't configured on this deployment.");
  });

  it("any other database error gets a plain fallback, never the raw text", async () => {
    const { message } = await loadError({
      selectResult: { data: null, error: { message: "permission denied for table shared_workspaces" } },
    });
    expect(message).toBe("Couldn't open this shared scene. Try again in a moment.");
  });

  // Loaded fine, but this build cannot read it (an older document version or
  // query shape). `hydrateWorkspace` throws plain Errors; the route tags them.
  it("a scene this version cannot read says so", async () => {
    const { SharedLoadError, sharedLoadErrorMessage } = await import("./sharedWorkspaceStore");
    expect(
      sharedLoadErrorMessage(
        new SharedLoadError("unreadable", "Unsupported workspace document version: 2"),
      ),
    ).toBe("This shared scene can't be opened in this version of Semantra.");
  });

  it("anything unexpected gets the same plain fallback", async () => {
    const { sharedLoadErrorMessage } = await import("./sharedWorkspaceStore");
    expect(sharedLoadErrorMessage(new Error("Cannot read properties of undefined"))).toBe(
      "Couldn't open this shared scene. Try again in a moment.",
    );
  });
});

describe("transport failures are not leaked as raw exception text", () => {
  it("maps a supabase-js 'Failed to fetch' into the written unavailable copy", async () => {
    // supabase-js RESOLVES with an error on a transport failure rather than throwing, so
    // the try/catch around the insert never sees it. Before this, a visitor whose network
    // (or Supabase project) was unreachable was shown the literal string
    // "Failed to share scene: TypeError: Failed to fetch".
    const { classifyInsertError } = await import("@/features/scene/sharing/sharedWorkspaceStore");
    const err = classifyInsertError({ message: "TypeError: Failed to fetch" });
    expect(err.kind).toBe("unavailable");
    const { shareErrorMessage } = await import("@/features/scene/sharing/sharedWorkspaceStore");
    expect(shareErrorMessage(err)).toBe("Couldn't reach the sharing service, try again.");
  });

  it("still reports a missing table as not-configured", async () => {
    const { classifyInsertError } = await import("@/features/scene/sharing/sharedWorkspaceStore");
    const err = classifyInsertError({
      code: "PGRST205",
      message: "Could not find the table 'public.shared_workspaces' in the schema cache",
    });
    expect(err.kind).toBe("not-configured");
  });

  it("leaves a genuinely unknown database error as unknown", async () => {
    const { classifyInsertError } = await import("@/features/scene/sharing/sharedWorkspaceStore");
    const err = classifyInsertError({ code: "23505", message: "duplicate key value" });
    expect(err.kind).toBe("unknown");
  });
});
