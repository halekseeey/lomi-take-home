import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MotionConfig } from "motion/react";
import { useState, type ReactNode } from "react";
import { BrowserRouter, Link, Outlet, Route, Routes } from "react-router";

import { PageBody } from "#src/components/PageHeader.tsx";
import { Toaster } from "#src/components/ui/sonner.tsx";
import { TooltipProvider } from "#src/components/ui/tooltip.tsx";
import { DocumentPage } from "#src/features/document-review/DocumentPage.tsx";
import { DocumentsPage } from "#src/features/documents/DocumentsPage.tsx";

// `relative` anchors the page header's sentinel at the top of the page.
function Layout() {
  return (
    <main className="relative min-h-screen">
      <Outlet />
    </main>
  );
}

/** Routes of the app; the router and providers are supplied by the caller so tests can swap them. */
export function AppRoutes() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<DocumentsPage />} />
        <Route path="documents/:id" element={<DocumentPage />} />
        <Route
          path="*"
          element={
            <PageBody>
              <h1 className="text-2xl font-semibold">Page not found</h1>
              <Link to="/" className="w-fit underline underline-offset-4">
                Go to the document list
              </Link>
            </PageBody>
          }
        />
      </Route>
    </Routes>
  );
}

/** Query client, tooltips and toasts shared by the app and the tests. */
export function Providers({ client, children }: { client: QueryClient; children: ReactNode }) {
  return (
    <QueryClientProvider client={client}>
      <MotionConfig reducedMotion="user" transition={{ duration: 0.22, ease: "easeOut" }}>
        <TooltipProvider>
          {children}
          <Toaster />
        </TooltipProvider>
      </MotionConfig>
    </QueryClientProvider>
  );
}

export function App() {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: 1 } } }));
  return (
    <Providers client={client}>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </Providers>
  );
}
