/**
 * Escapes RegExp metacharacters so an arbitrary string can be embedded inside a
 * `RegExp` pattern and matched literally.
 */
export const escapeRegExp = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
