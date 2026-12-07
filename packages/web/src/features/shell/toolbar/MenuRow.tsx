import { useId, type ReactNode } from "react";

import { Switch } from "@/shared/ui";

/** One compact row: a short label on the left, its control on the right. */
export const Row = ({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) => (
  <div className="flex min-h-8 max-sm:min-h-[44px] items-center justify-between gap-3 px-2">
    {htmlFor ? (
      <label htmlFor={htmlFor} className="shrink-0 cursor-pointer text-sm text-slate-100">
        {label}
      </label>
    ) : (
      <span className="shrink-0 text-sm text-slate-100">{label}</span>
    )}
    {children}
  </div>
);

/** A Row whose control is a switch. */
export const SwitchRow = ({
  label,
  checked,
  onCheckedChange,
  disabled,
  title,
}: {
  label: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  title?: string;
}) => {
  const id = useId();
  return (
    <Row label={label} htmlFor={id}>
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} disabled={disabled} title={title} className="max-sm:relative max-sm:before:absolute max-sm:before:left-1/2 max-sm:before:top-1/2 max-sm:before:h-[44px] max-sm:before:w-[44px] max-sm:before:-translate-x-1/2 max-sm:before:-translate-y-1/2 max-sm:before:content-['']" />
    </Row>
  );
};
