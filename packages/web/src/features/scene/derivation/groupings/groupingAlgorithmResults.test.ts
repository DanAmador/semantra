import { describe, expect, it, vi } from "vitest";

import {
  algorithmGraphOf,
  createGroupingAlgorithmResults,
  type AlgorithmRungs,
  type AlgorithmSubject,
} from "./groupingAlgorithmResults";
import { groupingAlgorithmTasks, type AlgorithmTaskInput } from "./groupingAlgorithmTasks";
import type { GroupingGraphInput } from "./groupingGraphInput";

import type { TaskRunner } from "@/shared/lib/offThread";

type Runner = TaskRunner<typeof groupingAlgorithmTasks>;

/** A runner that offloads, and answers each call only when the test says. */
const heldRunner = () => {
  const calls: Array<{ input: AlgorithmTaskInput; answer: () => void; refuse: (message: string) => void }> = [];
  const runner: Runner = {
    offloads: () => true,
    stop: () => undefined,
    run: (task, input) =>
      new Promise((resolve, reject) => {
        calls.push({
          input,
          answer: () => resolve(groupingAlgorithmTasks[task](input) as never),
          refuse: (message) => reject(new Error(message)),
        });
      }),
  };
  return { runner, calls };
};

/** Lets the landed promise's callbacks run. */
const flush = async () => {
  for (let turn = 0; turn < 3; turn += 1) await Promise.resolve();
};

/** A timer the test fires by hand. */
const handTimer = () => {
  const pending: Array<{ run: () => void; ms: number; cancelled: boolean }> = [];
  const delay = (run: () => void, ms: number) => {
    const entry = { run, ms, cancelled: false };
    pending.push(entry);
    return () => {
      entry.cancelled = true;
    };
  };
  const fire = () => {
    for (const entry of pending.splice(0)) if (!entry.cancelled) entry.run();
  };
  const armed = () => pending.filter((entry) => !entry.cancelled).length;
  return { delay, fire, armed };
};

/** A graph a test changes: its topology version bumps on every change, a property edit included. */
const scene = (input: GroupingGraphInput) => {
  const brain = { topologyVersion: 1 };
  let current = input;
  const subject = (scope: ReadonlySet<string> | null = null, scopeKey = ""): AlgorithmSubject => ({
    brain,
    scopeKey,
    graph: () => algorithmGraphOf(current, scope),
  });
  return {
    brain,
    subject,
    change: (next: GroupingGraphInput) => {
      current = next;
      brain.topologyVersion += 1;
    },
    /** A version bump that leaves the graph as it is (a label enriched on hover). */
    touch: () => {
      brain.topologyVersion += 1;
    },
  };
};

const PATH: GroupingGraphInput = {
  nodes: ["a", "b", "c", "d"].map((id) => ({ id })),
  links: [
    { source: "a", target: "b" },
    { source: "c", target: "d" },
  ],
};

const withNode = (input: GroupingGraphInput, id: string, linkedTo?: string): GroupingGraphInput => ({
  nodes: [...input.nodes, { id }],
  links: linkedTo ? [...input.links, { source: linkedTo, target: id }] : input.links,
});

