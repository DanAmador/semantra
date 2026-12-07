import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import type { ReactNode } from "react";

import { AppRouter } from "@/AppRouter";
import { queryClient } from "@/shared/api/queryClient";
import { PERSIST_BUSTER, PERSIST_MAX_AGE_MS, queryPersister, shouldDehydrateQuery } from "@/shared/api/queryPersister";
import { AuthProvider } from "@/shared/auth/AuthProvider";
import { AppErrorBoundary } from "@/shared/ui/AppErrorBoundary";

/**
 * The app's providers around its routes, shared by the tab (`main.tsx`, a `BrowserRouter`) and an
 * embedded mount (`embed/mountSemantra.tsx`, a `MemoryRouter`, plugin spec R3).
 */
export const AppRoot = ({
  Router,
  onReset,
}: {
  Router: (props: { children: ReactNode }) => ReactNode;
  onReset?: () => void;
}) => (
  <PersistQueryClientProvider
    client={queryClient}
    persistOptions={{
      persister: queryPersister,
      maxAge: PERSIST_MAX_AGE_MS,
      buster: PERSIST_BUSTER,
      dehydrateOptions: { shouldDehydrateQuery },
    }}
  >
    <AuthProvider>
      <Router>
        <AppErrorBoundary variant="app" onReset={onReset}>
          <AppRouter />
        </AppErrorBoundary>
      </Router>
    </AuthProvider>
  </PersistQueryClientProvider>
);
