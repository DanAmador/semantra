// Stands in for an embed worker that loads, then dies on the first passage it is given.
import process from "node:process";
import { parentPort } from "node:worker_threads";

parentPort.postMessage({ ready: true });
parentPort.on("message", () => process.exit(3));
