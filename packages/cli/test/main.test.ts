import { promises as fsp } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { HELP, VERSION } from "../src/args";
import { indexPaths } from "../src/indexFile";
import { run, type Deps } from "../src/main";

import { cleanUp, exists, FakeEmbedder, fixtureVault, tempDir, testEnv } from "./helpers";

afterEach(cleanUp);

const drive = async (argv: string[], options: { cwd?: string; tty?: boolean; signal?: AbortSignal; fake?: FakeEmbedder } = {}) => {
  let stdout = "";
  let stderr = "";
  let made = 0;
  const fake = options.fake ?? new FakeEmbedder();
  const deps: Deps = {
    stdout: { write: (text) => void (stdout += text) },
    stderr: { write: (text) => void (stderr += text) },
    stdoutIsTTY: options.tty ?? false,
    cwd: options.cwd ?? (await tempDir()),
    env: {},
    index: testEnv({ now: () => Date.now(), sleep: async () => undefined }),
    makeEmbedder: () => {
      made += 1;
      return fake;
    },
    ...(options.signal ? { signal: options.signal } : {}),
  };
  const code = await run(argv, deps);
  return { code, stdout, stderr, fake, made };
};

const MAPS = "how do maps resolve tickets";

describe("run", () => {
  it("prints help and the version, which are not errors", async () => {
    expect(await drive(["--help"])).toMatchObject({ code: 0, stdout: HELP });
    expect(await drive(["--version"])).toMatchObject({ code: 0, stdout: `${VERSION}\n` });
  });

  it("exits 2 with a line on stderr and nothing on stdout for a wrong command line", async () => {
    const result = await drive(["search"]);
    expect(result.code).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("needs a query");
  });

  it("answers JSON when stdout is not a terminal, with the wayfinder README first, and keeps progress off stdout", async () => {
    const root = await fixtureVault();
    const { code, stdout, stderr } = await drive(["search", MAPS, "--vault", root]);
    expect(code).toBe(0);
    const answer = JSON.parse(stdout) as { query: string; vault: string; hits: { path: string; score: number; passage: { text: string } }[]; pending: number; embedded: number };
    expect(answer.query).toBe(MAPS);
    expect(answer.vault).toBe(root);
    expect(answer.hits[0]!.path).toBe("wayfinder/README.md");
    expect(answer.hits[0]!.passage.text).toContain("Maps resolve tickets");
    expect(answer).toMatchObject({ pending: 0, embedded: 6 });
    expect(stderr).toContain("embedding 6 texts");
  });

  it("answers text on a terminal, and obeys --json and --text either way", async () => {
    const root = await fixtureVault();
    expect((await drive(["search", MAPS, "--vault", root], { tty: true })).stdout).toMatch(/^1\. wayfinder\/README\.md/);
    expect(JSON.parse((await drive(["search", MAPS, "--vault", root, "--json"], { tty: true })).stdout).hits).toBeInstanceOf(Array);
    expect((await drive(["search", MAPS, "--vault", root, "--text"])).stdout).toMatch(/^1\. wayfinder\/README\.md/);
  });

  it("limits the hits", async () => {
    const root = await fixtureVault();
    const { stdout } = await drive(["search", MAPS, "--vault", root, "--limit", "2"]);
    expect(JSON.parse(stdout).hits).toHaveLength(2);
  });

  it("walks a subfolder up to the vault, so the index sits at the vault's root", async () => {
    const root = await fixtureVault();
    const { code, stdout } = await drive(["search", MAPS, "--vault", join(root, "wayfinder", "issues")]);
    expect(code).toBe(0);
    expect(JSON.parse(stdout).vault).toBe(root);
    expect(await exists(indexPaths(root).vectors)).toBe(true);
    expect(await exists(join(root, "wayfinder", "issues", ".semantra"))).toBe(false);
  });

  it("uses the working folder when no --vault is given", async () => {
    const root = await fixtureVault();
    const { stdout } = await drive(["search", MAPS], { cwd: join(root, "kitchen") });
    expect(JSON.parse(stdout).vault).toBe(root);
  });

  it("says a vault folder that does not exist does not, and exits 1", async () => {
    const result = await drive(["search", MAPS, "--vault", join(await tempDir(), "nowhere")]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("does not exist");
    expect(result.stdout).toBe("");
  });

  it("closes its embedder when it is done, and when it fails", async () => {
    const root = await fixtureVault();
    const ok = await drive(["search", MAPS, "--vault", root]);
    expect(ok.fake.closed).toBe(true);
    const failing = await drive(["search", MAPS, "--vault", await fixtureVault()], { fake: new FakeEmbedder({ loadError: new Error("offline") }) });
    expect(failing.code).toBe(1);
    expect(failing.stderr).toContain("offline");
    expect(failing.fake.closed).toBe(true);
  });

  it("exits 130 when it was stopped", async () => {
    const root = await fixtureVault();
    const controller = new AbortController();
    const fake = new FakeEmbedder({ delayMs: 50 });
    setTimeout(() => controller.abort(), 70);
    const result = await drive(["search", MAPS, "--vault", root], { signal: controller.signal, fake });
    expect(result.code).toBe(130);
    expect(await exists(indexPaths(root).marker)).toBe(false);
  });

  it("exits 1 and says how many notes are left when the workers die in the middle of `semantra index`", async () => {
    const root = await fixtureVault();
    const result = await drive(["index", "--vault", root], { fake: new FakeEmbedder({ dieAfter: 2 }) });
    expect(result.code).toBe(1);
    expect(JSON.parse(result.stdout)).toEqual({ vault: root, notes: 6, embedded: 2, pending: 4, failed: 0 });
    expect(result.stderr).toContain("semantra: An embedding worker stopped (exit 1). 4 notes have no vector yet; run semantra again to carry on.");
    expect(result.stderr).not.toContain("could not embed");
    expect(await exists(indexPaths(root).marker)).toBe(false);
  });

  it("exits 1, with nothing on stdout, when the workers die in the middle of `semantra search`", async () => {
    const result = await drive(["search", MAPS, "--vault", await fixtureVault()], { fake: new FakeEmbedder({ dieAfter: 2 }) });
    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("semantra: An embedding worker stopped (exit 1). 4 notes have no vector yet");
  });

  it("exits 130, with nothing on stdout, when it is stopped while the model loads for the query", async () => {
    const root = await fixtureVault();
    await drive(["index", "--vault", root]);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 50);
    const result = await drive(["search", MAPS, "--vault", root], { signal: controller.signal, fake: new FakeEmbedder({ hangUntilClosed: true }) });
    expect(result.code).toBe(130);
    expect(result.stdout).toBe("");
  });

  it("indexes with `semantra index` and then embeds nothing", async () => {
    const root = await fixtureVault();
    const first = await drive(["index", "--vault", root]);
    expect(JSON.parse(first.stdout)).toEqual({ vault: root, notes: 6, embedded: 6, pending: 0, failed: 0 });
    expect(first.fake.texts).toHaveLength(6);
    const second = await drive(["index", "--vault", root]);
    expect(JSON.parse(second.stdout)).toMatchObject({ embedded: 0, pending: 0 });
    expect(second.fake.texts).toEqual([]);
    expect(await fsp.readdir(indexPaths(root).dir)).toContain(`vectors-${indexPaths(root).id}.json`);
  });

  it("keeps search's envelope and hit shape as sb-workflow reads them", async () => {
    const { stdout } = await drive(["search", MAPS, "--vault", await fixtureVault()]);
    const answer = JSON.parse(stdout) as { hits: Record<string, unknown>[] };
    expect(Object.keys(answer)).toEqual(["query", "vault", "hits", "pending", "notes", "embedded", "failed"]);
    expect(Object.keys(answer.hits[0]!)).toEqual(["path", "score", "cosine", "passage"]);
    expect(Object.keys(answer.hits[0]!.passage as object)).toEqual(["index", "cosine", "text"]);
  });
});

