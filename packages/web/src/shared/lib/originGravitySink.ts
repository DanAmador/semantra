import type { GravitySinkDescriptor } from "@/shared/types/forces";

/** Apart from `sinks.ts`, which reads the host and picks colours: the simulation Worker imports this. */
export const createOriginGravitySink = <Node,>(
  strength01 = 1
): GravitySinkDescriptor<Node> => ({
  id: "origin",
  position: { x: 0, y: 0, z: 0 },
  strength01,
  shell: { innerRadius01: 0.2, outerRadius01: 0.9, kp01: 0.72, kd01: 0.58 },
});
