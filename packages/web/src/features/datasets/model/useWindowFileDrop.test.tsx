// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { claimFileDrop } from "../drawer/fileDrag";

import type { Dropped } from "./droppedItems";
import { useStrayFileDropGuard, useWindowFileDrop } from "./useWindowFileDrop";

/** A drag as the browser delivers it: a file drag's `types` includes "Files". */
const dragEvent = (type: string, { files = [] as File[], types = ["Files"], items = undefined as unknown } = {}) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: { types, files, items, dropEffect: "copy" } });
  return event as Event & { dataTransfer: { dropEffect: string } };
};

const Guard = ({ on }: { on: boolean }) => {
  useStrayFileDropGuard(on);
  return null;
};

/** A window drop zone that hands on the files of each drop, as the tests below ask for them. */
const Zone = ({ onFiles }: { onFiles: (files: File[]) => void }) => {
  useWindowFileDrop({ enabled: true, onDragChange: () => {}, onDropped: ({ files }) => onFiles(files) });
  return null;
};

const FILE = new File(["{}"], "graph.json");

describe("useWindowFileDrop with a folder", () => {
  const Drops = ({ onDropped }: { onDropped: (dropped: Dropped) => void }) => {
    useWindowFileDrop({ enabled: true, onDragChange: () => {}, onDropped });
    return null;
  };

  /** What `dataTransfer.items` holds when a folder and two files are let go together. */
  const itemsOf = (handle: unknown, files: File[]) => [
    { kind: "file", getAsFile: () => null, getAsFileSystemHandle: () => Promise.resolve(handle) },
    ...files.map((file) => ({ kind: "file", getAsFile: () => file, getAsFileSystemHandle: () => Promise.resolve({ kind: "file" }) })),
  ];

  it("hands a drop of a folder and files to onDropped in one call, and keeps the drop out of the browser", async () => {
    const onDropped = vi.fn();
    render(<Drops onDropped={onDropped} />);
    const handle = { kind: "directory", name: "wiki" };
    const two = [new File(["{}"], "a.json"), new File(["{}"], "b.json")];
    const drop = dragEvent("drop", { files: two, items: itemsOf(handle, two) });
    window.dispatchEvent(drop);
    expect(drop.defaultPrevented).toBe(true);
    await waitFor(() => expect(onDropped).toHaveBeenCalledTimes(1));
    const [dropped] = onDropped.mock.calls[0]! as [Dropped];
    expect(dropped.files).toEqual(two);
    expect(dropped.folders.map((folder) => folder.name)).toEqual(["wiki"]);
    await expect(dropped.folders[0]!.read()).resolves.toEqual({ handle });
  });

  it("takes a drop's files and folders only together: there is no callback for one without the other", () => {
    const OnlyFiles = () => {
      // Two callbacks started in one tick would skip the second import (`useGraphImport.importDropped`).
      // @ts-expect-error onFiles is not a callback of the window drop
      useWindowFileDrop({ enabled: true, onDragChange: () => {}, onDropped: () => {}, onFiles: () => {} });
      return null;
    };
    expect(OnlyFiles).toBeTypeOf("function");
  });

  it("hands a drop of only a folder, and one of only files, to onDropped each", async () => {
    const onDropped = vi.fn();
    render(<Drops onDropped={onDropped} />);
    window.dispatchEvent(dragEvent("drop", { items: itemsOf({ kind: "directory", name: "wiki" }, []) }));
    await waitFor(() => expect(onDropped).toHaveBeenCalledTimes(1));
    expect((onDropped.mock.calls[0]![0] as Dropped).files).toEqual([]);
    const one = [new File(["{}"], "a.json")];
    window.dispatchEvent(dragEvent("drop", { files: one, items: [{ kind: "file", getAsFile: () => one[0] }] }));
    await waitFor(() => expect(onDropped).toHaveBeenCalledTimes(2));
    expect(onDropped.mock.calls[1]![0]).toEqual({ files: one, folders: [] });
  });
});

afterEach(cleanup);

