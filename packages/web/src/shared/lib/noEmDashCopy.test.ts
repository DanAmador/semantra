// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import * as ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * No em dashes in UI copy (owner rule, design.md Copy): every string a person can read, from the
 * tab title to a toast, uses a full stop, a comma, a colon or a middot instead. Comments are free.
 * This reads the app's string literals, template text and JSX text. Only strings developers alone
 * read may keep one: a `console.*` message, and a plain `new Error(...)` thrown for a broken
 * invariant. An Error subclass's message is shown to people, so it counts.
 */

const EM_DASH = String.fromCharCode(0x2014);
/** The same dash written as an HTML entity in JSX text. */
const EM_DASH_ENTITY = /&(mdash|#8212|#x2014);/i;
const here = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(here, "../../..");
const srcRoot = resolve(webRoot, "src");

const appSourceFiles = (): string[] =>
  (readdirSync(srcRoot, { recursive: true }) as string[])
    .filter((file) => /\.tsx?$/.test(file) && !/\.(test|spec)\.tsx?$|\.d\.ts$/.test(file))
    .map((file) => resolve(srcRoot, file));

const TEXT_KINDS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.StringLiteral,
  ts.SyntaxKind.NoSubstitutionTemplateLiteral,
  ts.SyntaxKind.TemplateHead,
  ts.SyntaxKind.TemplateMiddle,
  ts.SyntaxKind.TemplateTail,
  ts.SyntaxKind.JsxText,
]);

const isConsoleCall = (node: ts.Node): boolean =>
  ts.isCallExpression(node) &&
  ts.isPropertyAccessExpression(node.expression) &&
  ts.isIdentifier(node.expression.expression) &&
  node.expression.expression.text === "console";

const isPlainError = (node: ts.Node): boolean =>
  ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "Error";

/** Whether the text sits in a console message or a plain Error, within its own statement. */
const developerOnly = (node: ts.Node): boolean => {
  for (let at = node.parent; at && !ts.isBlock(at) && !ts.isSourceFile(at); at = at.parent) {
    if (isConsoleCall(at) || isPlainError(at)) return true;
  }
  return false;
};

/** Whether a piece of text holds an em dash once escapes and entities are read. */
const hasEmDash = (node: ts.Node): boolean => {
  if (!TEXT_KINDS.has(node.kind)) return false;
  const text = (node as ts.LiteralLikeNode).text;
  return text.includes(EM_DASH) || (node.kind === ts.SyntaxKind.JsxText && EM_DASH_ENTITY.test(text));
};

/** The lines of `source` holding an em dash in text people read. */
const emDashLines = (source: ts.SourceFile): number[] => {
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    if (hasEmDash(node) && !developerOnly(node)) {
      lines.push(source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return lines;
};

const parse = (file: string, text: string): ts.SourceFile =>
  ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

const emDashesIn = (file: string): string[] => {
  const text = readFileSync(file, "utf8");
  if (!text.includes(EM_DASH) && !/\\u2014|&(mdash|#8212|#x2014);/i.test(text)) return [];
  return emDashLines(parse(file, text)).map((line) => `${relative(webRoot, file)}:${line}`);
};

describe("UI copy has no em dashes (owner rule)", () => {
  it("in the app's strings and JSX text", () => {
    expect(appSourceFiles().length).toBeGreaterThan(100);
    expect(appSourceFiles().flatMap(emDashesIn)).toEqual([]);
  });

  it("in the tab title and the social cards (index.html)", () => {
    const html = readFileSync(resolve(webRoot, "index.html"), "utf8");
    const shown = [...html.matchAll(/<title>([^<]*)<\/title>|\bcontent="([^"]*)"/g)].map((match) => match[1] ?? match[2]);
    expect(shown.length).toBeGreaterThan(3);
    expect(shown.filter((text = "") => text.includes(EM_DASH) || EM_DASH_ENTITY.test(text))).toEqual([]);
  });

  it("still catches one, and lets developer-only strings keep theirs", () => {
    const sample = [
      `const shown = "Loading ${EM_DASH} please wait";`,
      `const node = <p>Saved ${EM_DASH} done &mdash; really</p>;`,
      `class Busy extends Error { constructor() { super("Busy ${EM_DASH} retry"); } }`,
      `console.warn("cache ${EM_DASH} full");`,
      `if (bad) throw new Error(\`layer \${id} ${EM_DASH} broken\`);`,
      `const escaped = "Wait \\u2014 now";`,
    ].join("\n");
    expect(emDashLines(parse("sample.tsx", sample))).toEqual([1, 2, 3, 6]);
  });
});
