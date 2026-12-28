// What the Obsidian store lints, for scripts/obsidianCheck.mjs. The store runs the recommended set of
// eslint-plugin-obsidianmd over every package the plugin ships, tests, scripts and configs left out.
// The plugin reads manifest.json from the working directory when it is imported: run from the repo root.
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

// The plugin package installs it; resolve it from there.
const require = createRequire(new URL("../packages/obsidian-plugin/package.json", import.meta.url));
const { default: obsidianmd } = await import(pathToFileURL(require.resolve("eslint-plugin-obsidianmd")));
// The store still ran these two rules of an older release on 0.1.2, and they find more than the newest does.
const { default: older } = await import(pathToFileURL(require.resolve("eslint-plugin-obsidianmd-store")));

/** The store's own list of what it does not read: tests, scripts, tool configs. */
const NOT_REVIEWED = [
  "**/*.{test,tests,spec,specs,e2e,setup,testing}.*",
  "**/{test,tests,__tests__,mocks,__mocks__,e2e,e2e-tests}/**",
  "**/{test-helpers,test_helpers,test-support,test-utils,test_utils}/**",
  "**/{test-setup,setupTests,global-setup,*-global-setup}.*",
  "**/testUtils*",
  "**/testUtils*/**",
  "**/*.config.*",
  "**/scripts/**",
];

/** Rules of the recommended set that the store does not report. */
const NOT_REPORTED = {
  "obsidianmd/prefer-active-doc": "off",
  "@typescript-eslint/no-base-to-string": "off",
  "@typescript-eslint/restrict-template-expressions": "off",
};

/** The flat config for one package, type-checked against that package's own tsconfig.json. */
export function obsidianConfig(packageDir) {
  return [
    ...obsidianmd.configs.recommended,
    { ignores: NOT_REVIEWED },
    {
      files: ["**/*.{ts,tsx,mts,cts}"],
      languageOptions: { parserOptions: { project: "./tsconfig.json", tsconfigRootDir: packageDir } },
      rules: NOT_REPORTED,
    },
    {
      files: ["**/*.{ts,tsx,mts,cts}"],
      plugins: { store: older },
      rules: { "store/no-static-styles-assignment": "error", "store/prefer-create-el": "warn" },
    },
  ];
}
