import postcss from "postcss";
import { describe, expect, it } from "vitest";

import { SCOPE_PREFIX, scopeSelector, scopeToRoot } from "../../scripts/scopeToRoot";

const run = (css: string): string => postcss([scopeToRoot()]).process(css, { from: undefined }).css;

describe("scopeToRoot (plugin spec §4)", () => {
  it("puts every rule under the root, with an id's weight and no id", () => {
    expect(SCOPE_PREFIX).toBe(".semantra-root:not(#\\#)");
    expect(run(".flex{display:flex}")).toBe(".semantra-root:not(#\\#) .flex{display:flex}");
  });

  it("turns :root into the root itself, the dark theme included", () => {
    expect(run(":root{--a:1}")).toBe(".semantra-root:not(#\\#){--a:1}");
    expect(run(':root[data-theme="dark"]{--a:2}')).toBe('.semantra-root:not(#\\#)[data-theme="dark"]{--a:2}');
  });

  it("drops the page's own rules: html, body and :host", () => {
    expect(run("html,body{margin:0}").trim()).toBe("");
    expect(run("html, :host{line-height:1.5}").trim()).toBe("");
    expect(run("html, .x{color:red}")).toBe(".semantra-root:not(#\\#) .x{color:red}");
    expect(run("body *{margin:0}").trim()).toBe("");
  });

  it("does not prefix the root twice", () => {
    expect(run(".semantra-root{padding:0}")).toBe(".semantra-root:not(#\\#){padding:0}");
    expect(run(".semantra-root .a{b:c}")).toBe(".semantra-root:not(#\\#) .a{b:c}");
    expect(scopeSelector(".semantra-rooty")).toBe(".semantra-root:not(#\\#) .semantra-rooty");
  });

  it("prefixes every selector of a list, inside media and container queries too", () => {
    expect(run("*, ::before{border:0}")).toBe(".semantra-root:not(#\\#) *, .semantra-root:not(#\\#) ::before{border:0}");
    expect(run("@media (max-width:10px){.a{b:c}}")).toBe("@media (max-width:10px){.semantra-root:not(#\\#) .a{b:c}}");
    expect(run("@container (max-width:300px){.a{b:c}}")).toBe("@container (max-width:300px){.semantra-root:not(#\\#) .a{b:c}}");
  });

  it("renames keyframes and every animation that names them, and leaves keyframe steps alone", () => {
    const out = run("@keyframes spin{to{transform:rotate(1turn)}}.animate-spin{animation:spin 1s linear infinite}");
    expect(out).toContain("@keyframes semantra-spin{to{transform:rotate(1turn)}}");
    expect(out).toContain(".semantra-root:not(#\\#) .animate-spin{animation:semantra-spin 1s linear infinite}");
    expect(run("@keyframes enter{from{opacity:0}}.a{animation-name:enter, other}")).toContain("animation-name:semantra-enter, other");
  });

  it("keeps Tailwind's dark variant working: the root carries data-theme", () => {
    expect(run(':is([data-theme="dark"] .dark\\:x){color:red}')).toBe(
      '.semantra-root:not(#\\#) :is([data-theme="dark"] .dark\\:x){color:red}',
    );
  });
});
