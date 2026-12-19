import { CircleUserRound, FolderOpen, type LucideIcon } from "lucide-react";

import { ACCOUNT_COPY } from "./accountCopy";

import { isProEnabled } from "@/shared/config/pro";
import { ROUTES } from "@/shared/config/routes";

/** One page the Account menu leads to. */
export interface AccountMenuPage {
  label: string;
  icon: LucideIcon;
  /** The page's router path, or null while it is not built: the menu leaves such an entry out. */
  to: string | null;
  /** Part of Pro: left out of a build with Pro off (#182). */
  pro?: boolean;
}

/**
 * The Account menu's pages, in order (#169 ruling 10: Workspaces, Account and billing, then Sign
 * out). A page that is not built yet waits with no address, since a link to it would only bounce
 * back to the Scene: Account and billing gets `ROUTES.account` with #221.
 */
const ALL_PAGES: readonly AccountMenuPage[] = [
  { label: ACCOUNT_COPY.workspaces, icon: FolderOpen, to: ROUTES.workspaces },
  { label: ACCOUNT_COPY.accountAndBilling, icon: CircleUserRound, to: null, pro: true },
];

/** The pages this build has: those marked `pro` only with Pro on (#182). */
export const accountMenuPages = (): readonly AccountMenuPage[] =>
  isProEnabled() ? ALL_PAGES : ALL_PAGES.filter((page) => !page.pro);

export const ACCOUNT_MENU_PAGES: readonly AccountMenuPage[] = /* @__PURE__ */ accountMenuPages();
