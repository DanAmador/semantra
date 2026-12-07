// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { focusOnceInReach } from "./focusInScene";

/** Lets `count` animation frames pass. */
const frames = async (count: number) => {
  for (let index = 0; index < count; index += 1) {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
};

const put = (html: string) => {
  document.body.innerHTML = html;
};

/** What has the focus, by its tag and words: "a Workspace". Never the document's own body. */
const focused = () => {
  const element = document.activeElement;
  return element && element !== document.body ? `${element.tagName.toLowerCase()} ${element.textContent}` : null;
};

afterEach(() => {
  document.body.innerHTML = "";
});

describe("focusOnceInReach (#204)", () => {
  it("focuses what the selector matches when it takes focus itself", async () => {
    put(`<a href="/workspace" data-line="">Workspace</a>`);
    focusOnceInReach("[data-line]");
    await frames(2);
    expect(focused()).toBe("a Workspace");
  });

  it("focuses the first thing that takes focus inside a panel, skipping what is disabled", async () => {
    put(`<div data-panel=""><p>Queries</p><button disabled>Off</button><button>Run</button><button>Next</button></div>`);
    focusOnceInReach("[data-panel]");
    await frames(2);
    expect(focused()).toBe("button Run");
  });

  it("focuses a panel that takes focus itself, as a dialog does, and not the first control in it", async () => {
    put(`<section id="drawer" tabindex="-1"><h2>Datasets</h2><button>Close</button></section>`);
    focusOnceInReach("#drawer");
    await frames(2);
    expect(focused()).toBe("section DatasetsClose");
  });

  it("waits for a layer that is out of reach to come back, and never focuses inside it before", async () => {
    put(`<main inert=""><a href="/workspace" data-line="">Workspace</a></main>`);
    focusOnceInReach("[data-line]");
    await frames(3);
    expect(focused()).toBeNull();
    document.querySelector("main")!.removeAttribute("inert");
    await frames(2);
    expect(focused()).toBe("a Workspace");
  });

  it("waits for a panel that is not on the page yet", async () => {
    focusOnceInReach("[data-panel]");
    await frames(2);
    put(`<div data-panel=""><button>Run</button></div>`);
    await frames(2);
    expect(focused()).toBe("button Run");
  });

  it("falls back, once the wait is over, when what it looked for never shows", async () => {
    put(`<a href="/workspace" data-line="">Workspace</a>`);
    focusOnceInReach("[data-panel]", "[data-line]");
    await frames(5);
    expect(focused()).toBeNull();
    await frames(40);
    expect(focused()).toBe("a Workspace");
  });

  it("leaves focus with a person who moved it while it was still looking", async () => {
    put(`<main inert=""><a href="/workspace" data-line="">Workspace</a></main><button>Elsewhere</button>`);
    focusOnceInReach("[data-line]");
    await frames(2);
    document.querySelector("button")!.focus();
    document.querySelector("main")!.removeAttribute("inert");
    await frames(3);
    expect(focused()).toBe("button Elsewhere");
  });

  it("takes focus over from the link that was pressed, which sits in a layer now out of reach", async () => {
    put(`<div inert=""><a href="/scene">Back</a></div><a href="/workspace" data-line="">Workspace</a>`);
    document.querySelector<HTMLElement>("[inert] a")!.focus();
    focusOnceInReach("[data-line]");
    await frames(2);
    expect(focused()).toBe("a Workspace");
  });

  it("drops the wait a newer one replaces", async () => {
    put(`<button data-first="">First</button><button data-second="">Second</button>`);
    focusOnceInReach("[data-first]");
    focusOnceInReach("[data-second]");
    await frames(3);
    expect(focused()).toBe("button Second");
  });
});
