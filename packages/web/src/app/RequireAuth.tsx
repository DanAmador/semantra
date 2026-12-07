import { Navigate, Outlet, useLocation } from "react-router-dom";

import { useAuth } from "@/shared/auth/AuthProvider";
import { ROUTES } from "@/shared/config/routes";

/**
 * The sign-in gate, and only the gate (#178). It used to be the app's layout as well and wrapped
 * `/scene`, so the Scene opened without an Account only because static mode made a stub session
 * for every visitor. The layout is `AppLayout` now, and the Scene and Settings sit outside this
 * gate by design; it wraps only the routes that need an Account (saved Workspaces and the Account
 * pages, #167 and #169). Without a session it sends the visitor to sign in, remembering where they
 * were going; with one it renders the route inside.
 */
export const RequireAuth = () => {
  const { session, loading } = useAuth();
  const location = useLocation();

  // `AppLayout` already waits for the session to be known; this covers any use outside it.
  if (loading) return null;

  if (!session) {
    return <Navigate to={ROUTES.login} state={{ from: location }} replace />;
  }

  return <Outlet />;
};
