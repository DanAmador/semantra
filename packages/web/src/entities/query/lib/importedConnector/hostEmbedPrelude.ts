import { hideNodeProcess } from "./browserPath";

// Imported first by the embed Worker, before the library (ES modules evaluate in import order).
hideNodeProcess(globalThis);
