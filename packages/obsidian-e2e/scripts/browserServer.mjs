// packages/obsidian-e2e/scripts/browserServer.mjs
// Serves the stand-in for Obsidian (../browser) on this computer only: its page, a build of the plugin, and a vault's notes.
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { basename, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const TYPES = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2" };

/** Reads files out of the newest Obsidian that `e2e:obsidian` downloaded, for its look; null when there is none. */
const obsidianFiles = (cache) => {
  const folder = join(cache, "obsidian-app");
  const newest = existsSync(folder)
    ? readdirSync(folder).filter((name) => name.endsWith(".asar")).sort((a, b) => a.localeCompare(b, "en", { numeric: true })).at(-1)
    : undefined;
  if (!newest) return () => null;
  const archive = join(folder, newest);
  const read = (at, size) => {
    const file = openSync(archive, "r");
    try {
      const bytes = Buffer.alloc(size);
      readSync(file, bytes, 0, size, at);
      return bytes;
    } finally {
      closeSync(file);
    }
  };
  // An asar is a size, a JSON list of its files, then their bytes.
  const sizes = read(0, 16);
  const start = 8 + sizes.readUInt32LE(4);
  const list = JSON.parse(read(16, sizes.readUInt32LE(12)).toString("utf8"));
  return (path) => {
    const entry = path.split("/").filter(Boolean).reduce((at, part) => at?.files?.[part], list);
    return entry?.offset === undefined ? null : read(start + Number(entry.offset), entry.size);
  };
};

/**
 * Answers with the vault's notes as they are on disk. Opening a file can take 5 ms on a computer that scans each one,
 * which on 5,000 notes is half a minute a page load: notes are read side by side, and again only once their date changes.
 */
const vaultReader = (vault) => {
  const kept = new Map();
  const readNote = async (path) => {
    const { mtimeMs, birthtimeMs } = await stat(join(vault, path));
    const known = kept.get(path);
    if (known?.mtimeMs !== mtimeMs) kept.set(path, { mtimeMs, text: await readFile(join(vault, path), "utf8") });
    return { path, text: kept.get(path).text, mtime: Math.round(mtimeMs), ctime: Math.round(birthtimeMs) };
  };
  return async () => {
    const paths = (await readdir(vault, { recursive: true })).map((path) => path.replaceAll("\\", "/")).filter((path) => /\.(md|canvas)$/.test(path) && !path.startsWith("."));
    return Buffer.from(JSON.stringify({ name: basename(vault), files: await Promise.all(paths.map(readNote)) }));
  };
};

/** @returns {Promise<{ url: string, close(): void }>} */
export const serveStandIn = async ({ vault, edition, cache, port = 0 }) => {
  const fromObsidian = obsidianFiles(cache);
  const plugin = here(`../../obsidian-plugin/dist/${edition}/`);
  const readVault = vaultReader(vault);
  // The slow first read, done before any page waits for it.
  await readVault();
  const own = (name) => readFileSync(here(`../browser/${name}`));
  const answer = (path) => {
    if (path === "/") return own("page.html");
    if (["/page.css", "/standIn.js", "/vaultIndex.js"].includes(path)) return own(path.slice(1));
    if (["/main.js", "/styles.css", "/manifest.json"].includes(path)) return readFileSync(join(plugin, path));
    if (path === "/vault.json") return readVault();
    if (path === "/app.css") return fromObsidian(path) ?? own("fallback.css");
    return /^\/(public|lib)\//.test(path) ? fromObsidian(path) : null;
  };
  const server = createServer(async (request, response) => {
    const path = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    try {
      const body = await answer(path);
      response.writeHead(body ? 200 : 404, { "content-type": TYPES[extname(path) || ".html"] ?? "application/octet-stream", "cache-control": "no-store" });
      response.end(body ?? "");
    } catch (error) {
      response.writeHead(500).end(String(error));
    }
  });
  await new Promise((done, failed) => server.once("error", failed).listen(port, "127.0.0.1", done));
  return { url: `http://localhost:${server.address().port}/`, close: () => server.close() };
};