const TICKET = "wayfinder/issues/010 Alpha ticket.md";

describe("semantra links", () => {
  it("answers { note, vault, links } with no model and no index, and the ticket's blockers and tags among them", async () => {
    const root = await fixtureVault("graph");
    const { code, stdout, stderr, made } = await drive(["links", "010 alpha ticket", "--vault", root, "--relation", "blocked_by", "--relation", "tagged"]);
    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({
      note: TICKET,
      vault: root,
      links: [
        { path: "wayfinder/issues/011 Beta ticket.md", label: "Beta ticket", kind: "note", relation: "blocked_by", direction: "out" },
        { path: "tag:status/open", label: "status/open", kind: "tag", relation: "tagged", direction: "out" },
        { path: "tag:wayfinder/ticket", label: "wayfinder/ticket", kind: "tag", relation: "tagged", direction: "out" },
      ],
    });
    expect(made).toBe(0);
    expect(await exists(indexPaths(root).dir)).toBe(false);
  });

  it("lists every relation in and out when none is asked for, and filters by direction", async () => {
    const root = await fixtureVault("graph");
    const all = JSON.parse((await drive(["links", "Projects/Alpha", "--vault", root])).stdout) as { links: { relation: string; direction: string }[] };
    expect(all.links.map((link) => `${link.direction} ${link.relation}`)).toEqual(["out links_to", "out tagged", "in contains", "in links_to", "in links_to"]);
    const into = JSON.parse((await drive(["links", "Projects/Alpha", "--vault", root, "--direction", "in", "--relation", "links_to"])).stdout) as { links: { path: string }[] };
    expect(into.links.map((link) => link.path)).toEqual(["Home.md", TICKET]);
  });

  it("prints readable text on a terminal", async () => {
    const root = await fixtureVault("graph");
    const { stdout } = await drive(["links", "010 alpha ticket", "--vault", root, "--relation", "blocked_by", "--relation", "tagged"], { tty: true });
    expect(stdout).toBe(
      [
        TICKET,
        "  out blocked_by  wayfinder/issues/011 Beta ticket.md   Beta ticket",
        "  out tagged      tag:status/open",
        "  out tagged      tag:wayfinder/ticket",
        "",
      ].join("\n"),
    );
  });

  it("exits 2 for an ambiguous name, listing the candidates on stderr and as { error, candidates } in JSON", async () => {
    const root = await fixtureVault("graph");
    const result = await drive(["links", "plan", "--vault", root]);
    expect(result.code).toBe(2);
    expect(JSON.parse(result.stdout)).toEqual({ error: '"plan" names 2 notes. Give the path of one.', candidates: ["Dup/Plan.md", "Notes/Plan.md"] });
    expect(result.stderr).toContain('semantra: "plan" names 2 notes. Give the path of one.');
    expect(result.stderr).toContain("  Dup/Plan.md\n  Notes/Plan.md\n");
    expect(result.made).toBe(0);
  });

  it("exits 2 for an unknown name, with the likeliest notes, and nothing on stdout as text", async () => {
    const root = await fixtureVault("graph");
    const json = await drive(["links", "ticket", "--vault", root]);
    expect(json.code).toBe(2);
    expect(JSON.parse(json.stdout).candidates).toEqual(["wayfinder/issues/011 Beta ticket.md", "wayfinder/issues/010 Alpha ticket.md"].sort((a, b) => a.length - b.length || (a < b ? -1 : 1)));
    const text = await drive(["links", "nothing at all", "--vault", root, "--text"]);
    expect(text.code).toBe(2);
    expect(text.stdout).toBe("");
    expect(text.stderr).toContain('No note is named "nothing at all" in this vault.');
  });

  it("exits 2 for an unknown relation, naming the known ones, before it reads the vault", async () => {
    const result = await drive(["links", "Home", "--relation", "linked_to", "--vault", await fixtureVault("graph")]);
    expect(result.code).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain('Unknown relation "linked_to". The relations are contains, links_to, links_to_block, embeds, refers_to, blocked_by, up, related, property, tagged,');
  });

  it("takes a tag's id too, as the note", async () => {
    const root = await fixtureVault("graph");
    const answer = JSON.parse((await drive(["links", "tag:homestudio", "--vault", root, "--direction", "out"])).stdout) as { note: string; links: { path: string }[] };
    expect(answer.note).toBe("tag:homestudio");
    expect(answer.links.map((link) => link.path)).toEqual(["tag:homestudio/audio", "tag:homestudio/text-cuts"]);
  });
});

