/** The plugin runs in Obsidian's page, which has `window` and `self`; these tests run in plain Node, which has neither. */
for (const name of ["window", "self"]) {
  if (!(name in globalThis)) Object.defineProperty(globalThis, name, { value: globalThis, configurable: true, writable: true });
}

export {};
