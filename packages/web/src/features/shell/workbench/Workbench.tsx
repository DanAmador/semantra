import { ArrowLeft, FolderOpen, Plus } from "lucide-react";
import { useEffect, type MouseEvent, type ReactNode, type Ref } from "react";
import { Link, NavLink } from "react-router-dom";

import { focusOnceInReach, isPlainClick } from "./focusInScene";
import { useSceneOpenBehind, useScenePath } from "./sceneBehind";
import { WORKBENCH_COPY } from "./workbenchCopy";

import { BrandMark } from "@/features/shell/brand/BrandMark";
import { isLocalOnly } from "@/shared/auth/localOnly";
import { ROUTES } from "@/shared/config/routes";
import { isStaticMode } from "@/shared/config/staticMode";
import { getHost } from "@/shared/host/currentHost";
import { PHONE_TAP_44 } from "@/shared/lib/phoneHitArea";
import { cn } from "@/shared/lib/utils";
import { Button } from "@/shared/ui/primitives/button";

/**
 * The column's width (design.md): `narrow` for settings, forms and legal text, `wide` for lists,
 * `full` for a page whose table wants the room (a Dataset's page, #205).
 */
export type WorkbenchWidth = "narrow" | "wide" | "full";

const COLUMN_CLASS: Record<WorkbenchWidth, string> = {
  narrow: "max-w-3xl",
  wide: "max-w-5xl",
  full: "max-w-[92rem]",
};

/**
 * The footer's links, on every page. Impressum, Privacy, Terms and "Cancel a subscription" join
 * as their pages land (#162); a link to a page that does not exist yet would only bounce back.
 * In a host with settings of its own there is no Settings page to link to, and so no footer.
 */
const FOOTER_LINKS: readonly { to: string; label: string }[] = [
  { to: ROUTES.settings, label: WORKBENCH_COPY.settings },
];

/** Links between Workbench pages, each included only when its page exists in this build/host. */
const frameNavLinks = (): readonly { to: string; label: string }[] => [
  { to: ROUTES.workspace, label: WORKBENCH_COPY.nav.overview },
  ...(!isStaticMode && !isLocalOnly
    ? [{ to: ROUTES.workspaces, label: WORKBENCH_COPY.nav.workspaces }]
    : []),
  { to: ROUTES.connectors, label: WORKBENCH_COPY.nav.connectors },
  ...(!getHost().openSettings
    ? [{ to: ROUTES.settings, label: WORKBENCH_COPY.nav.settings }]
    : []),
];

const FOCUS_RING = "rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Names the browser tab after the page while it is open, and gives the old name back after. */
const useDocumentTitle = (title: string) => {
  useEffect(() => {
    const previous = document.title;
    document.title = WORKBENCH_COPY.documentTitle.replace("{title}", title);
    return () => {
      document.title = previous;
    };
  }, [title]);
};

/**
 * The two doors to the Account's Workspaces (#214): the list, and a new unsaved one (`/scene`, which
 * empties a saved Workspace the Scene still holds). Only where the build has accounts.
 */
export const WORKSPACE_DOORS = {
  list: "Your Workspaces",
  create: "New Workspace",
} as const;

export interface WorkbenchProps {
  /** Show "Your Workspaces" and "New Workspace" in the header (#214), on a build with accounts. */
  workspaceLinks?: boolean;
  /** The page's title, in the serif. It also names the browser tab. */
  title: string;
  /** What the title shows, when it is more than its words: a Dataset's colour and its tags (#205). */
  heading?: ReactNode;
  /** Over the title: the way back to the page this one is part of (a Dataset's page to its Workspace). */
  above?: ReactNode;
  /** One plain sentence under the title. */
  description?: ReactNode;
  /** Under it, the facts of what the page is about: what read a Dataset, its counts, its Capabilities. */
  meta?: ReactNode;
  /** The title, for a page that puts focus on it as it opens. It then takes focus, never the Tab key. */
  titleRef?: Ref<HTMLHeadingElement>;
  /** At most one primary action, on the title row's right. */
  action?: ReactNode;
  width?: WorkbenchWidth;
  /**
   * What takes the focus in the Scene after "Back to the Scene" (a CSS selector): where the person
   * came from to get to this page. Without it focus is left where the browser puts it.
   */
  backFocus?: string;
  /** The page's content: one Card per topic. */
  children: ReactNode;
}

