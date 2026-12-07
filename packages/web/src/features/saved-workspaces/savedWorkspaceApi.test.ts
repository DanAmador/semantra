import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createSavedWorkspace,
  loadSavedWorkspace,
  overwriteSavedWorkspace,
  SavedWorkspaceError,
  savedWorkspaceErrorMessage,
} from "./savedWorkspaceApi";

import type { WorkspaceDocV1 } from "@/entities/workspace/workspaceDoc";

/** A stand-in for supabase-js: each query chain ends in `result`, and records what it was asked. */
const fake = vi.hoisted(() => ({
  session: { user: { id: "u1" } } as object | null,
  result: { data: null as unknown, error: null as unknown },
  calls: [] as [string, ...unknown[]][],
}));

vi.mock("@/shared/auth/loadSupabaseAuth", () => ({
  loadSupabaseAuth: async () => ({
    getSupabaseAuth: () => {
      const chain: Record<string, unknown> = {};
      for (const method of ["insert", "update", "select", "eq", "order", "delete"]) {
        chain[method] = (...args: unknown[]) => {
          fake.calls.push([method, ...args]);
          return chain;
        };
      }
      chain.single = async () => fake.result;
      chain.maybeSingle = async () => fake.result;
      return {
        auth: { getSession: async () => ({ data: { session: fake.session } }) },
        from: (table: string) => {
          fake.calls.push(["from", table]);
          return chain;
        },
      };
    },
  }),
}));

const DOC: WorkspaceDocV1 = { version: 1, sources: [], namedQueries: [] };
const ROW = { id: "w1", name: "Bridges", updated_at: "2026-10-06T10:00:00Z" };

beforeEach(() => {
  fake.session = { user: { id: "u1" } };
  fake.result = { data: null, error: null };
  fake.calls = [];
});

describe("savedWorkspaceApi", () => {
  it("saves a new Workspace with its name trimmed, and returns it", async () => {
    fake.result = { data: ROW, error: null };
    await expect(createSavedWorkspace("  Bridges  ", DOC)).resolves.toEqual({
      id: "w1",
      name: "Bridges",
      updatedAt: "2026-10-06T10:00:00Z",
    });
    expect(fake.calls).toContainEqual(["from", "workspaces"]);
    expect(fake.calls).toContainEqual(["insert", { name: "Bridges", doc: DOC, datasets: [] }]);
  });

  it("refuses without an Account session", async () => {
    fake.session = null;
    const error = await createSavedWorkspace("Bridges", DOC).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(SavedWorkspaceError);
    expect((error as SavedWorkspaceError).kind).toBe("signed-out");
  });

  it("refuses a doc over the cap before asking Supabase", async () => {
    const big = { ...DOC, activeSequenceId: "x".repeat(600_000) };
    const error = await createSavedWorkspace("Big", big).catch((err: unknown) => err);
    expect((error as SavedWorkspaceError).kind).toBe("too-large");
    expect(savedWorkspaceErrorMessage(error)).toMatch(/too large to save/);
    expect(fake.calls).toEqual([]);
  });

  it("says not-found when an overwrite matches no row (deleted, or someone else's)", async () => {
    const error = await overwriteSavedWorkspace("gone", DOC).catch((err: unknown) => err);
    expect((error as SavedWorkspaceError).kind).toBe("not-found");
  });

  it("reads a malformed id as a Workspace that isn't there", async () => {
    fake.result = { data: null, error: { code: "22P02", message: "invalid input syntax for type uuid" } };
    const error = await loadSavedWorkspace("nope").catch((err: unknown) => err);
    expect((error as SavedWorkspaceError).kind).toBe("not-found");
  });

  it("tells a missing table and a network failure apart", async () => {
    fake.result = { data: null, error: { code: "PGRST205", message: "Could not find the table" } };
    expect(((await loadSavedWorkspace("w1").catch((e: unknown) => e)) as SavedWorkspaceError).kind).toBe(
      "not-configured",
    );
    fake.result = { data: null, error: { message: "TypeError: Failed to fetch" } };
    expect(((await loadSavedWorkspace("w1").catch((e: unknown) => e)) as SavedWorkspaceError).kind).toBe(
      "unavailable",
    );
  });
});
