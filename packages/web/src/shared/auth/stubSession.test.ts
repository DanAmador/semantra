import { describe, expect, it } from "vitest";

import {
  createStubSession,
  normalizeStoredStubSession,
  type StubSessionDefaults,
} from "@/shared/auth/stubSession";

const defaults: StubSessionDefaults = {
  userId: "dev",
  email: "dev@local.semantra",
};

describe("stubSession", () => {
  it("creates a fresh default stub session with the canonical dev identity", () => {
    expect(createStubSession(defaults)).toEqual({
      user: {
        id: "dev",
        email: "dev@local.semantra",
      },
      accessToken: null,
      isStub: true,
    });
  });

  it("falls back to the configured stub user id when the stored id is empty", () => {
    expect(
      normalizeStoredStubSession(
        {
          user: {
            id: "   ",
            email: "dev@local.semantra",
          },
          accessToken: "ignored",
          isStub: false,
        },
        defaults,
      ),
    ).toEqual({
      user: {
        id: "dev",
        email: "dev@local.semantra",
      },
      accessToken: "ignored",
      isStub: true,
    });
  });

  it("preserves a non-legacy custom stub user id", () => {
    expect(
      normalizeStoredStubSession(
        {
          user: {
            id: "alice",
            email: "alice@example.com",
          },
          accessToken: null,
          isStub: true,
        },
        defaults,
      ),
    ).toEqual({
      user: {
        id: "alice",
        email: "alice@example.com",
      },
      accessToken: null,
      isStub: true,
    });
  });

  it("falls back to the configured stub email when the stored email is empty", () => {
    const envDefaults: StubSessionDefaults = {
      userId: "dev",
      email: "override@local.semantra",
    };

    expect(
      normalizeStoredStubSession(
        {
          user: {
            id: "",
            email: "   ",
          },
          accessToken: null,
          isStub: true,
        },
        envDefaults,
      ),
    ).toEqual({
      user: {
        id: "dev",
        email: "override@local.semantra",
      },
      accessToken: null,
      isStub: true,
    });
  });
});
