import type { AtRule, PluginCreator, Rule } from "postcss";

/**
 * Scopes a stylesheet to `.semantra-root` for a build mounted inside another app (Obsidian), so
 * Tailwind and the host's CSS never meet (plugin spec §4, R4). Every selector goes under
 * `.semantra-root:not(#\#)`: the `:not(#\#)` adds an id's weight without needing an id, so the app's
 * rules outrank the host's element and class rules inside the root, keep their own order among
 * themselves, and nothing of the app's reaches outside it. The page's own rules (html, body,
 * :host) are dropped: the embed's `embed.css` gives the root what they gave the page. Keyframes are
 * renamed so they never replace the host's.
 */

export const SCOPE_ROOT_CLASS = "semantra-root";
export const SCOPE_PREFIX = `.${SCOPE_ROOT_CLASS}:not(#\\#)`;
export const KEYFRAME_PREFIX = "semantra-";

const ROOT_CLASS = new RegExp(`^\\.${SCOPE_ROOT_CLASS}(?![\\w-])`);
const PAGE = /^(?:html|body|:host)(?![\w-])/;

const inKeyframes = (rule: Rule): boolean => {
  const parent = rule.parent;
  return parent?.type === "atrule" && /keyframes$/i.test((parent as AtRule).name);
};

/** One selector, scoped; null when it is the page's own and is dropped. */
export const scopeSelector = (selector: string): string | null => {
  const trimmed = selector.trim();
  if (PAGE.test(trimmed)) return null;
  if (trimmed.startsWith(":root")) return `${SCOPE_PREFIX}${trimmed.slice(":root".length)}`;
  if (ROOT_CLASS.test(trimmed)) return trimmed.replace(ROOT_CLASS, SCOPE_PREFIX);
  return `${SCOPE_PREFIX} ${trimmed}`;
};

const renameAnimations = (value: string, names: ReadonlySet<string>): string =>
  value
    .split(",")
    .map((part) => part.replace(/[^\s,]+/g, (token) => (names.has(token) ? `${KEYFRAME_PREFIX}${token}` : token)))
    .join(",");

export const scopeToRoot: PluginCreator<void> = () => ({
  postcssPlugin: "semantra-scope-to-root",
  Once(root) {
    const names = new Set<string>();
    root.walkAtRules(/keyframes$/i, (rule) => {
      const name = rule.params.trim();
      if (name.startsWith(KEYFRAME_PREFIX)) return;
      names.add(name);
      rule.params = `${KEYFRAME_PREFIX}${name}`;
    });
    root.walkDecls(/^(?:-webkit-)?animation(?:-name)?$/i, (decl) => {
      decl.value = renameAnimations(decl.value, names);
    });
    root.walkRules((rule) => {
      if (inKeyframes(rule)) return;
      const kept = rule.selectors.map(scopeSelector).filter((selector): selector is string => selector !== null);
      if (kept.length === 0) rule.remove();
      else rule.selectors = kept;
    });
  },
});
scopeToRoot.postcss = true;
