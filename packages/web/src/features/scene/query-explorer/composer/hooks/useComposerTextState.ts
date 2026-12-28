import {
  useState,
  useRef,
  useLayoutEffect,
  useCallback,
  type ChangeEvent,
} from "react";

interface UseComposerTextStateOptions {
  initialValue?: string;
  onValueChange?: (value: string) => void;
}

export const useComposerTextState = ({
  initialValue,
  onValueChange,
}: UseComposerTextStateOptions = {}) => {
  const [value, setValueRaw] = useState(initialValue ?? "");
  const setValue = useCallback(
    (next: string) => {
      setValueRaw(next);
      onValueChange?.(next);
    },
    [onValueChange]
  );

  const [caret, setCaret] = useState(0);
  const [focused, setFocused] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const pendingCaret = useRef<number | null>(null);

  // Fit the field to its text, never under one line: a composer mounted while its tile has no size
  // reads scrollHeight 0, and a 0px field shows no placeholder and takes no focus (ticket 078).
  const measure = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.removeProperty("height");
    const line = parseFloat(getComputedStyle(ta).lineHeight) || 0;
    ta.style.height = `${Math.max(ta.scrollHeight, line)}px`;
  }, []);

  // The value is not the only thing that changes the height: a width change rewraps the text and a
  // tile that gains its size after mount needs a second look, so measure again when the box changes.
  useLayoutEffect(() => {
    const ta = textareaRef.current;
    if (!ta || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(ta);
    return () => observer.disconnect();
  }, [measure]);

  useLayoutEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    measure();
    if (pendingCaret.current !== null) {
      const target = pendingCaret.current;
      pendingCaret.current = null;
      ta.focus();
      ta.setSelectionRange(target, target);
      setCaret(target);
    }
  }, [value, measure]);

  const applyChange = useCallback(
    (nextValue: string, nextCaret: number) => {
      const clamped = Math.max(0, Math.min(nextValue.length, nextCaret));
      pendingCaret.current = clamped;
      setValue(nextValue);
      setCaret(clamped);
    },
    [setValue]
  );

  const onChange = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) => {
      setValue(event.target.value);
      setCaret(event.target.selectionStart ?? event.target.value.length);
    },
    [setValue]
  );

  const syncCaret = useCallback(() => {
    const ta = textareaRef.current;
    if (ta) setCaret(ta.selectionStart ?? 0);
  }, []);

  return {
    value,
    setValue,
    caret,
    setCaret,
    focused,
    setFocused,
    textareaRef,
    applyChange,
    onChange,
    syncCaret,
  };
};
