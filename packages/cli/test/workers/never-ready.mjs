// Stands in for an embed worker whose model is still loading: it never says ready.
// It writes a file named for its thread every 20 ms, so a test can see whether it still runs.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { setInterval } from "node:timers";
import { parentPort, threadId, workerData } from "node:worker_threads";

parentPort.on("message", () => {});
setInterval(() => writeFileSync(join(workerData.cacheRoot, `beat-${threadId}`), String(Date.now())), 20);
