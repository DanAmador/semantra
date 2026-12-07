import type { ReactThreeFiber } from "@react-three/fiber";

declare module "react" {
  namespace JSX {
    type IntrinsicElements = ReactThreeFiber.ThreeElements;
  }
}

