import { describe, expect, it } from "vitest";

import { parseRepositoryAddress } from "./repositoryAddress";

const REPO = { owner: "vitejs", repo: "vite" };

describe("parseRepositoryAddress", () => {
  it.each([
    "https://github.com/vitejs/vite",
    "https://github.com/vitejs/vite/",
    "https://github.com/vitejs/vite.git",
    "http://github.com/vitejs/vite",
    "https://www.github.com/vitejs/vite",
    "github.com/vitejs/vite",
    "https://github.com/vitejs/vite/tree/main/packages",
    "https://github.com/vitejs/vite/pull/12?tab=files#diff",
    "https://github.com/vitejs/vite/releases/tag/v5.0.0",
    "git@github.com:vitejs/vite.git",
    "git@github.com:vitejs/vite",
    "ssh://git@github.com/vitejs/vite.git",
    "git://github.com/vitejs/vite.git",
    "vitejs/vite",
    "  vitejs/vite  ",
  ])("reads %s", (address) => {
    expect(parseRepositoryAddress(address)).toEqual(REPO);
  });

  it("keeps dots, dashes and underscores in a repository's name", () => {
    expect(parseRepositoryAddress("https://github.com/acme-co/my_repo.js")).toEqual({
      owner: "acme-co",
      repo: "my_repo.js",
    });
  });

  it.each(["https://gitlab.com/vitejs/vite", "git@bitbucket.org:acme/rocket.git", "https://example.com/a/b"])(
    "says %s is not on GitHub",
    (address) => {
      expect(parseRepositoryAddress(address)).toEqual({ problem: "not-github" });
    },
  );

  it.each(["", "   ", "vite", "https://github.com/vitejs", "https://github.com/", "a/b/c", "-bad/vite", "vitejs/..", "owner with space/vite"])(
    "says %j names no repository",
    (address) => {
      expect(parseRepositoryAddress(address)).toEqual({ problem: "not-a-repository" });
    },
  );
});
