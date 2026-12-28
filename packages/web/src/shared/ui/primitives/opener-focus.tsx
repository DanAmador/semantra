import * as React from "react"

import { isHtmlElement } from "@/shared/lib/dom"

/*
 * A dialog returns focus to what opened it (design.md, Dialogs; audit L7, #187). Radix does that
 * through a `DialogTrigger`. A dialog opened from state (a store, a shortcut, a menu row, a mount
 * only while open) has none, and Radix then leaves focus on `<body>`. So the Dialog, AlertDialog
 * and Sheet roots remember what had focus when they opened, and their content returns it there.
 */

interface Opener {
  /** What had focus when the dialog opened. */
  element: HTMLElement
  /** The button of the menu or popover the opener is a row of: the row goes when that closes. */
  menuButton: HTMLElement | null
}

const MENU = '[role="menu"], [role="dialog"], [role="listbox"]'

const readOpener = (): Opener | null => {
  const element = document.activeElement
  if (!isHtmlElement(element) || element === document.body) return null
  const menuId = element.closest(MENU)?.id
  const menuButton = menuId
    ? [...document.querySelectorAll<HTMLElement>("[aria-controls]")].find(
        (button) => button.getAttribute("aria-controls") === menuId
      )
    : undefined
  return { element, menuButton: menuButton ?? null }
}

/** True once focus is back on the opener, or on its menu's button when the opener is gone. */
const focusOpener = (opener: Opener | null): boolean => {
  for (const target of [opener?.element, opener?.menuButton]) {
    if (!target?.isConnected) continue
    target.focus()
    if (document.activeElement === target) return true
  }
  return false
}

const OpenerContext = React.createContext<Opener | null>(null)

/**
 * Goes around a dialog root with that root's `open`. A root that manages its own state (`open`
 * undefined) has a trigger, and Radix returns focus to it.
 */
const OpenerFocus = ({ open, children }: { open: boolean | undefined; children: React.ReactNode }) => {
  const isOpen = open === true
  const [wasOpen, setWasOpen] = React.useState(false)
  const [opener, setOpener] = React.useState<Opener | null>(null)
  // Read while rendering the open: by the first effect the content has taken focus.
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen)
    if (isOpen) setOpener(readOpener())
  }
  return <OpenerContext.Provider value={opener}>{children}</OpenerContext.Provider>
}

/**
 * The dialog content's `onCloseAutoFocus`: the caller's own handler first, and unless it placed
 * focus itself (`preventDefault`), back to the opener. With no opener to return to, Radix decides.
 */
const useReturnFocusToOpener = (onCloseAutoFocus?: (event: Event) => void) => {
  const opener = React.useContext(OpenerContext)
  return (event: Event) => {
    onCloseAutoFocus?.(event)
    if (!event.defaultPrevented && focusOpener(opener)) event.preventDefault()
  }
}

export { OpenerFocus, useReturnFocusToOpener }