describe("groupingAlgorithmResults: computed off the main thread, cached per graph version", () => {
  it("asks for the first result at once, shows none until it lands, then announces it", async () => {
    const { runner, calls } = heldRunner();
    const results = createGroupingAlgorithmResults(runner);
    const heard = vi.fn();
    results.onReady(heard);
    const { subject } = scene(PATH);

    const before = results.read(subject(), "components");
    expect(before).toMatchObject({ values: null, current: false });
    // Reading again while it runs starts nothing new.
    results.read(subject(), "components");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.input).toMatchObject({ algorithm: "components", order: 4 });
    expect(results.revision()).toBe(0);

    calls[0]!.answer();
    await flush();

    expect(heard).toHaveBeenCalledWith("components", true);
    expect(results.revision()).toBe(1);
    const after = results.read(subject(), "components");
    expect(after.current).toBe(true);
    expect(after.values?.get("a")).toBe(after.values?.get("b"));
    expect(after.values?.get("a")).not.toBe(after.values?.get("c"));
    expect(after.stamp).not.toBe(before.stamp);
  });

  it("keeps a result across a version bump that left the graph as it was, without asking again", async () => {
    const { runner, calls } = heldRunner();
    const results = createGroupingAlgorithmResults(runner);
    const { subject, touch } = scene(PATH);
    results.read(subject(), "k-core");
    calls[0]!.answer();
    await flush();
    const landed = results.read(subject(), "k-core");

    touch();
    const next = results.read(subject(), "k-core");

    expect(next.current).toBe(true);
    expect(next.values).toBe(landed.values);
    expect(next.stamp).toBe(landed.stamp);
    expect(calls).toHaveLength(1);
  });

  it("recomputes a changed graph once it has been still for the debounce, the last result standing in meanwhile", async () => {
    const { runner, calls } = heldRunner();
    const timer = handTimer();
    const results = createGroupingAlgorithmResults(runner, { debounceMs: 300, delay: timer.delay });
    const { subject, change } = scene(PATH);
    results.read(subject(), "components");
    calls[0]!.answer();
    await flush();
    const first = results.read(subject(), "components");

    // An import adds nodes one event at a time: each read waits again rather than computing.
    change(withNode(PATH, "e", "d"));
    const stale = results.read(subject(), "components");
    change(withNode(withNode(PATH, "e", "d"), "f", "e"));
    results.read(subject(), "components");
    // A read at a version that is already waiting does not wait again.
    results.read(subject(), "components");

    expect(stale).toMatchObject({ current: false });
    expect(stale.values).toBe(first.values);
    expect(calls).toHaveLength(1);
    expect(timer.armed()).toBe(1);

    timer.fire();
    expect(calls).toHaveLength(2);
    // It sends the newest graph, not the one the first change made.
    expect(calls[1]!.input.order).toBe(6);

    calls[1]!.answer();
    await flush();
    const fresh = results.read(subject(), "components");
    expect(fresh.current).toBe(true);
    expect(fresh.values?.get("f")).toBe(fresh.values?.get("c"));
  });

  it("computes a change that came in while one ran as soon as that one lands", async () => {
    const { runner, calls } = heldRunner();
    const timer = handTimer();
    const results = createGroupingAlgorithmResults(runner, { delay: timer.delay });
    const { subject, change } = scene(PATH);
    results.read(subject(), "louvain");

    change(withNode(PATH, "e", "a"));
    results.read(subject(), "louvain");
    timer.fire();
    // The first still runs: the second waits for it.
    expect(calls).toHaveLength(1);

    calls[0]!.answer();
    await flush();
    expect(calls).toHaveLength(2);
    expect(calls[1]!.input.order).toBe(5);
    // Meanwhile the first result (for the older graph) stands in.
    expect(results.read(subject(), "louvain")).toMatchObject({ current: false });

    calls[1]!.answer();
    await flush();
    expect(results.read(subject(), "louvain").current).toBe(true);
  });

  it("computes nothing for a change undone before the debounce ran out", async () => {
    const { runner, calls } = heldRunner();
    const timer = handTimer();
    const results = createGroupingAlgorithmResults(runner, { delay: timer.delay });
    const { subject, change } = scene(PATH);
    results.read(subject(), "components");
    calls[0]!.answer();
    await flush();
    // Change and undo: the graph is the landed one again, so its result answers the newest version.
    change(withNode(PATH, "e", "a"));
    results.read(subject(), "components");
    change(PATH);
    expect(results.read(subject(), "components").current).toBe(true);
    timer.fire();
    expect(calls).toHaveLength(1);
  });

  it("never lets an older answer replace a newer one", async () => {
    const { runner, calls } = heldRunner();
    const timer = handTimer();
    const results = createGroupingAlgorithmResults(runner, { delay: timer.delay });
    const heard = vi.fn();
    results.onReady(heard);
    const { subject, change } = scene(PATH);
    results.read(subject(), "components");
    calls[0]!.answer();
    await flush();
    const first = results.read(subject(), "components");
    // A change is computed; before it answers the change is undone, and the first result answers again.
    change(withNode(PATH, "e", "a"));
    results.read(subject(), "components");
    timer.fire();
    expect(calls).toHaveLength(2);
    change(PATH);
    expect(results.read(subject(), "components").current).toBe(true);

    const revision = results.revision();
    calls[1]!.answer();
    await flush();
    const after = results.read(subject(), "components");
    expect(after.current).toBe(true);
    expect(after.values).toBe(first.values);
    expect(after.values?.has("e")).toBe(false);
    // The dropped answer changed nothing, so it wakes nobody.
    expect(heard).toHaveBeenCalledTimes(1);
    expect(results.revision()).toBe(revision);
  });

  it("says why it failed on this graph, and tries again once the graph changes", async () => {
    const { runner, calls } = heldRunner();
    const timer = handTimer();
    const results = createGroupingAlgorithmResults(runner, { delay: timer.delay });
    const heard = vi.fn();
    results.onReady(heard);
    const { subject, change } = scene(PATH);
    results.read(subject(), "k-core");
    calls[0]!.refuse("The background worker stopped; try again.");
    await flush();

    // Announced as a failure, not a landing: the layout has nothing new to follow.
    expect(heard).toHaveBeenCalledWith("k-core", false);
    expect(results.read(subject(), "k-core")).toMatchObject({
      values: null,
      current: false,
      error: "The background worker stopped; try again.",
    });
    expect(calls).toHaveLength(1);

    change(withNode(PATH, "e"));
    expect(results.read(subject(), "k-core").error).toBeUndefined();
    expect(calls).toHaveLength(2);
  });

  it("tries once more in this thread when the Worker stopped, since the runner runs here from then on", async () => {
    let offloads = true;
    let refuse: (() => void) | null = null;
    const runner: Runner = {
      offloads: () => offloads,
      stop: () => undefined,
      run: () =>
        new Promise((_resolve, reject) => {
          refuse = () => reject(new Error("The background worker stopped; try again."));
        }),
    };
    const results = createGroupingAlgorithmResults(runner);
    const { subject } = scene(PATH);
    results.read(subject(), "components");
    // The Worker dies: the runner fails what it held and runs every later call here.
    offloads = false;
    refuse!();
    await flush();

    const read = results.read(subject(), "components");
    expect(read.current).toBe(true);
    expect(read.error).toBeUndefined();
    expect(read.values?.size).toBe(4);
  });

  it("only looks when asked not to start: a menu's count of a costly algorithm", () => {
    const { runner, calls } = heldRunner();
    const results = createGroupingAlgorithmResults(runner);
    const { subject } = scene(PATH);
    expect(results.read(subject(), "louvain", { start: false })).toMatchObject({ values: null, current: false });
    expect(calls).toHaveLength(0);
  });

  it("keeps each scope's result apart, the scope's part of the graph only", async () => {
    const { runner, calls } = heldRunner();
    const results = createGroupingAlgorithmResults(runner);
    const { subject } = scene(PATH);
    results.read(subject(), "components");
    results.read(subject(new Set(["a", "b"]), "ab"), "components");
    expect(calls.map((call) => call.input.order)).toEqual([4, 2]);
    calls[1]!.answer();
    await flush();
    expect(results.read(subject(new Set(["a", "b"]), "ab"), "components").current).toBe(true);
    expect(results.read(subject(), "components").current).toBe(false);
  });

  it("without a Worker, computes at once in this thread and announces nothing", () => {
    const runner: Runner = {
      offloads: () => false,
      stop: () => undefined,
      run: () => Promise.reject(new Error("never called")),
    };
    const results = createGroupingAlgorithmResults(runner);
    const heard = vi.fn();
    results.onReady(heard);
    const { subject } = scene(PATH);
    const read = results.read(subject(), "components");
    expect(read.current).toBe(true);
    expect(read.values?.size).toBe(4);
    expect(heard).not.toHaveBeenCalled();
    expect(results.revision()).toBe(0);
  });

  it("keeps the most recently read scopes and drops the rest, a dropped one computed afresh when read again", async () => {
    const { runner, calls } = heldRunner();
    const results = createGroupingAlgorithmResults(runner, { maxScopes: 2 });
    const { subject } = scene(PATH);
    const ab = () => subject(new Set(["a", "b"]), "ab");
    const cd = () => subject(new Set(["c", "d"]), "cd");
    const whole = () => subject();
    results.read(ab(), "components");
    calls[0]!.answer();
    await flush();
    const first = results.read(ab(), "components");
    expect(first.current).toBe(true);
    results.read(cd(), "components");
    calls[1]!.answer();
    await flush();

    // Read again: "ab" is now the most recent, "cd" the least, and a third scope drops "cd".
    results.read(ab(), "components");
    results.read(whole(), "components");
    calls[2]!.answer();
    await flush();
    expect(calls).toHaveLength(3);

    // "cd" was dropped: it has no result and asks again; "ab" kept its own.
    expect(results.read(ab(), "components")).toMatchObject({ current: true, stamp: first.stamp });
    expect(results.read(cd(), "components")).toMatchObject({ values: null, current: false });
    expect(calls).toHaveLength(4);
    calls[3]!.answer();
    await flush();
    // A scope dropped and read again never repeats a stamp it had.
    expect(results.stampOf(cd(), "components")).not.toBe(results.stampOf(ab(), "components"));
    expect(results.read(cd(), "components").current).toBe(true);
  });

  it("never drops a scope a Grouping line uses, nor one still computing", async () => {
    const { runner, calls } = heldRunner();
    const results = createGroupingAlgorithmResults(runner, { maxScopes: 1, liveScopes: () => new Set(["ab"]) });
    const { subject } = scene(PATH);
    const ab = () => subject(new Set(["a", "b"]), "ab");
    const cd = () => subject(new Set(["c", "d"]), "cd");
    results.read(ab(), "components");
    calls[0]!.answer();
    await flush();
    // "cd" runs, and while it runs the whole graph is read: "ab" is a line's, "cd" is computing.
    results.read(cd(), "components");
    results.read(subject(), "components");
    expect(calls).toHaveLength(3);
    calls[1]!.answer();
    await flush();

    // Both kept their result: neither is asked for again.
    expect(results.read(cd(), "components").current).toBe(true);
    expect(results.read(ab(), "components").current).toBe(true);
    expect(calls).toHaveLength(3);
  });

  it("stampOf changes exactly when a read's stamp would", async () => {
    const { runner, calls } = heldRunner();
    const results = createGroupingAlgorithmResults(runner);
    const { subject } = scene(PATH);
    const before = results.read(subject(), "louvain").stamp;
    expect(results.stampOf(subject(), "louvain")).toBe(before);
    calls[0]!.answer();
    await flush();
    expect(results.stampOf(subject(), "louvain")).not.toBe(before);
    expect(results.stampOf(subject(), "louvain")).toBe(results.read(subject(), "louvain").stamp);
  });
});

