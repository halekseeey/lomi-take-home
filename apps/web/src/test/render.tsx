import { QueryClient } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { vi } from "vitest";
import { MemoryRouter } from "react-router";

import { AppRoutes, Providers } from "#src/App.tsx";

interface MockRequest {
  url: URL;
  method: string;
  body: unknown;
}

interface MockResponse {
  status?: number;
  body: unknown;
}

type Handler = (request: MockRequest) => MockResponse | Promise<MockResponse>;

/**
 * Replaces the global fetch with handlers keyed by "METHOD /path" (the /api prefix is stripped).
 * Unknown routes answer 500 so a missing handler fails loudly instead of hanging.
 */
export function mockFetch(handlers: Record<string, Handler>) {
  const calls: MockRequest[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : init?.body;
    const request: MockRequest = { url, method, body };
    calls.push(request);
    const handler = handlers[`${method} ${url.pathname.replace(/^\/api/, "")}`];
    const result = handler
      ? await handler(request)
      : { status: 500, body: { error: "unhandled", message: `No mock for ${method} ${url.pathname}` } };
    // A 204 has no body; the Response constructor rejects one.
    if (result.status === 204) return new Response(null, { status: 204 });
    return new Response(JSON.stringify(result.body), {
      status: result.status ?? 200,
      headers: { "Content-Type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  return {
    calls,
    count: (method: string, path: string) =>
      calls.filter((call) => call.method === method && call.url.pathname.replace(/^\/api/, "") === path).length,
  };
}

/** Renders the whole app at `path` with a fresh query client that never retries. */
export function renderApp(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <Providers client={client}>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </Providers>,
  );
}
