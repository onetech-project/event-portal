"use client";

import { QueryClientProvider } from "@tanstack/react-query";
import { ReactQueryDevtools } from "@tanstack/react-query-devtools";
import { useState, type ReactNode } from "react";

import { getQueryClient } from "@/lib/query-client";

/**
 * Wraps the app in a TanStack Query client.
 *
 * The client comes from the shared factory rather than being built here, so the
 * browser's defaults and the ones a server component prefetches with are the
 * same object's defaults (frontend-architecture-refactor FR-005t). Built here, they would be two
 * declarations of the same freshness policy — and the first edit to one of them
 * would be a hydrated value going stale on arrival, with nothing failing.
 *
 * Still held in state: `getQueryClient` returns the browser singleton, and
 * keeping the reference in state stops a suspended render from reaching for it
 * again mid-mount.
 */
export function QueryProviders({ children }: { children: ReactNode }) {
  const [client] = useState(getQueryClient);

  return (
    <QueryClientProvider client={client}>
      {children}
      <ReactQueryDevtools />
    </QueryClientProvider>
  );
}
