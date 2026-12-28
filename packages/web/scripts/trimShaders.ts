import type { Plugin } from "vite";

/** A shader's text without its comments, indentation and blank lines: what the graphics driver compiles is the same. */
export const trimShader = (glsl: string): string =>
  glsl
    .replace(/\/\*[\s\S]*?\*\//g, "")
    // A comment with a `${}` in it stays: the code around it reads that value.
    .replace(/\/\/(?:(?!\$\{)[^\n])*$/gm, "")
    .replace(/^[ \t]+|[ \t]+$/gm, "")
    .replace(/\n{2,}/g, "\n");

const OWN = /\/\* glsl \*\/(\s*)`((?:[^`\\]|\\.)*)`/g;
/** three keeps each shader part on a line of its own, as a JSON string. */
const THREE_CHUNK = /^((?:const|var) \w+ = )("(?:[^"\\]|\\.)*\\n(?:[^"\\]|\\.)*");$/gm;

/** Shaders are text, so a minifier leaves them whole. This trims ours and three's in the plugin's one file. */
export const trimShaders = (): Plugin => ({
  name: "semantra-plugin-trim-shaders",
  enforce: "pre",
  transform(code, id) {
    if (/[\\/]three\.module\.js$/.test(id)) {
      return { code: code.replace(THREE_CHUNK, (_line, start: string, text: string) => `${start}${JSON.stringify(trimShader(JSON.parse(text) as string))};`), map: null };
    }
    if (id.includes("node_modules") || !code.includes("/* glsl */")) return null;
    return { code: code.replace(OWN, (_match, space: string, glsl: string) => `${space}\`${trimShader(glsl)}\``), map: null };
  },
});
