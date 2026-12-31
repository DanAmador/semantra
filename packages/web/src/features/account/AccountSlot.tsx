import { LogOut, UserRound } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Link, matchPath, useLocation, useNavigate } from "react-router-dom";

import { ACCOUNT_COPY } from "./accountCopy";
import { accountMenuPages, type AccountMenuPage } from "./accountMenuPages";
import { initialsFor } from "./initials";

import { openHostSignIn } from "@/features/host-vault/hostSignInStore";
import { useAuth, type AuthSession } from "@/shared/auth/AuthProvider";
import { ROUTES, SCENE_ROUTES } from "@/shared/config/routes";
import { isEmbedded } from "@/shared/host/currentHost";
import { cn } from "@/shared/lib/utils";
import { Button } from "@/shared/ui/primitives/button";
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from "@/shared/ui/primitives/popover";

const isSceneRoute = (pathname: string): boolean => SCENE_ROUTES.some((route) => matchPath(route, pathname) !== null);

/** Your initials in a small circle, or a person when there are none to show. */
export const AccountInitials = ({ user, className }: { user: AuthSession["user"]; className?: string }) => {
  const initials = initialsFor(user);
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-[10.5px] font-semibold text-foreground ring-1 ring-border",
        className,
      )}
    >
      {initials ?? <UserRound className="h-3.5 w-3.5" />}
    </span>
  );
};

/** A row of the menu (`data-account-row`): the arrow keys step through these. */
const ROW_SELECTOR = "[data-account-row]";
const ROW_CLASS = "w-full justify-start gap-2 px-2 text-[13px] font-normal text-foreground";
const MOVE_KEYS = new Set(["ArrowDown", "ArrowUp", "Home", "End"]);

/** Up and Down step through the menu's rows, wrapping; Home and End go to the ends. Tab still works. */
const stepRows = (event: KeyboardEvent<HTMLElement>) => {
  if (!MOVE_KEYS.has(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>(ROW_SELECTOR)];
  if (rows.length === 0) return;
  const current = rows.indexOf(document.activeElement as HTMLElement);
  const last = rows.length - 1;
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? last
        : event.key === "ArrowDown"
          ? (current + 1) % rows.length
          : (current - 1 + rows.length) % rows.length;
  event.preventDefault();
  rows[next]?.focus();
};

/**
 * The account slot (#218; #169 rulings 3 and 10): signed out, one "Sign in" link to `/login` that
 * says where the visitor was, so signing in comes back here; signed in, your initials, opening the
 * Account menu: your name and email, the pages that are built (`accountMenuPages.ts`), and Sign out.
 * Sign out returns to the Scene, which works without an Account, and puts the focus on Sign in.
 *
 * The menu is a Popover, not a DropdownMenu: over a live Scene a DropdownMenu never gets Escape,
 * since the Scene's shortcuts take it first, and a Popover's content is a dialog they leave alone
 * (AGENTS.md, #202). `className` is the caller's button look (the toolbar's, say); the slot adds its
 * own sizes: below `sm` an icon-only square the size of the toolbar's other buttons (2rem, 26 px under
 * a phone's 13 px root), so it fits a 375 px phone's toolbar.
 *
 * `labelled` is the slot as a full-width row with its words (the View menu's, when a narrow Scene's
 * bar has no room for it): Sign in, or your name beside your initials, opening the same menu.
 */
export const AccountSlot = ({
  pages = accountMenuPages(),
  className,
  labelled = false,
}: {
  pages?: readonly AccountMenuPage[];
  className?: string;
  labelled?: boolean;
}) => {
  const { session, loading, signOut } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const signInRef = useRef<HTMLAnchorElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // Set by Sign out: the initials are about to go, so the focus goes to the Sign in that replaces them.
  const focusSignInNext = useRef(false);

  useEffect(() => {
    if (session || !focusSignInNext.current) return;
    focusSignInNext.current = false;
    signInRef.current?.focus();
  }, [session]);

  // Not known yet: neither Sign in nor initials, rather than one and then the other.
  if (loading) return null;

  if (!session) {
    return (
      <Button asChild variant="ghost" size="sm" className={cn(className, "gap-1.5 px-2", !labelled && "max-sm:w-8 max-sm:px-0")}>
        <Link
          ref={signInRef}
          to={ROUTES.login}
          state={{ from: location }}
          title={ACCOUNT_COPY.signInTitle}
          onClick={(event) => {
            // Inside a host the sign-in goes through the system browser, from the host's dialog (R24).
            if (!isEmbedded()) return;
            event.preventDefault();
            openHostSignIn();
          }}
        >
          <UserRound className="h-3.5 w-3.5" aria-hidden="true" />
          <span className={cn(!labelled && "max-sm:sr-only")}>{ACCOUNT_COPY.signIn}</span>
        </Link>
      </Button>
    );
  }

  const { user } = session;
  const shownName = user.name ?? user.email;
  const builtPages = pages.filter((page): page is AccountMenuPage & { to: string } => page.to !== null);

  const onSignOut = async () => {
    setOpen(false);
    focusSignInNext.current = true;
    try {
      await signOut();
    } finally {
      // Back to the Scene, which works without an Account, whatever Sign out came to.
      if (!isSceneRoute(location.pathname)) navigate(ROUTES.scene);
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-label={shownName ? ACCOUNT_COPY.menuButtonNamed.replace("{name}", shownName) : ACCOUNT_COPY.menuButton}
          title={ACCOUNT_COPY.menuButtonTitle}
          className={cn(className, labelled ? "gap-2 px-2" : "w-8 px-0")}
        >
          <AccountInitials user={user} />
          {labelled ? <span className="min-w-0 truncate">{shownName ?? ACCOUNT_COPY.menuButton}</span> : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        ref={menuRef}
        align="end"
        sideOffset={8}
        collisionPadding={12}
        aria-label={ACCOUNT_COPY.menu}
        onKeyDown={stepRows}
        // The first row takes the focus: Radix would skip links and land on Sign out.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          menuRef.current?.querySelector<HTMLElement>(ROW_SELECTOR)?.focus();
        }}
        className="w-64 p-1.5"
      >
        <div className="flex items-center gap-2.5 px-2 py-2">
          <AccountInitials user={user} className="h-8 w-8 text-xs" />
          <div className="min-w-0">
            {user.name ? <p className="truncate text-sm font-medium text-foreground">{user.name}</p> : null}
            {user.email ? <p className="truncate text-xs text-muted-foreground">{user.email}</p> : null}
          </div>
        </div>
        <div aria-hidden="true" className="-mx-1.5 my-1 h-px bg-border" />
        {builtPages.length > 0 ? (
          <>
            {builtPages.map(({ label, icon: Icon, to }) => (
              <PopoverClose key={to} asChild>
                <Button asChild variant="ghost" size="sm" className={ROW_CLASS}>
                  <Link to={to} data-account-row="">
                    <Icon aria-hidden="true" />
                    {label}
                  </Link>
                </Button>
              </PopoverClose>
            ))}
            <div aria-hidden="true" className="-mx-1.5 my-1 h-px bg-border" />
          </>
        ) : null}
        <Button variant="ghost" size="sm" className={ROW_CLASS} onClick={() => void onSignOut()} data-account-row="">
          <LogOut aria-hidden="true" />
          {ACCOUNT_COPY.signOut}
        </Button>
      </PopoverContent>
    </Popover>
  );
};
