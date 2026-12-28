import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import js from "@eslint/js";
import react from "@eslint-react/eslint-plugin";
import r3f from "@react-three/eslint-plugin";
import eslintConfigPrettier from "eslint-config-prettier";
import importX from "eslint-plugin-import-x";
import jsxA11y from "eslint-plugin-jsx-a11y";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

const here = path.dirname(fileURLToPath(import.meta.url));
const tsFiles = ["**/*.ts", "**/*.tsx"];
const jsFiles = ["**/*.js", "**/*.jsx", "**/*.mjs", "**/*.cjs"];

// import-x carries eslint-plugin-import's rules under the same names. It is registered as `import`, so the
// rule names here and in the code's comments stay as they are.
const importRules = Object.fromEntries(
  Object.entries(importX.flatConfigs.recommended.rules).map(([rule, level]) => [rule.replace(/^import-x\//, "import/"), level])
);
// What eslint-plugin-react's recommended set checked, by its name in @eslint-react. The rest of that set has
// no counterpart: TypeScript reports duplicate props, unknown components and a render without a return, and
// React 19 no longer has string refs or isMounted. Quotes in JSX text (no-unescaped-entities) go unchecked.
const reactRules = {
  "@eslint-react/no-missing-component-display-name": "error",
  "@eslint-react/no-missing-key": "error",
  "@eslint-react/no-direct-mutation-state": "error",
  "@eslint-react/jsx-no-children-prop": "error",
  "@eslint-react/jsx-no-comment-textnodes": "error",
  "@eslint-react/dom-no-dangerously-set-innerhtml-with-children": "error",
  "@eslint-react/dom-no-find-dom-node": "error",
  "@eslint-react/dom-no-render": "error",
  "@eslint-react/dom-no-hydrate": "error",
  "@eslint-react/dom-no-render-return-value": "error",
  "@eslint-react/dom-no-unknown-property": "error",
  "@eslint-react/dom-no-unsafe-target-blank": "error",
};
const reactHooksRules = reactHooks.configs?.recommended?.rules ?? {};
const jsxA11yRules = jsxA11y.configs?.recommended?.rules ?? {};
const jsxA11yOffRules = Object.fromEntries(
  Object.keys(jsxA11yRules).map((rule) => [rule, "off"])
);
// Ban `import * as THREE from "three"` — import the named members you actually
// use instead. Expressed as an AST selector (no-restricted-imports can't allow
// named imports while banning only the namespace form). Shared into every web
// no-restricted-syntax block below, since flat-config replaces (not merges) a
// same-key rule array, so each block that sets no-restricted-syntax must include it.
const noThreeNamespaceImport = {
  selector: "ImportDeclaration[source.value='three'] > ImportNamespaceSpecifier",
  message:
    "Import the named members you use from 'three' (e.g. `import { Vector3, Color } from 'three'`) instead of the whole namespace (`import * as THREE from 'three'`).",
};
// Obsidian plugin spec §6: only the plugin's host adapter and its bundled entry import `obsidian`.
// A regex, not a gitignore-style group: `group: ["obsidian"]` also matched any path ending in
// `obsidian`, such as core's own `./ready/obsidian` (F4).
const obsidianSeamFence = {
  regex: "^obsidian(/|$)",
  message: "Only packages/obsidian-plugin/src/host and src/bundled/main.ts import obsidian (plugin spec §6).",
};
const restrictedWebImportPatterns = [
  {
    group: [
      "@/components/Canvas/*",
      "@/components/Canvas/**/*",
      "@/components/UI/*",
      "@/components/UI/**/*",
      "@/interaction/*",
      "@/interaction/**/*",
      "@/context/*",
      "@/context/**/*",
      "@/hooks/*",
      "@/hooks/**/*",
      "@/features/scene/timeline/*",
      "@/features/scene/timeline/**/*",
      "@/features/scene/ui/TimelineDock*",
      "@/store/timelineStore*",
    ],
  },
  {
    group: ["dockview-enterprise", "dockview-enterprise/*"],
    message:
      "dockview-enterprise is a paid, proprietary package. Build the feature as our own module on dockview's free defineModule API (docked layout spec §1).",
  },
  obsidianSeamFence,
];

// WCA-143 keystone fence: the 39-module `entities/query` graph is runtime-acyclic
// ONLY because every edge into the connectors barrel is `import type`. A single
// VALUE import (`import { … }`) from production code would eagerly run all
// connector modules and close the whole group into a runtime cycle. Type imports
// stay allowed; the sole sanctioned value consumer is the boot-time dynamic
// `import()` in main.tsx (DNM-59). Applied to non-test web code only (tests
// legitimately value-import connectors for setup and aren't in the runtime graph).
const connectorsBarrelFence = {
  group: ["@/entities/query/lib/connectors"],
  allowTypeImports: true,
  message:
    "Do not value-import the connectors barrel (@/entities/query/lib/connectors). Use `import type` for ConnectorId etc., or the boot-time dynamic import in main.tsx. A value import closes the entities/query runtime cycle (WCA-143).",
};
// WCA-148 layer-direction boundaries (machine-enforced; the counts can only go
// down). shared/ is the lowest layer and must never import up; app/ is the top
// composition layer that only src-root (AppRouter/main) may import. These lock in
// the WCA-138/139 relayering. NOT fenced yet (need migration first): entities→
// features (11 second-wave inversions) and the scene↔interaction cross-feature
// coupling (59/19) — tracked in git-recoverable web-cleanup-audit history.
const sharedUpwardFence = {
  group: ["@/features/*", "@/features/**", "@/entities/*", "@/entities/**", "@/app/*", "@/app/**"],
  allowTypeImports: true,
  message:
    "shared/ is the lowest layer — it must not import up into features/, entities/, or app/ (WCA-148). Move the code down (e.g. to shared/types), or invert the dependency. Type-only edges are allowed.",
};
const appLayerFence = {
  group: ["@/app/*", "@/app/**"],
  message:
    "app/ is the top composition layer — only AppRouter/main may import it. features/, entities/, and shared/ must not (WCA-148).",
};

/**
 * The lint config for a checkout rooted at `root`. A checkout that holds this repo in a folder (the
 * private repo holds it as `open/`) passes that folder as `open`: each rule then follows its package
 * to where it is, and the checkout's own packages (`packages/*` at its root) are linted beside them.
 */
export const semantraConfig = (root = here, open = "") => {
  const tsconfigRootDir = root;
  /** Each package's folder from the root, by its folder name: the root's own first. */
  const dirOf = {};
  for (const parent of new Set(["packages", path.posix.join(open, "packages")])) {
    if (!existsSync(path.join(root, parent))) continue;
    for (const name of readdirSync(path.join(root, parent)).sort()) {
      if (!(name in dirOf) && existsSync(path.join(root, parent, name, "package.json"))) dirOf[name] = `${parent}/${name}`;
    }
  }
  const at = (name) => dirOf[name] ?? `packages/${name}`;
  /** The packages this checkout has: the public repo has fewer than the private one. */
  const packageDirs = Object.keys(dirOf);
  const tsconfigsOf = (names) =>
    names.map((name) => `./${at(name)}/tsconfig.json`).filter((file) => existsSync(path.join(root, file)));
  /**
   * A private Connector's packages (their package.json names a pack): web code too, under the web's
   * React rules. The private repo has them; the public one has none.
   */
  const privateConnectorDirs = packageDirs.filter(
    (name) => JSON.parse(readFileSync(path.join(root, at(name), "package.json"), "utf8")).semantra?.privateConnector,
  );

  return [
    {
      ignores: [
        "**/node_modules/**",
        "**/dist/**",
        // The Obsidian plugin's app builds (gitignored output, like dist/).
        `${at("web")}/dist-plugin/**`,
        `${at("web")}/dist-plugin-public/**`,
        // Similar's embedding worker: a built, minified bundle, checked in so the site serves it.
        `${at("web")}/public/similar/**`,
        // Generated by openapi-typescript: its shape is not ours to lint.
        `${at("web")}/src/features/github-connector/api/githubRest.types.ts`,
        "**/build/**",
        "**/coverage/**",
        "**/.turbo/**",
        "**/.next/**",
        "**/.vite/**",
        "**/mockServiceWorker.js",
        "**/.*/**",
        "**/.claude/**",
        "**/.superpowers/**",
        "**/.codegraph/**",
        "**/.cursor/**",
        "**/.gemini/**",
        "**/.hallmark/**",
        "**/.pnpm-store/**",
      ],
    },
    js.configs.recommended,
    {
      files: [...jsFiles, ...tsFiles],
      plugins: {
        import: importX,
        "@typescript-eslint": tseslint.plugin,
      },
      settings: {
        "import-x/resolver": {
          typescript: {
            project: tsconfigsOf(["web", "server", "core", "obsidian-plugin", "cli", ...privateConnectorDirs]),
            alwaysTryTypes: true,
            noWarnOnMultipleProjects: true,
          },
        },
      },
      rules: {
        ...importRules,
        // A virtual module is written by the build (`virtual:semantra/private-connector-packs`).
        "import/no-unresolved": ["error", { ignore: ["^virtual:"] }],
        "no-unused-vars": "off",
        "no-shadow": "off",
        "no-redeclare": "off",
        // Use import plugin's rule instead - it's auto-fixable and handles TypeScript better
        "no-duplicate-imports": "off",
        "import/no-duplicates": ["error", { "prefer-inline": false, "considerQueryString": true }],
        "@typescript-eslint/no-unused-vars": [
          "warn",
          { 
            args: "all", 
            argsIgnorePattern: "^_",
            varsIgnorePattern: "^_",
            ignoreRestSiblings: true 
          },
        ],
        "@typescript-eslint/no-explicit-any": "error",
        "@typescript-eslint/no-empty-object-type": "error",
        "@typescript-eslint/consistent-type-definitions": ["error", "interface"],
        "@typescript-eslint/member-ordering": [
          "error",
          {
            default: {
              memberTypes: [
                "signature",
                "field",
                "constructor",
                "method",
              ],
              order: "as-written",
            },
          },
        ],
        "@typescript-eslint/consistent-indexed-object-style": ["error", "record"],
        "import/order": [
          "warn",
          {
            "newlines-between": "always",
            alphabetize: { order: "asc", caseInsensitive: true },
          },
        ],
      },
    },
    {
      files: tsFiles,
      languageOptions: {
        parser: tseslint.parser,
        parserOptions: {
          tsconfigRootDir,
        },
      },
      rules: {
        "no-undef": "off",
      },
    },
    {
      files: [`${at("server")}/**/*.{ts,tsx,js}`],
      languageOptions: {
        parserOptions: {
          project: [`./${at("server")}/tsconfig.json`],
          tsconfigRootDir,
        },
        globals: {
          ...globals.node,
          NodeJS: "readonly",
        },
      },
      rules: {
        ...(tseslint.configs.recommendedTypeChecked?.rules ?? {}),
        "@typescript-eslint/no-redundant-type-constituents": "error",
        "@typescript-eslint/no-inferrable-types": "error",
        "@typescript-eslint/no-shadow": [
          "error",
          {
            ignoreTypeValueShadow: true,
          },
        ],
      },
    },
    {
      files: [`${at("web")}/**/*.{ts,tsx,js,jsx}`, ...privateConnectorDirs.map((name) => `${at(name)}/**/*.{ts,tsx}`)],
      languageOptions: {
        parserOptions: {
          project: [
            `./${at("web")}/tsconfig.json`,
            `./${at("web")}/tsconfig.scripts.json`,
            ...tsconfigsOf(privateConnectorDirs),
          ],
          tsconfigRootDir,
        },
        globals: {
          ...globals.browser,
          React: "readonly",
          JSX: "readonly",
          NodeJS: "readonly",
        },
      },
      plugins: {
        "@eslint-react": react,
        "react-hooks": reactHooks,
        "jsx-a11y": jsxA11y,
        "@react-three": r3f,
      },
      rules: {
        ...reactRules,
        ...reactHooksRules,
        ...jsxA11yRules,
        ...(tseslint.configs.recommendedTypeChecked?.rules ?? {}),
        "@typescript-eslint/no-redundant-type-constituents": "error",
        "@typescript-eslint/no-inferrable-types": "error",
        "@typescript-eslint/no-shadow": [
          "error",
          {
            ignoreTypeValueShadow: true,
          },
        ],
        "react-hooks/immutability": "off",
        "react-hooks/preserve-manual-memoization": "off",
        "react-hooks/purity": "off",
        "react-hooks/refs": "off",
        "react-hooks/set-state-in-effect": "off",
        "react-hooks/static-components": "off",
        "no-restricted-imports": [
          "error",
          {
            patterns: restrictedWebImportPatterns,
          },
        ],
        ...r3f.configs.recommended.rules,
        "no-restricted-syntax": [
          "warn",
          noThreeNamespaceImport,
          {
            selector: "TSAsExpression[typeAnnotation.type='TSAnyKeyword']",
            message: "Avoid type assertions to 'any'. Use type narrowing/guards or 'unknown' instead."
          },
          {
            selector: "TSTypeAssertion[typeAnnotation.type='TSAnyKeyword']",
            message: "Avoid type assertions to 'any'. Use type narrowing/guards or 'unknown' instead."
          },
          {
            selector: "JSXAttribute[name.name='className'] Literal[value=/\\bspace-[xy]-\\d+/]",
            message: "Avoid tailwind 'space-y-*' or 'space-x-*' utility classes. Use flexbox/grid gap instead."
          },
          {
            selector: "JSXAttribute[name.name='className'] Literal[value=/\\bdark:/]",
            message: "Avoid hard-coded 'dark:' variants. Prefer semantic color tokens or variables."
          },
          {
            selector: "JSXAttribute[name.name='className'] Literal[value=/\\bz-\\[/]",
            message: "Avoid arbitrary z-index 'z-[...]'. Use semantic z-index scale classes."
          }
        ],
      },
    },
    {
      // NOTE: this broad a11y suppression over live `interaction`/`scene` trees is
      // retained as-is; re-enabling it incrementally is a behavior change filed as
      // a Phase-5 ruling (WCA-160). The dead `features/graph` and `components/shad`
      // globs were removed here.
      files: [
        `${at("web")}/src/features/interaction/**/*.{ts,tsx}`,
        `${at("web")}/src/features/scene/**/*.{ts,tsx}`,
      ],
      rules: {
        ...jsxA11yOffRules,
      },
    },
    {
      files: [`${at("web")}/src/features/interaction/ui/RadialMenu/SinkInspectors.tsx`],
      rules: {
        "react-hooks/rules-of-hooks": "off",
      },
    },
    {
      files: [
        `${at("web")}/src/features/scene/canvas/**/*.{ts,tsx}`,
        `${at("web")}/src/features/scene/graph/**/*.{ts,tsx}`,
        `${at("web")}/src/features/scene/viewcube/**/*.{ts,tsx}`,
      ],
      rules: {
        "@eslint-react/dom-no-unknown-property": "off",
      },
    },
    {
      // 06-§1 de-literalize sweep / CU6: the connector registry's core promise is
      // "feature code contains no connector-specific branches" — a bare
      // `someConnectorId === "wikidata"` / `"trustgraph"` comparison (or switch
      // case) must go through the registry seam (`connectorRegistry.get(id)` /
      // `.forConnector(node)` / a capability check) instead. Scoped to equality
      // comparisons and switch cases only — NOT every occurrence of the literal —
      // so legitimate uses (fallback-owner default values like `?? "trustgraph"`,
      // the registry's own `ConnectorId`-deriving type/const declarations, test
      // fixtures) aren't relitigated by this rule; it targets new branching code.
      // The operator regex /^[!=]==?$/ covers loose (`==`/`!=`) as well as strict
      // (`===`/`!==`) equality so a loose-equality connector branch can't slip past.
      files: [`${at("web")}/src/features/**/*.{ts,tsx}`, `${at("web")}/src/entities/**/*.{ts,tsx}`],
      ignores: ["**/*.test.ts", "**/*.test.tsx"],
      rules: {
        "no-restricted-syntax": [
          "error",
          noThreeNamespaceImport,
          {
            selector:
              "BinaryExpression[operator=/^[!=]==?$/] Literal[value='wikidata'], SwitchCase Literal[value='wikidata']",
            message:
              "Don't branch on the connector-id literal \"wikidata\". Use connectorRegistry.get(id) / .forConnector(node) / a capability check instead (06-§1).",
          },
          {
            selector:
              "BinaryExpression[operator=/^[!=]==?$/] Literal[value='trustgraph'], SwitchCase Literal[value='trustgraph']",
            message:
              "Don't branch on the connector-id literal \"trustgraph\". Use connectorRegistry.get(id) / .forConnector(node) / a capability check instead (06-§1).",
          },
        ],
      },
    },
    {
      // Exclusions (06-§1): the connectors' own implementation modules and the
      // static registration file are the ONE place the literal ids are allowed to
      // originate — everything else must consume them through the registry seam.
      files: [
        `${at("web")}/src/entities/query/lib/wikidataConnector/**/*.{ts,tsx}`,
        `${at("web")}/src/entities/query/lib/wikidataConnector.ts`,
        `${at("web")}/src/entities/query/lib/trustGraphConnector.ts`,
        `${at("web")}/src/entities/query/lib/connectors/index.ts`,
      ],
      rules: {
        "no-restricted-syntax": "off",
      },
    },
    {
      // WCA-143: apply the connectors-barrel value-import fence to production web
      // code (not tests, which set up connectors deliberately and never reach the
      // runtime bundle graph). This block re-declares no-restricted-imports so it
      // wins over the web block's legacy-only patterns for non-test files; test
      // files fall back to the web block's patterns (fence not applied).
      files: [`${at("web")}/src/**/*.{ts,tsx}`],
      ignores: ["**/*.test.ts", "**/*.test.tsx"],
      rules: {
        "no-restricted-imports": [
          "error",
          { patterns: [...restrictedWebImportPatterns, connectorsBarrelFence] },
        ],
      },
    },
    {
      // WCA-148: shared/ may not import up (features/entities/app). Re-declares
      // no-restricted-imports so it wins over the fence block above for shared/
      // files; must therefore carry the legacy + connectors patterns too.
      files: [`${at("web")}/src/shared/**/*.{ts,tsx}`],
      ignores: ["**/*.test.ts", "**/*.test.tsx"],
      rules: {
        "no-restricted-imports": [
          "error",
          { patterns: [...restrictedWebImportPatterns, connectorsBarrelFence, sharedUpwardFence] },
        ],
      },
    },
    {
      // WCA-148: features/ and entities/ may not import the app/ composition layer.
      files: [
        `${at("web")}/src/features/**/*.{ts,tsx}`,
        `${at("web")}/src/entities/**/*.{ts,tsx}`,
      ],
      ignores: ["**/*.test.ts", "**/*.test.tsx"],
      rules: {
        "no-restricted-imports": [
          "error",
          { patterns: [...restrictedWebImportPatterns, connectorsBarrelFence, appLayerFence] },
        ],
      },
    },
    {
      // Obsidian plugin spec §6: core never imports obsidian. Re-declared per block (flat config
      // replaces a rule's options), so core carries only this pattern.
      files: [`${at("core")}/**/*.ts`],
      rules: { "no-restricted-imports": ["error", { patterns: [obsidianSeamFence] }] },
    },
    {
      // Obsidian plugin spec §6: inside the plugin, only the host adapter and the bundled entry.
      files: [`${at("obsidian-plugin")}/**/*.{ts,mjs}`],
      ignores: [`${at("obsidian-plugin")}/src/host/**`, `${at("obsidian-plugin")}/src/bundled/main.ts`],
      rules: { "no-restricted-imports": ["error", { patterns: [obsidianSeamFence] }] },
    },
    {
      // Vendored shadcn/ui primitives are kept verbatim (mirrors the knip.config.ts
      // ignore). Their `space-y-*`/`space-x-*` usage is shadcn's own convention, so
      // don't flag styling in code we deliberately don't hand-edit.
      files: [`${at("web")}/src/shared/ui/primitives/**/*.{ts,tsx}`],
      rules: {
        "no-restricted-syntax": "off",
      },
    },
    {
      files: [
        "scripts/**/*.{mjs,js,cjs}",
        "trustgraph/**/*.{mjs,js,cjs}",
        `${at("web")}/scripts/**/*.{mjs,js,cjs}`,
        `${at("obsidian-plugin")}/scripts/**/*.{mjs,js,cjs}`,
        `${at("obsidian-plugin")}/*.mjs`,
        `${at("cli")}/*.mjs`,
        `${at("obsidian-e2e")}/**/*.mjs`,
      ],
      languageOptions: {
        globals: {
          ...globals.node,
        },
      },
    },
    {
      // The Obsidian end-to-end checks: mocha's own words, and functions that run inside Obsidian's page.
      // The browser config runs parts of itself in the page, as the specs do.
      files: [`${at("obsidian-e2e")}/specs/**/*.mjs`, `${at("obsidian-e2e")}/browser/*.js`, `${at("obsidian-e2e")}/wdio.browser.conf.mjs`],
      languageOptions: { globals: { ...globals.browser, ...globals.mocha } },
    },
    eslintConfigPrettier,
  ];
};

export default semantraConfig();