describe("groupingAlgorithmResults: Louvain's dendrogram levels (rungs) ride the landing (#044)", () => {
  /** The values a rungs' last level gives, by node id. */
  const lastLevelValues = (rungs: AlgorithmRungs) =>
    new Map(rungs.nodes.map((id, index) => [id, rungs.levels.at(-1)![index]!]));

  it("has none before the first result, then the levels of the landed result, the last one its values", async () => {
    const { runner, calls } = heldRunner();
    const results = createGroupingAlgorithmResults(runner);
    const { subject } = scene(PATH);

    expect(results.read(subject(), "louvain").rungs).toBeNull();
    calls[0]!.answer();
    await flush();

    const read = results.read(subject(), "louvain");
    expect(read.rungs).not.toBeNull();
    // The sorted ids every level is parallel to; the finest first, the last the partition of `values`.
    expect(read.rungs!.nodes).toEqual(["a", "b", "c", "d"]);
    expect(read.rungs!.levels.length).toBeGreaterThan(0);
    expect(read.rungs!.levels.every((level) => level instanceof Int32Array && level.length === 4)).toBe(true);
    expect(lastLevelValues(read.rungs!)).toEqual(read.values);
    // The same rungs on every read of the same landing.
    expect(results.read(subject(), "louvain").rungs).toBe(read.rungs);
  });

  it("has none for components and k-core, whose answer has no levels", async () => {
    const { runner, calls } = heldRunner();
    const results = createGroupingAlgorithmResults(runner);
    const { subject } = scene(PATH);
    results.read(subject(), "components");
    results.read(subject(), "k-core");
    calls[0]!.answer();
    calls[1]!.answer();
    await flush();
    expect(results.read(subject(), "components")).toMatchObject({ current: true, rungs: null });
    expect(results.read(subject(), "k-core")).toMatchObject({ current: true, rungs: null });
  });

  it("keeps them across a version bump that left the graph as it was, the same object, without asking again", async () => {
    const { runner, calls } = heldRunner();
    const results = createGroupingAlgorithmResults(runner);
    const { subject, touch } = scene(PATH);
    results.read(subject(), "louvain");
    calls[0]!.answer();
    await flush();
    const landed = results.read(subject(), "louvain");

    touch();
    const next = results.read(subject(), "louvain");

    expect(next.current).toBe(true);
    expect(next.rungs).toBe(landed.rungs);
    expect(calls).toHaveLength(1);
  });

  it("keeps the last ones standing in while a changed graph is computed, and replaces them once its result lands", async () => {
    const { runner, calls } = heldRunner();
    const timer = handTimer();
    const results = createGroupingAlgorithmResults(runner, { delay: timer.delay });
    const { subject, change } = scene(PATH);
    results.read(subject(), "louvain");
    calls[0]!.answer();
    await flush();
    const first = results.read(subject(), "louvain");

    change(withNode(PATH, "e", "a"));
    const stale = results.read(subject(), "louvain");
    expect(stale).toMatchObject({ current: false });
    expect(stale.rungs).toBe(first.rungs);
    timer.fire();
    calls[1]!.answer();
    await flush();

    const fresh = results.read(subject(), "louvain");
    expect(fresh.current).toBe(true);
    expect(fresh.rungs).not.toBe(first.rungs);
    expect(fresh.rungs!.nodes).toEqual(["a", "b", "c", "d", "e"]);
    expect(lastLevelValues(fresh.rungs!)).toEqual(fresh.values);
  });

  it("lands them without a Worker too, where the algorithm runs here at once", () => {
    const runner: Runner = {
      offloads: () => false,
      stop: () => undefined,
      run: () => Promise.reject(new Error("never called")),
    };
    const results = createGroupingAlgorithmResults(runner);
    const { subject } = scene(PATH);
    const read = results.read(subject(), "louvain");
    expect(read.current).toBe(true);
    expect(read.rungs?.nodes).toEqual(["a", "b", "c", "d"]);
    expect(lastLevelValues(read.rungs!)).toEqual(read.values);
  });
});
