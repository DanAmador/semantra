/**
 * A 40px touch target on a phone for a control drawn smaller, without moving anything: an invisible
 * 40px square centred on the control (a click on it is a click on the control). `max-sm:` is the
 * repo's phone switch for a component with no `variant` prop; desktop classes are untouched.
 * The 40px floor is spelled in px, not `h-10`: the phone's root font is 13px, so `h-10` measures 32.5px.
 *
 * ponytail: a hit area, not a size, so a neighbour closer than 40px shares its edge with it (the later
 * sibling wins the strip between them), and axe's target-size rule still reads the drawn box. Use a real
 * `min-h-[40px]` where the layout has room for one.
 */
export const PHONE_HIT_AREA =
  "max-sm:relative max-sm:before:absolute max-sm:before:left-1/2 max-sm:before:top-1/2 max-sm:before:h-[40px] max-sm:before:w-[40px] max-sm:before:-translate-x-1/2 max-sm:before:-translate-y-1/2 max-sm:before:content-['']";
