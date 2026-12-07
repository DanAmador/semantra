// Pure re-export: the canonical implementation lives in packages/core so core and web
// share one typed-boolean-attribute-reader definition.
export {
  isEntityActive,
  readBooleanAttr,
} from "@semantra/core";
