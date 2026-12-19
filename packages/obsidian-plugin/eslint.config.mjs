// The store's own rules (eslint-plugin-obsidianmd) over the plugin's source. Run: pnpm --filter @semantra/obsidian-plugin lint
import obsidianmd from "eslint-plugin-obsidianmd";

export default [
  ...obsidianmd.configs.recommended,
  { files: ["src/**/*.ts"], languageOptions: { parserOptions: { project: "./tsconfig.json", tsconfigRootDir: import.meta.dirname } } },
];