describe("semantra tag", () => {
  it("answers { tag, vault, notes, nested } with no model and no index", async () => {
    const root = await fixtureVault("graph");
    const { code, stdout, made } = await drive(["tag", "#homestudio", "--vault", root]);
    expect(code).toBe(0);
    expect(JSON.parse(stdout)).toEqual({
      tag: "homestudio",
      vault: root,
      notes: [
        { path: "Home.md", label: "Home", tags: ["homestudio"] },
        { path: "Projects/Alpha.md", label: "Alpha", tags: ["homestudio/text-cuts"] },
        { path: "Projects/Beta.md", label: "Beta", tags: ["homestudio/audio", "homestudio/text-cuts"] },
      ],
      nested: ["homestudio/audio", "homestudio/text-cuts"],
    });
    expect(made).toBe(0);
    expect(await exists(indexPaths(root).dir)).toBe(false);
  });

  it("leaves the nested tags out with --exact", async () => {
    const answer = JSON.parse((await drive(["tag", "tag:homestudio", "--exact", "--vault", await fixtureVault("graph")])).stdout) as { notes: { path: string }[]; nested: string[] };
    expect(answer.notes.map((note) => note.path)).toEqual(["Home.md"]);
    expect(answer.nested).toEqual([]);
  });

  it("prints readable text on a terminal", async () => {
    const { stdout } = await drive(["tag", "homestudio", "--vault", await fixtureVault("graph")], { tty: true });
    expect(stdout).toBe(
      [
        "#homestudio: 3 notes, nested: homestudio/audio, homestudio/text-cuts",
        "  Home.md   #homestudio",
        "  Projects/Alpha.md   #homestudio/text-cuts",
        "  Projects/Beta.md   #homestudio/audio #homestudio/text-cuts",
        "",
      ].join("\n"),
    );
  });

  it("answers a tag no note carries with no notes and exit 0, and says so on stderr", async () => {
    const result = await drive(["tag", "nothing", "--vault", await fixtureVault("graph")]);
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ tag: "nothing", notes: [], nested: [] });
    expect(result.stderr).toContain("no note in this vault carries the tag nothing");
  });
});

