import { TERRITORY_PALETTE } from "@/features/scene/graph/view/Graph/Territories/territoryColors";
import { cn } from "@/shared/lib/utils";
import { ColorField } from "@/shared/ui";

/**
 * A Legend row's swatch. Where the territories layer publishes the Group as a family (with its
 * colour drawn by the territories), the swatch is a button that opens the colour picker; the pick
 * is the caller's to write to the Grouping line. A nested Group takes a shade of its family, so its
 * swatch stays plain and says so. `colour` is the one shown: the line's own pick, else the
 * published one.
 */
export const GroupSwatch = ({
  name,
  colour,
  kind,
  edited = false,
  hidden,
  tall = false,
  onPick,
}: {
  name: string;
  colour: string | undefined;
  /** "family": pickable. "shade": takes its parent's. Absent: the colours are not published. */
  kind?: "family" | "shade";
  /** The line holds a colour of its own for this Group. */
  edited?: boolean;
  hidden: boolean;
  /** The row is a phone's: the swatch's hit area is 44px tall. */
  tall?: boolean;
  /** A colour, or null to go back to the default. */
  onPick: (colour: string | null) => void;
}) => {
  const dim = hidden && "opacity-30";
  if (kind === "family") {
    return (
      <ColorField
        variant="swatch"
        className={cn(dim)}
        color={colour}
        label={name}
        title={`Change the colour of ${name}`}
        changed={edited}
        tallTarget={tall}
        swatches={TERRITORY_PALETTE}
        resetLabel="Back to default"
        commitDelayMs={150}
        onPick={onPick}
        onReset={() => onPick(null)}
      />
    );
  }
  return (
    <span
      aria-hidden
      data-swatch
      title={kind === "shade" ? "Takes a shade of its parent Group" : undefined}
      style={colour ? { backgroundColor: colour } : undefined}
      className={cn(
        "h-2.5 w-2.5 rounded-[3px] shadow-[inset_0_0_0_1px_rgba(22,21,15,0.14)]",
        !colour && "bg-muted-foreground/25",
        dim
      )}
    />
  );
};
