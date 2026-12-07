import { realEnv } from "./indexFile";
import { run, realEmbedder } from "./main";

// The command line entry. The worker threads sit beside this file in the bundle (`esbuild.config.mjs`).
const controller = new AbortController();
let received: "SIGINT" | "SIGTERM" | null = null;
for (const name of ["SIGINT", "SIGTERM"] as const) {
  process.on(name, () => {
    // A second signal means now: the pass has already been asked to save and stop.
    if (received) process.exit(name === "SIGINT" ? 130 : 143);
    received = name;
    controller.abort();
  });
}

const code = await run(process.argv.slice(2), {
  stdout: process.stdout,
  stderr: process.stderr,
  stdoutIsTTY: process.stdout.isTTY === true,
  cwd: process.cwd(),
  env: process.env,
  index: realEnv(),
  makeEmbedder: realEmbedder(process.env, new URL("./embed.worker.mjs", import.meta.url)),
  signal: controller.signal,
});
process.exitCode = received === "SIGTERM" ? 143 : received === "SIGINT" ? 130 : code;
