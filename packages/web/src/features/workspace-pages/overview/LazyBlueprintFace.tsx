import { useEffect, useRef, useState } from "react";

import { BlueprintFace, type BlueprintFaceProps } from "./BlueprintFace";

import { cn } from "@/shared/lib/utils";

/** The height a face holds before it is drawn, so the card does not jump much when it is. */
const PENDING_HEIGHT = 220;

/**
 * A Blueprint face that is drawn only once it has been scrolled near the screen (#219): with many
 * Datasets, the maps nobody has reached cost nothing. Once drawn it stays drawn. Where the browser
 * has no IntersectionObserver the face is drawn at once.
 */
export const LazyBlueprintFace = (props: BlueprintFaceProps) => {
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    const node = ref.current;
    if (seen || !node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setSeen(true);
      },
      { rootMargin: "200px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [seen]);
  if (seen) return <BlueprintFace {...props} />;
  return (
    <div
      ref={ref}
      data-blueprint-pending=""
      aria-label={props.label}
      role="img"
      className={cn("border-b border-border bg-background/50", props.className)}
      style={{ height: PENDING_HEIGHT }}
    />
  );
};
