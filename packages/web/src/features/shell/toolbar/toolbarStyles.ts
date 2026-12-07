/**
 * A 44px touch target on a phone for a control drawn smaller (ticket semantra/ui-audit/236): an invisible
 * 44px square centred on it. Spelled in px, as the phone's root font is 13px. Sibling controls on a phone
 * sit at least 44px apart (centre to centre) so these squares never overlap.
 */
export const PHONE_TAP_44 =
  "max-sm:relative max-sm:before:absolute max-sm:before:left-1/2 max-sm:before:top-1/2 max-sm:before:h-[44px] max-sm:before:w-[44px] max-sm:before:-translate-x-1/2 max-sm:before:-translate-y-1/2 max-sm:before:content-['']";

/**
 * Shared look for the scene toolbar's plain buttons: 32 px tall, 36 under a coarse pointer (spec R2's
 * phone targets, §13 check 4), quiet until hovered. On a phone (under 640 px) its hit area is 44 px
 * (`PHONE_TAP_44`); the drawn box stays, so the chrome budget holds.
 */
export const TOOLBAR_BUTTON_CLASS = `h-8 [@media(pointer:coarse)]:h-9 rounded-lg text-xs font-medium text-slate-300 hover:bg-white/10 hover:text-slate-50 focus-visible:ring-1 focus-visible:ring-ring ${PHONE_TAP_44}`;

/** A square icon-only toolbar button: 32 px, 36 under a coarse pointer. */
export const TOOLBAR_ICON_BUTTON_CLASS = `${TOOLBAR_BUTTON_CLASS} w-8 [@media(pointer:coarse)]:w-9 px-0`;

/** The More actions button's id: where `DatasetDataTab`'s focus return falls back to when the Workspace menu's button is not mounted. */
export const MORE_ACTIONS_BUTTON_ID = "scene-toolbar-more-actions";

/** Pressed state for toggle buttons (Order by). */
export const TOOLBAR_PRESSED_CLASS = "bg-white/10 text-violet-300 hover:text-violet-200";

/**
 * The toolbar's own box: its padding and the gap between its buttons (the chrome budget reads these). On a
 * phone (480px and under, where the root font is 13px and a button is 29.25px) the gap is 15px, so two buttons' 44px hit
 * areas (`PHONE_HIT_AREA`) do not overlap (ticket semantra/scene-ux/100).
 */
export const TOOLBAR_BAR_CLASS = "pointer-events-auto flex max-w-full items-center gap-1 p-1 max-[480px]:gap-[15px]";
