"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider as NextThemesProvider } from "next-themes";
import { useState, type ReactNode } from "react";

/**
 * Client providers: next-themes (class strategy, persisted) and TanStack
 * Query for server state in later phases. UI state lives in Zustand,
 * filter state in the URL — each tool for its own layer.
 */
export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());
  return (
    <NextThemesProvider attribute="class" defaultTheme="system" enableSystem storageKey="medora-theme">
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </NextThemesProvider>
  );
}
