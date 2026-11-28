import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App.tsx";
import { shouldRetryQuery } from "./lib/queries.ts";

import "./index.css";

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Missing #root mount element");
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Show cached data immediately and refresh it in the background after 10s.
      staleTime: 10_000,
      retry: shouldRetryQuery,
    },
  },
});

createRoot(rootElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
