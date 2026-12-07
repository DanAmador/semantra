import { forwardRef, type ComponentPropsWithoutRef } from "react";

/**
 * A pane that closes on Escape from any control inside it: the caller passes `onKeyDown`, and
 * the frame takes focus (`tabIndex={-1}`) so the handler hears keys pressed anywhere inside.
 * No accessibility check is switched off: the handler arrives through the spread props.
 */
export const EscapeFrame = forwardRef<HTMLElement, ComponentPropsWithoutRef<"section">>(
  function EscapeFrame(props, ref) {
    return <section ref={ref} tabIndex={-1} {...props} />;
  },
);

/**
 * A scrolling region that takes the keyboard: one with nothing to press in it could not be
 * scrolled from the keyboard otherwise. `aria-label` names it for assistive technology.
 */
export function ScrollRegion({
  role = "region",
  ...props
}: Omit<ComponentPropsWithoutRef<"div">, "tabIndex"> & { "aria-label": string }) {
  return <div role={role} tabIndex={0} {...props} />;
}
