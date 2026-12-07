import { readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

import {
  findPrivateConnectorPacks,
  includedPrivateConnectorPacks,
  privateConnectorPacksPlugin,
  unknownPrivateConnectorsWarning,
} from './privateConnectorBuild.js';

/** Ship third-party licence notices in every bundle (docked layout spec §1, guard rail 3; MIT requires it). */
const thirdPartyNotices = () => ({
  name: 'semantra-third-party-notices',
  generateBundle(this: { emitFile: (file: { type: 'asset'; fileName: string; source: string }) => void }) {
    this.emitFile({
      type: 'asset',
      fileName: 'THIRD_PARTY_NOTICES.txt',
      source: readFileSync(fileURLToPath(new URL('./THIRD_PARTY_NOTICES.txt', import.meta.url)), 'utf8'),
    });
  },
});

export default defineConfig(({ mode, command }) => {
  const staticBasePath = process.env.VITE_BASE_PATH ?? '/semantic-graph/';
  const envDir = '../../';

  // The private Connectors this build includes (#192): each is a package of the workspace that names
  // its pack (`privateConnectorBuild.ts`). A development run and a test run include every one found;
  // a production build only those `VITE_PRIVATE_CONNECTORS` lists, from the environment or the root
  // `.env`. The app reaches the included packs through one virtual module, so a build that does not
  // include a pack emits none of its code. A checkout without private packages finds none.
  const privateConnectorPacks = findPrivateConnectorPacks();
  const privateConnectors =
    mode === 'test'
      ? ''
      : loadEnv(mode, fileURLToPath(new URL(envDir, import.meta.url)), 'VITE_').VITE_PRIVATE_CONNECTORS;
  const unknownPrivateConnectors = unknownPrivateConnectorsWarning(privateConnectors, privateConnectorPacks);
  if (unknownPrivateConnectors) console.warn(unknownPrivateConnectors);
  const includedPacks = includedPrivateConnectorPacks(privateConnectorPacks, privateConnectors, command === 'serve');

  return {
    // GitHub Pages serves this project repo under /semantic-graph/, not root —
    // Render serves the static demo at root, so it sets VITE_BASE_PATH=/.
    base: process.env.VITE_STATIC === 'true' ? staticBasePath : '/',
    plugins: [react(), thirdPartyNotices(), privateConnectorPacksPlugin(includedPacks)],
    envDir,
    // `__SEMANTRA_MEANING__`: Similar (transformers.js) is in this build; the Obsidian plugin's app
    // build leaves it out (plugin spec R8). `__SEMANTRA_EMBEDDED__`: the app mounts inside another
    // app's document (the plugin's build only). The tab's build has Similar and is not embedded.
    define: {
      __SEMANTRA_MEANING__: "true",
      __SEMANTRA_EMBEDDED__: "false",
    },
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
        '@semantra/core': fileURLToPath(new URL('../core/dist', import.meta.url)),
        '@semantra/core/storyGraph': fileURLToPath(new URL('../core/dist/storyGraph.js', import.meta.url))
      },
      conditions: ['import', 'module', 'browser', 'default']
    },

    optimizeDeps: {
      esbuildOptions: {
        target: 'esnext',
        supported: {
          'top-level-await': true
        }
      }
    },
    build: {
      target: 'esnext'
    },
    server: {
      port: 5173,
      host: process.env.HOST || '0.0.0.0', // Allow external connections (for mobile debugging)
    },
    test: {
      environment: "node",
      include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
      // Hermetic tests: never let a developer's real Supabase `.env` (loaded via
      // `envDir` above) make unit tests construct a live client or hit the
      // network. Tests that need "configured" behavior stub env explicitly.
      env: {
        VITE_SUPABASE_URL: "",
        VITE_SUPABASE_PUBLISHABLE_KEY: "",
        VITE_SUPABASE_ANON_KEY: "",
        // pin: ambient test value was historically unpinned (tracked root .env) — tests that need true must vi.mock
        VITE_STATIC: "false",
      },
    },
  };
});
