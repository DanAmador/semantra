import type { Vector2Like } from "three";


export type ScreenPosition = Vector2Like;

export type ScreenPoint = Vector2Like & { kind: "client" | "offset" };
