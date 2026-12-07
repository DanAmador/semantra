import { describe, expect, it } from "vitest";

import { createTaskRunner, postProgress, serveTasks, transferring } from "./offThread";

class NamedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NamedError";
  }
}

const tasks = {
  double: (input: { value: number }) => input.value * 2,
  fail: (_input: Record<string, never>) => {
    throw new NamedError("written for people");
  },
  later: async (input: { value: number }) => input.value + 1,
  failLater: async (_input: Record<string, never>) => {
    throw new NamedError("written later");
  },
};

const revive = (error: { name: string; message: string }) =>
  error.name === "NamedError" ? new NamedError(error.message) : new Error(error.message);

/** A worker in this thread: the served side and the runner talk through a pair of fake ports. */
const fakeWorker = () => {
  const served: { onmessage: ((event: MessageEvent) => void) | null; postMessage: (data: unknown) => void } = {
    onmessage: null,
    postMessage: () => {},
  };
  const worker = {
    onmessage: null as ((event: MessageEvent) => void) | null,
    onerror: null,
    postMessage: (data: unknown) => queueMicrotask(() => served.onmessage?.({ data } as MessageEvent)),
    terminate: () => {},
  };
  served.postMessage = (data) => queueMicrotask(() => worker.onmessage?.({ data } as MessageEvent));
  serveTasks(tasks, served);
  return worker as unknown as Worker;
};

/** As `fakeWorker`, with the served side's port handed back, so a test can post progress through it. */
const fakeWorkerWithPort = () => {
  const served: { onmessage: ((event: MessageEvent) => void) | null; postMessage: (data: unknown) => void } = {
    onmessage: null,
    postMessage: () => {},
  };
  const worker = {
    onmessage: null as ((event: MessageEvent) => void) | null,
    onerror: null,
    postMessage: (data: unknown) => queueMicrotask(() => served.onmessage?.({ data } as MessageEvent)),
    terminate: () => {},
  };
  served.postMessage = (data) => queueMicrotask(() => worker.onmessage?.({ data } as MessageEvent));
  return { worker: worker as unknown as Worker, served };
};

describe("offThread", () => {
  it("runs a task on the worker and answers with its value", async () => {
    const runner = createTaskRunner(tasks, fakeWorker, revive);
    expect(runner.offloads()).toBe(true);
    await expect(runner.run("double", { value: 21 })).resolves.toBe(42);
  });

  it("brings a task's error back as the same kind of error, with its message", async () => {
    const runner = createTaskRunner(tasks, fakeWorker, revive);
    const failure = await runner.run("fail", {}).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(NamedError);
    expect((failure as Error).message).toBe("written for people");
  });

  it("answers a task that promises once it settles, value or error", async () => {
    const runner = createTaskRunner(tasks, fakeWorker, revive);
    await expect(runner.run("later", { value: 1 })).resolves.toBe(2);
    const failure = await runner.run("failLater", {}).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(NamedError);
    expect((failure as Error).message).toBe("written later");
  });

  it("runs in this thread where there is no worker (tests, old browsers)", async () => {
    const runner = createTaskRunner(tasks, () => null, revive);
    expect(runner.offloads()).toBe(false);
    await expect(runner.run("double", { value: 4 })).resolves.toBe(8);
    await expect(runner.run("fail", {})).rejects.toBeInstanceOf(NamedError);
  });

  // F23: a view that closes, or a plugin that unloads, ends its Workers; the next task starts one.
  it("stop ends the Worker, fails what waited on it, and the next task starts a new Worker", async () => {
    const made: { terminated: boolean }[] = [];
    const runner = createTaskRunner(
      tasks,
      () => {
        const worker = fakeWorker() as unknown as { terminate: () => void; terminated: boolean };
        worker.terminated = false;
        worker.terminate = () => {
          worker.terminated = true;
        };
        made.push(worker);
        return worker as unknown as Worker;
      },
      revive,
    );
    const waiting = runner.run("later", { value: 1 });
    runner.stop();
    await expect(waiting).rejects.toMatchObject({ name: "WorkerStoppedError" });
    expect(made).toHaveLength(1);
    expect(made[0]!.terminated).toBe(true);
    await expect(runner.run("double", { value: 2 })).resolves.toBe(4);
    expect(made).toHaveLength(2);
    runner.stop();
    runner.stop();
  });

  it("hands progress messages to a listener and leaves task replies alone", async () => {
    const { worker, served } = fakeWorkerWithPort();
    serveTasks(
      {
        slow: async (input: { value: number }) => {
          postProgress({ step: 1 }, served);
          postProgress({ step: 2 }, served);
          return input.value + 1;
        },
      },
      served,
    );
    const seen: unknown[] = [];
    const runner = createTaskRunner({ slow: (input: { value: number }) => input.value + 1 }, () => worker, revive, (progress) => seen.push(progress));
    await expect(runner.run("slow", { value: 1 })).resolves.toBe(2);
    expect(seen).toEqual([{ step: 1 }, { step: 2 }]);
  });

  it("drops progress when no one listens, and a progress message is never taken for a reply", async () => {
    const { worker, served } = fakeWorkerWithPort();
    serveTasks({ later: async (input: { value: number }) => input.value }, served);
    const runner = createTaskRunner({ later: (input: { value: number }) => input.value }, () => worker, revive);
    const waiting = runner.run("later", { value: 7 });
    worker.onmessage?.({ data: { progress: { id: 1, ok: true, value: "wrong" } } } as MessageEvent);
    await expect(waiting).resolves.toBe(7);
  });
});

describe("offThread transfer lists (#264)", () => {
  const moving = {
    bytes: (input: { size: number }) => {
      const array = new Uint32Array(input.size).fill(7);
      return transferring({ array, size: input.size }, [array.buffer]);
    },
  };

  it("posts a transferring answer with its buffers moved, and the runner gets the value", async () => {
    const sent: { buffers: ArrayBuffer[]; kept: Uint32Array | null } = { buffers: [], kept: null };
    const served: {
      onmessage: ((event: MessageEvent) => void) | null;
      postMessage: (data: unknown, transfer?: Transferable[]) => void;
    } = { onmessage: null, postMessage: () => {} };
    const worker = {
      onmessage: null as ((event: MessageEvent) => void) | null,
      onerror: null,
      postMessage: (data: unknown) => queueMicrotask(() => served.onmessage?.({ data } as MessageEvent)),
      terminate: () => {},
    };
    served.postMessage = (data, transfer = []) => {
      sent.buffers = transfer as ArrayBuffer[];
      sent.kept = (data as { value: { array: Uint32Array } }).value.array;
      // As a real Worker does: the posted copy owns the buffers, the sender's arrays are emptied.
      const moved = structuredClone(data, { transfer });
      queueMicrotask(() => worker.onmessage?.({ data: moved } as MessageEvent));
    };
    serveTasks(moving, served);
    const runner = createTaskRunner(moving, () => worker as unknown as Worker, revive);

    const answer = await runner.run("bytes", { size: 4 });
    expect(answer.size).toBe(4);
    expect([...answer.array]).toEqual([7, 7, 7, 7]);
    expect(sent.buffers).toHaveLength(1);
    expect(sent.kept!.byteLength).toBe(0);
  });

  it("answers with the value in this thread where there is no worker", async () => {
    const runner = createTaskRunner(moving, () => null, revive);
    const answer = await runner.run("bytes", { size: 2 });
    expect([...answer.array]).toEqual([7, 7]);
  });
});
