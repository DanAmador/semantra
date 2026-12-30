import { useMemo } from "react";
import { useInRouterContext, useNavigate } from "react-router-dom";

import { ROUTES } from "@/shared/config/routes";
import { isEmbedded } from "@/shared/host/currentHost";

/** The way to the web app's Settings page. None in a host, which has settings of its own (or none). */
export const useOpenSettings = (): (() => void) | undefined => {
  const routed = useInRouterContext();
  // A palette is mounted inside a router or outside one for its whole life, so the hook order never changes.
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const navigate = routed ? useNavigate() : null;
  return useMemo(() => (navigate && !isEmbedded() ? () => void navigate(ROUTES.settings) : undefined), [navigate]);
};
