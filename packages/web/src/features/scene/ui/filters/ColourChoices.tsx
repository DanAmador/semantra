import { FILTERS_COPY } from "./filtersCopy";
import { RowMenuSection } from "./RowMenu";

import { cn } from "@/shared/lib/utils";
import { ColorField } from "@/shared/ui";

/**
 * The Colour part of a row's menu (scene-chrome R18): the ready colours as swatches that commit
 * at once, and "Custom colour", which opens the picker for any other. `label` is what the colour
 * belongs to ("human"), so the picker is named "Colour of human". Reset is the picker's own, and
 * shows only while the colour was set here.
 */
export const ColourChoices = ({
  label,
  colours,
  color,
  changed,
  placeholder,
  commitDelayMs = 0,
  onPick,
  onReset,
}: {
  label: string;
  colours: readonly string[];
  /** The colour as drawn now. */
  color: string | undefined;
  /** It was set here, so Reset has something to undo. */
  changed: boolean;
  /** What a colour not set here reads ("Dataset's", "Theme ink"). */
  placeholder?: string;
  commitDelayMs?: number;
  onPick: (hex: string) => void;
  onReset: () => void;
}) => (
  <RowMenuSection label={FILTERS_COPY.colour}>
    <div className="flex flex-wrap gap-1.5 px-0.5">
      {colours.map((hex) => (
        <button
          key={hex}
          type="button"
          aria-label={hex}
          aria-pressed={color?.toLowerCase() === hex.toLowerCase()}
          onClick={() => onPick(hex)}
          style={{ backgroundColor: hex }}
          className={cn(
            "size-5 rounded-md shadow-[inset_0_0_0_1px_rgba(22,21,15,0.18)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            "aria-pressed:ring-2 aria-pressed:ring-primary [@media(pointer:coarse)]:size-8"
          )}
        />
      ))}
    </div>
    <ColorField
      className="w-full"
      caption={FILTERS_COPY.customColour}
      color={color}
      label={label}
      placeholder={placeholder}
      changed={changed}
      commitDelayMs={commitDelayMs}
      onPick={onPick}
      onReset={onReset}
    />
  </RowMenuSection>
);