describe("semantra related", () => {
  it("answers { note, vault, hits, pending, notes, embedded, failed } and embeds only what the index lacks", async () => {
    const root = await fixtureVault("graph");
    const first = await drive(["related", "Alpha", "--vault", root]);
    expect(first.code).toBe(0);
    const answer = JSON.parse(first.stdout) as { note: string; vault: string; hits: Record<string, unknown>[]; embedded: number };
    expect(Object.keys(answer)).toEqual(["note", "vault", "hits", "pending", "notes", "embedded", "failed"]);
    expect(answer).toMatchObject({ note: "Projects/Alpha.md", vault: root, pending: 0, notes: 7, embedded: 7, failed: 0 });
    expect(answer.hits[0]).toMatchObject({ path: "Projects/Beta.md" });
    expect(Object.keys(answer.hits[0]!)).toEqual(["path", "score", "cosine"]);
    expect(first.stderr).toContain("embedding 7 texts");

    const second = await drive(["related", "Alpha", "--vault", root, "--limit", "2"]);
    expect(JSON.parse(second.stdout).hits).toEqual(answer.hits.slice(0, 2));
    expect(second.made).toBe(0);
  });

  it("prints readable text on a terminal", async () => {
    const { stdout } = await drive(["related", "Alpha", "--vault", await fixtureVault("graph"), "--limit", "1"], { tty: true });
    expect(stdout).toMatch(/^1\. Projects\/Beta\.md {3}score \d\.\d\d, cosine \d\.\d\d\n$/);
  });

  it("exits 2 for a name that is unknown or ambiguous, before it embeds anything", async () => {
    const root = await fixtureVault("graph");
    const result = await drive(["related", "plan", "--vault", root]);
    expect(result.code).toBe(2);
    expect(JSON.parse(result.stdout).candidates).toEqual(["Dup/Plan.md", "Notes/Plan.md"]);
    expect(result.made).toBe(0);
    expect(await exists(indexPaths(root).dir)).toBe(false);
  });

  it("closes its embedder, and exits 130 with nothing on stdout when it is stopped", async () => {
    const root = await fixtureVault("graph");
    const controller = new AbortController();
    const fake = new FakeEmbedder({ delayMs: 50 });
    setTimeout(() => controller.abort(), 70);
    const result = await drive(["related", "Alpha", "--vault", root], { signal: controller.signal, fake });
    expect(result.code).toBe(130);
    expect(fake.closed).toBe(true);
    expect(await exists(indexPaths(root).marker)).toBe(false);
  });
});
