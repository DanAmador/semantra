// @vitest-environment node
import { readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import * as ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * #218 review: `AuthProvider` sits in `main.tsx`, so everything it imports statically ships in the
 * entry chunk of every build, the static demo's included. supabase-js (about 115 KB) must not be
 * among it: the auth client loads with `import()`, in supabase mode, and only when there is a
 * session to keep or a sign-in to finish. This walks the static imports, as a bundler would.
 */
const here = dirname(fileURLToPath(import.meta.url));
const srcRoot = resolve(here, "../..");

const isFile = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;

const resolveFile = (base: string): string | null =>
  [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find(isFile) ?? null;

const resolveSpecifier = (from: string, specifier: string): string | null => {
  if (specifier.startsWith("@/")) return resolveFile(resolve(srcRoot, specifier.slice(2)));
  if (specifier.startsWith(".")) return resolveFile(resolve(dirname(from), specifier));
  return null;
};

interface Imports {
  /** Modules loaded with the file: `import … from`, `export … from`. Type-only imports are erased. */
  statics: string[];
  /** Modules loaded later, with `import()`. */
  dynamics: string[];
}

const importsOf = (file: string): Imports => {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const statics: string[] = [];
  const dynamics: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly) {
      statics.push((node.moduleSpecifier as ts.StringLiteral).text);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && !node.isTypeOnly) {
      statics.push((node.moduleSpecifier as ts.StringLiteral).text);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      dynamics.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { statics, dynamics };
};

/** Every module the file loads with it, packages by name and app files by path. */
const staticClosure = (entry: string) => {
  const files = new Set<string>();
  const packages = new Set<string>();
  const stack = [entry];
  while (stack.length > 0) {
    const file = stack.pop()!;
    if (files.has(file)) continue;
    files.add(file);
    for (const specifier of importsOf(file).statics) {
      const target = resolveSpecifier(file, specifier);
      if (target) stack.push(target);
      else if (!specifier.startsWith(".") && !specifier.startsWith("@/")) packages.add(specifier);
    }
  }
  return { files, packages };
};

const authProvider = resolve(srcRoot, "shared/auth/AuthProvider.tsx");
const supabaseAuth = resolve(srcRoot, "shared/auth/supabaseAuth.ts");

describe("the auth code in the entry chunk (#218 review)", () => {
  it("loads no supabase-js with AuthProvider", () => {
    const { packages, files } = staticClosure(authProvider);
    expect([...packages].filter((name) => name.startsWith("@supabase/"))).toEqual([]);
    expect(files.has(supabaseAuth)).toBe(false);
  });

  it("loads the auth client with import(), from AuthProvider's own code", () => {
    const { files } = staticClosure(authProvider);
    const loaders = [...files].filter((file) => importsOf(file).dynamics.includes("@/shared/auth/supabaseAuth"));
    expect(loaders.map((file) => file.slice(srcRoot.length + 1))).toEqual(["shared/auth/loadSupabaseAuth.ts"]);
  });
});
