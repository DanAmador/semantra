/**
 * Pure work off the main thread: a table of tasks (plain data in, plain data out, or a promise of
 * it) served by a Worker, and a runner that sends each call there and resolves with its answer. Where there is
 * no Worker (vitest, an old browser) the runner calls the same task in this thread, so every
 * caller has one path. Errors come back as the same kind of error (`revive`), their message
 * already written for people.
 */

/** Tasks by name. Inputs and outputs are plain data, one kind per task: `never` lets each task name its own. */
export type TaskTable = Record<string, (input: never) => unknown>;

interface TaskRequest {
  id: number;
  task: string;
  input: unknown;
}

export interface TaskError {
  name: string;
  message: string;
}

/**
 * Said by a task while it runs, not as its answer: a message with no `id`, so a runner never takes
 * it for a reply. Progress is plain data and optional: a runner with no listener drops it.
 */
interface ProgressMessage {
  progress: unknown;
}

type TaskResponse = { id: number; ok: true; value: unknown } | { id: number; ok: false; error: TaskError };

interface Port {
  onmessage: ((event: MessageEvent) => void) | null;
  postMessage: (data: unknown, transfer?: Transferable[]) => void;
}

/**
 * A task's answer whose buffers move to the runner instead of being copied (#264: a compact graph
 * of 150 MB). A task returns `transferring(value, buffers)`; the runner answers with `value`. The
 * buffers are emptied on the worker side, so the task keeps no use of them.
 */
export class Transferring<T> {
  constructor(
    readonly value: T,
    readonly transfer: Transferable[],
  ) {}
}

export const transferring = <T>(value: T, transfer: Transferable[]): Transferring<T> => new Transferring(value, transfer);

/** What a task answers, its buffers handed over: the value inside a {@link Transferring}. */
export type TaskAnswer<R> = Awaited<R> extends Transferring<infer V> ? V : Awaited<R>;

const unwrap = (answer: unknown): unknown => (answer instanceof Transferring ? answer.value : answer);

const toTaskError = (error: unknown): TaskError => ({
  name: error instanceof Error ? error.name : "Error",
  message: error instanceof Error ? error.message : String(error),
});

/** The worker side: answer each request by running its task, once a task that promises has settled. */
export const serveTasks = (tasks: TaskTable, port: Port = self as unknown as Port): void => {
  const answerTo = async (event: MessageEvent): Promise<void> => {
    const { id, task, input } = event.data as TaskRequest;
    let response: TaskResponse;
    let transfer: Transferable[] = [];
    try {
      const run = tasks[task];
      if (!run) throw new Error(`No task named "${task}".`);
      const answer = await run(input as never);
      if (answer instanceof Transferring) transfer = answer.transfer;
      response = { id, ok: true, value: unwrap(answer) };
    } catch (error) {
      response = { id, ok: false, error: toTaskError(error) };
    }
    if (transfer.length > 0) port.postMessage(response, transfer);
    else port.postMessage(response);
  };
  port.onmessage = (event) => void answerTo(event);
};

/** The worker side: say how a task is getting on, to the runner's `onProgress`. */
export const postProgress = (progress: unknown, port: Port = self as unknown as Port): void => {
  port.postMessage({ progress } satisfies ProgressMessage);
};

export interface TaskRunner<T extends TaskTable> {
  /** Runs one task; on the worker when there is one. */
  run<K extends keyof T & string>(task: K, input: Parameters<T[K]>[0]): Promise<TaskAnswer<ReturnType<T[K]>>>;
  /** Whether calls leave this thread (false: they run here, still answered as a promise). */
  offloads(): boolean;
  /**
   * Ends the Worker, if one runs, and fails what waited on it; the next task starts a new one (F23:
   * a closed Obsidian view, or a disabled plugin, keeps no Worker alive).
   */
  stop(): void;
}

/** For a runner's factory: builds the Worker only where the browser has one. */
export const whereWorkersRun = (build: () => Worker): (() => Worker | null) => () =>
  typeof Worker === "undefined" ? null : build();

/**
 * The background Worker stopped (it crashed, or there is none to run on): what waited on it fails
 * with this. No fault of the task's input, so a caller does not blame it (F11).
 */
export class WorkerStoppedError extends Error {
  constructor(message = "The background worker stopped; try again.") {
    super(message);
    this.name = "WorkerStoppedError";
  }
}

export const isWorkerStopped = (error: unknown): boolean => error instanceof Error && error.name === "WorkerStoppedError";

export const createTaskRunner = <T extends TaskTable>(
  tasks: T,
  createWorker: () => Worker | null,
  revive: (error: TaskError) => Error,
  /** Hears what the worker's tasks say while they run (`postProgress`); it never changes an answer. */
  onProgress?: (progress: unknown) => void,
): TaskRunner<T> => {
  let worker: Worker | null | undefined;
  let nextId = 0;
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();

  const failAll = (error: Error) => {
    for (const { reject } of pending.values()) reject(error);
    pending.clear();
  };

  const ensure = (): Worker | null => {
    if (worker !== undefined) return worker;
    try {
      worker = createWorker();
    } catch {
      worker = null;
    }
    if (worker) {
      worker.onmessage = (event: MessageEvent<TaskResponse | ProgressMessage>) => {
        const data = event.data;
        if (typeof data === "object" && data !== null && "progress" in data) {
          onProgress?.(data.progress);
          return;
        }
        const response = data;
        const waiting = pending.get(response.id);
        if (!waiting) return;
        pending.delete(response.id);
        if (response.ok) waiting.resolve(response.value);
        else waiting.reject(revive(response.error));
      };
      worker.onerror = () => {
        // A worker that cannot start (or crashed) answers nothing: run the rest here.
        worker?.terminate();
        worker = null;
        failAll(new WorkerStoppedError());
      };
    }
    return worker;
  };

  const runHere = <K extends keyof T & string>(task: K, input: Parameters<T[K]>[0]) => {
    try {
      return Promise.resolve(tasks[task](input)).then((answer) => unwrap(answer) as TaskAnswer<ReturnType<T[K]>>);
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : revive(toTaskError(error)));
    }
  };

  return {
    run: (task, input) => {
      const target = ensure();
      if (!target) return runHere(task, input);
      const id = (nextId += 1);
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
        target.postMessage({ id, task, input } satisfies TaskRequest);
      });
    },
    offloads: () => ensure() !== null,
    stop: () => {
      if (worker) {
        // Detach first: a terminated Worker says nothing more, and nothing it says is wanted.
        worker.onmessage = null;
        worker.onerror = null;
        worker.terminate();
      }
      worker = undefined;
      failAll(new WorkerStoppedError("The background worker was stopped."));
    },
  };
};
