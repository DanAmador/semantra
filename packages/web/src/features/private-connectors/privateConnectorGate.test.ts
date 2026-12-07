import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { findPrivateConnectorPacks, PRIVATE_CONNECTOR_PACKS_MODULE } from "../../../privateConnectorBuild";

/**
 * What keeps a private Connector out of the public build, checked over the source (#192).
 *
 * A private Connector's code lives in its own package beside the web's (`packages/<name>`), and
 * the app reaches it only through the build's virtual module, which lists the packs a build
 * includes. One import from the app into such a package puts it, and what it imports, back in
 * every build; in the public repo, which has no such package, the build breaks. This suite fails
 * then, without a build; `scripts/checkPublicBundle.mjs` checks what a real build emitted.
 */

const SRC = fileURLToPath(new URL("../../", import.meta.url));
const WEB = resolve(SRC, "..");
/** The one module that reads the packs, through the virtual module. */
const LOADER = "features/private-connectors/loadPrivateConnectorPacks.ts";

const sourceFiles = (folder: string): string[] =>
  readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });

const fromSrc = (path: string): string => relative(SRC, path).split(sep).join("/");
/** A test never reaches a build. A private Connector's own tests live in its package. */
const isTest = (path: string): boolean => /\.test\.tsx?$/.test(path);
const isFixture = (path: string): boolean => path.includes("/__fixtures__/");

interface ModuleReference {
  specifier: string;
  dynamic: boolean;
}

/** Every module a source file names, comments aside. */
const referencesOf = (source: string): ModuleReference[] => {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const references: ModuleReference[] = [];
  for (const match of code.matchAll(/\b(?:import|export)\s+(?:type\s+)?(?:[^"';]*?\sfrom\s+)?["']([^"']+)["']/g)) {
    references.push({ specifier: match[1]!, dynamic: false });
  }
  for (const match of code.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)) {
    references.push({ specifier: match[1]!, dynamic: true });
  }
  return references;
};

/** Whether a relative specifier, written in `file`, leaves the web's `src`. */
const leavesSrc = (specifier: string, file: string): boolean =>
  specifier.startsWith(".") && fromSrc(resolve(dirname(join(SRC, file)), specifier)).startsWith("..");

/** The private packages' names, as a package specifier would name them. */
const privatePackageNames = findPrivateConnectorPacks().map((pack) => pack.name);
const namesPrivatePackage = (specifier: string): boolean =>
  privatePackageNames.some((name) => specifier === name || specifier.startsWith(`${name}/`));

const allFiles = sourceFiles(SRC).map(fromSrc);
/** Every module a public build may bundle: tests and fixtures never are (the last check here). */
const publicFiles = allFiles.filter((file) => !isTest(file) && !isFixture(file));

describe("the private Connector gate", () => {
  it("finds the source it guards, and the private packages of this checkout", () => {
    expect(publicFiles.length).toBeGreaterThan(500);
    expect(publicFiles).toContain(LOADER);
    // The private repo has private packages; the public repo has none, and this stays green there.
    for (const pack of findPrivateConnectorPacks()) expect(pack.pack.startsWith(WEB)).toBe(false);
  });

  it("reads the imports it must catch", () => {
    expect(
      referencesOf(`
        import { a } from "../../../../other/core";
        import type { B } from "@semantra/somewhere";
        import "./side-effect";
        // import { no } from "../../../../commented";
        const lazy = () => import("../lazy");
      `),
    ).toEqual([
      { specifier: "../../../../other/core", dynamic: false },
      { specifier: "@semantra/somewhere", dynamic: false },
      { specifier: "./side-effect", dynamic: false },
      { specifier: "../lazy", dynamic: true },
    ]);
    expect(leavesSrc("../../../../other/core", "features/datasets/model/x.ts")).toBe(true);
    expect(leavesSrc("../model/importGraph", "features/datasets/ui/x.ts")).toBe(false);
  });

  it("no module of the app reaches outside the web's source, or names a private package", () => {
    const reaching = publicFiles.flatMap((file) =>
      referencesOf(readFileSync(join(SRC, file), "utf8"))
        .filter((reference) => leavesSrc(reference.specifier, file) || namesPrivatePackage(reference.specifier))
        .map((reference) => `${file} imports ${reference.specifier}`),
    );
    expect(reaching).toEqual([]);
  });

  it("only the pack loader reads the build's list of packs", () => {
    const readers = publicFiles.filter((file) =>
      referencesOf(readFileSync(join(SRC, file), "utf8")).some((reference) => reference.specifier === PRIVATE_CONNECTOR_PACKS_MODULE),
    );
    expect(readers).toEqual([LOADER]);
  });

  // A module of the app that imports a fixture would bundle it, and whatever the fixture imports.
  it("no module of the app imports a fixture: only tests and other fixtures do", () => {
    const importers = allFiles.filter((file) => !isTest(file) && !isFixture(file));
    const reaching = importers.flatMap((file) =>
      referencesOf(readFileSync(join(SRC, file), "utf8"))
        .filter((reference) => reference.specifier.includes("__fixtures__"))
        .map((reference) => `${file} imports ${reference.specifier}`),
    );
    expect(reaching).toEqual([]);
  });
});
