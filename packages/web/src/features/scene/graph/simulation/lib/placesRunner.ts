import ModulePlacesWorker from "./places.worker.ts?worker";
import InlinePlacesWorker from "./places.worker.ts?worker&inline";
import { placesTasks } from "./placesTasks";

import { createTaskRunner, whereWorkersRun, type TaskError } from "@/shared/lib/offThread";

const revive = (error: TaskError): Error => {
  const revived = new Error(error.message);
  revived.name = error.name;
  return revived;
};

/** `placesTasks` on the places Worker (in this thread where there is none). */
export const placesRunner = createTaskRunner(
  placesTasks,
  // Inline (a blob) in the production build, like the simulation's worker; a module in dev.
  whereWorkersRun(() => (import.meta.env.PROD ? new InlinePlacesWorker() : new ModulePlacesWorker())),
  revive
);