describe("useStrayFileDropGuard (#204)", () => {
  it("keeps a file let go outside every drop zone out of the browser, and shows the drag it cannot land", () => {
    render(<Guard on />);
    const over = dragEvent("dragover");
    document.body.dispatchEvent(over);
    expect(over.defaultPrevented).toBe(true);
    expect(over.dataTransfer.dropEffect).toBe("none");

    const drop = dragEvent("drop", { files: [FILE] });
    document.body.dispatchEvent(drop);
    expect(drop.defaultPrevented).toBe(true);
  });

  it("does nothing while it is off, and nothing to a drag that carries no file", () => {
    const { rerender } = render(<Guard on={false} />);
    const drop = dragEvent("drop", { files: [FILE] });
    document.body.dispatchEvent(drop);
    expect(drop.defaultPrevented).toBe(false);

    rerender(<Guard on />);
    const text = dragEvent("drop", { types: ["text/plain"] });
    document.body.dispatchEvent(text);
    expect(text.defaultPrevented).toBe(false);

    // Off again: its listeners are gone.
    rerender(<Guard on={false} />);
    const later = dragEvent("drop", { files: [FILE] });
    document.body.dispatchEvent(later);
    expect(later.defaultPrevented).toBe(false);
  });

  it("leaves a drag a nested drop zone answered as the zone set it", () => {
    render(<Guard on />);
    const zone = document.body.appendChild(document.createElement("div"));
    zone.addEventListener("dragover", (event) => event.preventDefault());
    const over = dragEvent("dragover");
    zone.dispatchEvent(over);
    expect(over.defaultPrevented).toBe(true);
    expect(over.dataTransfer.dropEffect).toBe("copy");
    zone.remove();
  });

  // Both listen on the window, in whichever order they were bound. A drop the guard stopped first
  // is still the zone's to take; one a nested zone took is not.
  it.each(["guard bound first", "zone bound first"])("lets a window drop zone take the drop all the same (%s)", (order) => {
    const onFiles = vi.fn();
    render(
      order === "guard bound first" ? (
        <>
          <Guard on />
          <Zone onFiles={onFiles} />
        </>
      ) : (
        <>
          <Zone onFiles={onFiles} />
          <Guard on />
        </>
      ),
    );
    const over = dragEvent("dragover");
    document.body.dispatchEvent(over);
    expect(over.dataTransfer.dropEffect).toBe("copy");

    const drop = dragEvent("drop", { files: [FILE] });
    document.body.dispatchEvent(drop);
    expect(drop.defaultPrevented).toBe(true);
    expect(onFiles).toHaveBeenCalledTimes(1);
    expect(onFiles.mock.calls[0]![0]).toEqual([FILE]);
  });

  it("still leaves a drop a nested zone claimed to that zone, with the guard on", () => {
    const onFiles = vi.fn();
    render(
      <>
        <Guard on />
        <Zone onFiles={onFiles} />
      </>,
    );
    const zone = document.body.appendChild(document.createElement("div"));
    zone.addEventListener("drop", (event) => claimFileDrop({ nativeEvent: event, preventDefault: () => event.preventDefault() }));
    zone.dispatchEvent(dragEvent("drop", { files: [FILE] }));
    expect(onFiles).not.toHaveBeenCalled();
    zone.remove();
  });

  // The docked layout's panels (dockview) prevent every drop let go over them, the Scene's panel
  // included: that is not a zone taking the files.
  it("takes a drop something below only prevented, as the Scene's dock panel does", () => {
    const onFiles = vi.fn();
    render(<Zone onFiles={onFiles} />);
    const panel = document.body.appendChild(document.createElement("div"));
    panel.addEventListener("drop", (event) => event.preventDefault());
    panel.dispatchEvent(dragEvent("drop", { files: [FILE] }));
    expect(onFiles).toHaveBeenCalledTimes(1);
    expect(onFiles.mock.calls[0]![0]).toEqual([FILE]);
    panel.remove();
  });
});

describe("useWindowFileDrop with a host's drag (plugin spec §10)", () => {
  /** A host's drop handlers that claim every drag whose `types` carry an `obsidian` marker. */
  const hostHandlers = () => {
    const isHost = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes("obsidian");
    return {
      onDragOver: vi.fn((event: DragEvent) => {
        if (!isHost(event)) return false;
        event.preventDefault();
        return true;
      }),
      onDragLeave: vi.fn(),
      onDrop: vi.fn((event: DragEvent) => isHost(event)),
    };
  };

  const HostZone = ({ host, onFiles, onDragChange }: { host: ReturnType<typeof hostHandlers>; onFiles: (files: File[]) => void; onDragChange: (dragging: boolean) => void }) => {
    useWindowFileDrop({ enabled: true, onDragChange, onDropped: ({ files }) => onFiles(files), host });
    return null;
  };

  it("hands a host's drag to the host first: no file import, no overlay for files, and nothing below hears it", () => {
    const host = hostHandlers();
    const onFiles = vi.fn();
    const onDragChange = vi.fn();
    render(<HostZone host={host} onFiles={onFiles} onDragChange={onDragChange} />);
    const below = vi.fn();
    const zone = document.body.appendChild(document.createElement("div"));
    for (const type of ["dragenter", "dragover", "drop"]) zone.addEventListener(type, below);

    const types = ["obsidian", "Files"];
    zone.dispatchEvent(dragEvent("dragenter", { types }));
    const over = dragEvent("dragover", { types });
    zone.dispatchEvent(over);
    expect(over.defaultPrevented).toBe(true);
    zone.dispatchEvent(dragEvent("drop", { files: [FILE], types }));
    expect(host.onDrop).toHaveBeenCalledTimes(1);
    expect(onFiles).not.toHaveBeenCalled();
    expect(onDragChange).not.toHaveBeenCalledWith(true);
    // Claimed on the way down: Obsidian's own pane handlers (and the app's) never see it.
    expect(below).not.toHaveBeenCalled();
    zone.remove();
  });

  it("says the host's drag left once it left the last element it entered", () => {
    const host = hostHandlers();
    render(<HostZone host={host} onFiles={vi.fn()} onDragChange={vi.fn()} />);
    const types = ["obsidian"];
    window.dispatchEvent(dragEvent("dragenter", { types }));
    window.dispatchEvent(dragEvent("dragenter", { types }));
    window.dispatchEvent(dragEvent("dragleave", { types }));
    expect(host.onDragLeave).not.toHaveBeenCalled();
    window.dispatchEvent(dragEvent("dragleave", { types }));
    expect(host.onDragLeave).toHaveBeenCalledTimes(1);
  });

  it("leaves an OS file drag to the file drop exactly as before", () => {
    const host = hostHandlers();
    const onFiles = vi.fn();
    const onDragChange = vi.fn();
    render(<HostZone host={host} onFiles={onFiles} onDragChange={onDragChange} />);
    window.dispatchEvent(dragEvent("dragenter"));
    expect(onDragChange).toHaveBeenLastCalledWith(true);
    const over = dragEvent("dragover");
    window.dispatchEvent(over);
    expect(over.defaultPrevented).toBe(true);
    expect(over.dataTransfer.dropEffect).toBe("copy");
    window.dispatchEvent(dragEvent("drop", { files: [FILE] }));
    expect(onFiles).toHaveBeenCalledWith([FILE]);
    expect(onDragChange).toHaveBeenLastCalledWith(false);
    expect(host.onDragLeave).not.toHaveBeenCalled();
  });
});