/**
 * The Workbench (design.md, Layouts; #160 ruling 13): the layout of every app page that is not the
 * Scene, built from shadcn parts on the page background. Settings uses it today; Workspaces,
 * Account, Pricing and the legal pages will. A header with the brand (a link to the Scene), "Back
 * to the Scene" while one is open behind the page, and the account slot; a centred column with the
 * title row; the footer's links. No sidebar, no hero art. It imports nothing of the Scene, so a
 * page built on it loads none of the Scene's code.
 */
export const Workbench = ({
  title,
  heading,
  above,
  description,
  meta,
  titleRef,
  action,
  width = "narrow",
  backFocus,
  workspaceLinks = false,
  children,
}: WorkbenchProps) => {
  const sceneOpen = useSceneOpenBehind();
  // A shared Scene's own address while one is behind the page, else /scene.
  const scenePath = useScenePath();
  const onBack = (event: MouseEvent) => {
    if (backFocus && sceneOpen && isPlainClick(event)) focusOnceInReach(backFocus);
  };
  const column = cn("mx-auto w-full px-4 sm:px-6", COLUMN_CLASS[width]);
  const navLinks = frameNavLinks();
  useDocumentTitle(title);

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="border-b border-border">
        <div className={cn(column, "flex min-h-14 flex-wrap items-center gap-x-4 gap-y-2 py-2 sm:py-0")}>
          <Link
            to={scenePath}
            onClick={onBack}
            title={WORKBENCH_COPY.brandTitle}
            className={cn(FOCUS_RING, "-mx-1 inline-flex items-center gap-2 px-1 py-1 text-sm font-semibold")}
          >
            <BrandMark className="text-primary" />
            {WORKBENCH_COPY.brand}
          </Link>
          <nav aria-label={WORKBENCH_COPY.pageNav} className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {navLinks.map((link) => (
              <NavLink
                key={link.to}
                to={link.to}
                className={cn(
                  FOCUS_RING,
                  PHONE_TAP_44,
                  "px-1 py-1 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline aria-[current=page]:font-medium aria-[current=page]:text-foreground",
                )}
              >
                {link.label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {sceneOpen ? (
              <Button asChild variant="ghost" size="sm">
                <Link to={scenePath} onClick={onBack}>
                  <ArrowLeft aria-hidden="true" />
                  {WORKBENCH_COPY.backToScene}
                </Link>
              </Button>
            ) : null}
            {workspaceLinks && !isStaticMode ? (
              <>
                <Button asChild variant="ghost" size="sm">
                  <Link to={ROUTES.workspaces}>
                    <FolderOpen aria-hidden="true" />
                    {WORKSPACE_DOORS.list}
                  </Link>
                </Button>
                <Button asChild variant="ghost" size="sm">
                  <Link to={ROUTES.scene}>
                    <Plus aria-hidden="true" />
                    {WORKSPACE_DOORS.create}
                  </Link>
                </Button>
              </>
            ) : null}
            {/* The account slot (Sign in, or the Account menu) joins here with #169. */}
          </div>
        </div>
      </header>

      <main className={cn(column, "flex flex-1 flex-col gap-6 py-8 sm:py-10")}>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-1.5">
            {above}
            <h1
              ref={titleRef}
              data-page-title=""
              tabIndex={titleRef ? -1 : undefined}
              className="font-serif text-3xl font-normal leading-tight focus:outline-none"
            >
              {heading ?? title}
            </h1>
            {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
            {meta}
          </div>
          {action}
        </div>
        {children}
      </main>

      {getHost().openSettings ? null : (
        <footer className="border-t border-border">
          <nav aria-label={WORKBENCH_COPY.footerNav} className={cn(column, "flex flex-wrap gap-x-5 gap-y-2 py-5")}>
            {FOOTER_LINKS.map((link) => (
              <NavLink
                key={link.to}
                to={link.to}
                className={cn(
                  FOCUS_RING,
                  "text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline aria-[current=page]:text-foreground",
                )}
              >
                {link.label}
              </NavLink>
            ))}
          </nav>
        </footer>
      )}
    </div>
  );
};
