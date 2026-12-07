import { useLayoutEffect, useState, type RefObject } from "react";

/**
 * The height that takes a box from where it starts on the page to the bottom of the window (#205),
 * with the page scrolled to its top, and never under `min`: a Dataset's Records fill the height
 * the page leaves them, as #203's variant A has it. Measured, not written as a sum of the page's
 * parts, since the title and its facts wrap differently at every width. Kept up as the window,
 * or anything above the box, changes size. `null` before the first measure.
 */
export const useFillToBottom = (ref: RefObject<HTMLElement | null>, { min, gap }: { min: number; gap: number }): number | null => {
  const [height, setHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    // Every page scrolls in the app's page layer (`AppShell`); on its own, in the window.
    const scroller = box.closest<HTMLElement>("[data-page-layer]");
    const measure = () => {
      const top = scroller
        ? box.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
        : box.getBoundingClientRect().top + window.scrollY;
      const room = (scroller?.clientHeight ?? window.innerHeight) - top - gap;
      setHeight((current) => {
        const next = Math.max(min, Math.round(room));
        return current === next ? current : next;
      });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    if (scroller) observer.observe(scroller);
    // What sits above the box: the page's title and its facts, which wrap as the width changes.
    const main = box.closest("main");
    for (const above of main?.children ?? []) if (!above.contains(box)) observer.observe(above);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [ref, min, gap]);
  return height;
};
