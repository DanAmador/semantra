// packages/obsidian-e2e/browser/vaultIndex.js
// What Obsidian's metadata cache answers about a vault's notes, read from their text. Pure: no page, no Node.
// It reads the test vaults' Markdown (makeVault.mjs), not all of it: simple properties, wikilinks, Markdown links, embeds, tags.

const scalar = (raw) => {
  const text = raw.trim();
  const quoted = /^(["'])(.*)\1$/.exec(text);
  if (quoted) return quoted[2];
  if (text === "" || text === "null") return null;
  if (text === "true" || text === "false") return text === "true";
  return /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : text;
};

/** The properties at the top of a note, and where the body starts. */
const readProperties = (text) => {
  const block = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!block) return { properties: undefined, bodyAt: 0 };
  const properties = {};
  let list = null;
  for (const line of block[1].split(/\r?\n/)) {
    const item = /^\s*-\s+(.*)$/.exec(line);
    if (item && list) {
      properties[list] = [...(properties[list] ?? []), scalar(item[1])];
      continue;
    }
    const pair = /^([^:\s][^:]*):\s*(.*)$/.exec(line);
    if (!pair) continue;
    const [, key, value] = pair;
    list = value === "" ? key : null;
    const inline = /^\[(?!\[)(.*)\]$/.exec(value);
    properties[key] = inline ? inline[1].split(",").map(scalar).filter((one) => one !== null) : scalar(value);
  }
  return { properties, bodyAt: block[0].length };
};

const linksIn = (properties = {}) =>
  Object.entries(properties).flatMap(([key, value]) =>
    (Array.isArray(value) ? value.map((one, at) => [`${key}.${at}`, one]) : [[key, value]]).flatMap(([at, one]) => {
      const link = typeof one === "string" ? /^\[\[([^\]|]+)(?:\|[^\]]*)?\]\]$/.exec(one) : null;
      return link ? [{ key: at, link: link[1], original: one }] : [];
    }),
  );

/** Obsidian's `CachedMetadata` for one note: the parts the plugin and its checks read. */
export const readNote = (text) => {
  const { properties, bodyAt } = readProperties(text);
  // Code holds no links; blanked, so every offset stays.
  const body = text.slice(bodyAt).replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`/g, (code) => " ".repeat(code.length));
  const links = [];
  const embeds = [];
  for (const found of body.matchAll(/(!?)(?:\[\[([^\]|\n]+)(?:\|[^\]\n]*)?\]\]|\[[^\]\n]*\]\(([^)\s]+)\))/g)) {
    const link = found[2] ?? decodeURIComponent(found[3]);
    if (/^[a-z][a-z+.-]*:/i.test(link)) continue;
    const start = bodyAt + found.index;
    (found[1] ? embeds : links).push({ link, original: found[0], position: { start: { offset: start }, end: { offset: start + found[0].length } } });
  }
  return {
    ...(properties ? { frontmatter: properties, frontmatterLinks: linksIn(properties) } : {}),
    links,
    embeds,
    headings: [...body.matchAll(/^(#{1,6})\s+(.+)$/gm)].map(([, marks, heading]) => ({ level: marks.length, heading: heading.trim() })),
    tags: [...body.matchAll(/(?:^|\s)(#[\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/gu)].map(([, tag]) => ({ tag })),
  };
};

/** Every tag of a note, with its `#`, as Obsidian's `getAllTags` gives them. */
export const allTags = (cache) => {
  const own = cache.frontmatter?.tags ?? cache.frontmatter?.tag ?? [];
  const listed = (Array.isArray(own) ? own : String(own).split(/[,\s]+/)).filter(Boolean);
  return [...listed.map((tag) => `#${String(tag).replace(/^#/, "")}`), ...cache.tags.map(({ tag }) => tag)];
};

export const parseLinktext = (linktext) => {
  const at = linktext.indexOf("#");
  return at < 0 ? { path: linktext, subpath: "" } : { path: linktext.slice(0, at), subpath: linktext.slice(at) };
};

/** Finds the note a link names: its path from the note it is in or from the root, else any note of that name. */
export const linkFinder = (paths) => {
  const known = new Set(paths);
  const byName = new Map();
  for (const path of [...paths].sort((a, b) => a.length - b.length)) {
    const name = path.split("/").at(-1).toLowerCase();
    byName.set(name, [...(byName.get(name) ?? []), path]);
  }
  return (linkpath, source) => {
    if (linkpath === "") return source;
    const file = /\.\w+$/.test(linkpath) ? linkpath : `${linkpath}.md`;
    const parts = source.split("/").slice(0, -1);
    for (const part of file.split("/")) {
      if (part === "..") parts.pop();
      else if (part !== ".") parts.push(part);
    }
    const near = parts.join("/");
    if (known.has(near)) return near;
    if (known.has(file)) return file;
    const wanted = file.toLowerCase();
    return byName.get(wanted.split("/").at(-1))?.find((path) => `/${path.toLowerCase()}`.endsWith(`/${wanted}`)) ?? null;
  };
};
