// No imports on purpose: web's vitest runs this package (`pnpm --filter web exec vitest run --root ../obsidian-plugin`),
// and this package has no vite of its own to resolve `vite/config` from.
export default {
  resolve: {
    // The tests read core from source, like the bundle (tsconfig `paths`), so they need no core build.
    // `obsidian` ships types only, so a test that loads plugin.ts or view.ts at run time gets the stub (ticket 074);
    // a test can still replace it with vi.mock.
    alias: {
      "@semantra/core": new URL("../core/index.ts", import.meta.url).pathname,
      obsidian: new URL("./test/obsidianStub.ts", import.meta.url).pathname,
    },
  },
  test: { environment: "node", setupFiles: ["./test/page.setup.ts"], include: ["test/**/*.test.ts"] },
};
