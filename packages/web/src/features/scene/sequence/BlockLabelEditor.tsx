import { useEffect, useRef, useState, type KeyboardEvent } from "react";

import { useSceneTheme } from "@/features/scene/canvas/useSceneTheme";
import { Input } from "@/shared/ui";

interface BlockLabelEditorProps {
  initialValue: string;
  /** Called with the raw typed value. The STORE owns trimming and blank-clearing. */
  onCommit: (label: string) => void;
  onCancel: () => void;
  ariaLabel: string;
  className?: string;
}

/**
 * One controlled inline input, mounted in two places: the canvas top bar (for the
 * current block) and inside a thumbnail (via its Rename context-menu item). It is a
 * separate component precisely BECAUSE it has two consumers; duplicating the
 * commit/cancel semantics in both would let them drift.
 *
 * Deliberately store-free. It reports through callbacks so it stays a pure
 * controlled component and can be tested without a store.
 */
export const BlockLabelEditor = ({
  initialValue,
  onCommit,
  onCancel,
  ariaLabel,
  className,
}: BlockLabelEditorProps) => {
  // Light or dark (#131).
  const sceneTheme = useSceneTheme();
  const [value, setValue] = useState(initialValue);
  const inputRef = useRef<HTMLInputElement | null>(null);
  // Escape moves focus, which fires blur. Without this guard the cancelled value
  // would be committed by the very next event.
  const cancelledRef = useRef(false);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, []);

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // The scene binds bare letter hotkeys; a title must not trigger them.
    event.stopPropagation();
    if (event.key === "Enter") {
      event.preventDefault();
      onCommit(value);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      cancelledRef.current = true;
      onCancel();
    }
  };

  return (
    <Input
      ref={inputRef}
      aria-label={ariaLabel}
      value={value}
      onChange={(event) => setValue(event.target.value)}
      onKeyDown={handleKeyDown}
      onBlur={() => {
        if (cancelledRef.current) return;
        onCommit(value);
      }}
      className={className}
      style={{
        backgroundColor: sceneTheme.ramp[900],
        borderColor: sceneTheme.ink,
        color: sceneTheme.label.text,
      }}
    />
  );
};
