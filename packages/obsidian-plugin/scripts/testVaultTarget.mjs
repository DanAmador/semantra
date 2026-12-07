// packages/obsidian-plugin/scripts/testVaultTarget.mjs
import { resolve, sep } from "node:path";

/**
 * Where make:test-vault writes (F17): the folder after the arguments' leading `--` (pnpm forwards
 * it), else SEMANTRA_TEST_VAULT. There is no default: nobody's home folder is written into the
 * repo. The vault SEMANTRA_OWNER_VAULT names, and every folder inside it, is refused.
 * @param {string[]} argv the script's arguments (process.argv.slice(2))
 * @param {Record<string, string | undefined>} env
 * @returns {{ dest: string } | { error: string }}
 */
export const testVaultTarget = (argv, env) => {
  const args = argv[0] === "--" ? argv.slice(1) : argv;
  const named = args[0] ?? env.SEMANTRA_TEST_VAULT;
  if (!named) return { error: "Name the folder: make:test-vault -- <folder>, or set SEMANTRA_TEST_VAULT." };
  const dest = resolve(named);
  const owner = env.SEMANTRA_OWNER_VAULT ? resolve(env.SEMANTRA_OWNER_VAULT) : null;
  if (owner && (dest === owner || dest.startsWith(`${owner}${sep}`))) return { error: "Refusing to write inside the owner's vault." };
  return { dest };
};
