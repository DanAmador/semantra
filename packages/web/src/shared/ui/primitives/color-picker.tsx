"use client";

import * as React from "react";
import { HexColorPicker } from "react-colorful";

import { Input } from "./input";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

import { parseColorHex, toCssString, toHexString } from "@/shared/lib/color";
import { cn } from "@/shared/lib/utils";

export interface ColorPickerProps {
  value: number;
  onChange: (value: number) => void;
  className?: string;
  disabled?: boolean;
  compact?: boolean;
}

export const ColorPicker = ({
  value,
  onChange,
  className,
  disabled,
  compact = false,
}: ColorPickerProps) => {
  const [open, setOpen] = React.useState(false);
  const cssValue = toCssString(value);
  const hexValue = toHexString(value);

  return (
    <Popover open={open} onOpenChange={setOpen} modal={false}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "flex h-9 w-full items-center gap-2 rounded-md border border-slate-800 bg-slate-900/70 px-2 text-xs text-slate-100",
            compact && "h-8 w-8 justify-center rounded-full p-0",
            "transition hover:border-slate-700",
            disabled && "pointer-events-none opacity-60",
            className
          )}
        >
          <span
            className={cn(
              "h-5 w-5 rounded-sm border border-white/20",
              compact && "h-4 w-4 rounded-full",
            )}
            style={{ backgroundColor: cssValue }}
          />
          {!compact && (
            <span className="font-mono text-[11px] text-slate-300">{hexValue}</span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent
        portalled={false}
        className="w-auto rounded-xl border border-slate-800 bg-slate-950 p-3 shadow-xl"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <HexColorPicker
          color={cssValue}
          onChange={(next) => {
            const parsed = parseColorHex(next);
            if (parsed == null) return;
            onChange(parsed);
          }}
        />
        <Input
          value={hexValue}
          onChange={(event) => {
            const parsed = parseColorHex(event.target.value);
            if (parsed == null) return;
            onChange(parsed);
          }}
          className="mt-3 h-8 text-[11px] font-mono"
        />
      </PopoverContent>
    </Popover>
  );
};
