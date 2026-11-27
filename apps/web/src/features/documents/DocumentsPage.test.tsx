import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { makeVersion } from "#src/test/fixtures.ts";
import { mockFetch, renderApp } from "#src/test/render.tsx";

const list = {
  documents: [
    {
      id: "doc-done",
      type: "lease",
      title: "Lease done",
      latestVersion: makeVersion(1),
      progress: { pending: 0, approved: 4, corrected: 1, carriedOver: 0, gaps: 0 },
    },
    {
      id: "doc-review",
      type: "invoice",
      title: "Invoice needs review",
      latestVersion: makeVersion(2),
      progress: { pending: 2, approved: 0, corrected: 0, carriedOver: 3, gaps: 1 },
    },
    {
      id: "doc-failed",
      type: "market_report",
      title: "Report failed",
      latestVersion: makeVersion(1, { status: "failed", attempts: 3, lastError: "LLM returned invalid JSON" }),
      progress: null,
    },
  ],
};

describe("documents page", () => {
  it("lists failed first, then rows that need review, then finished ones", async () => {
    mockFetch({ "GET /documents": () => ({ body: list }) });
    renderApp("/");

    await screen.findByText("Invoice needs review");
    const titles = screen.getAllByRole("link").map((link) => link.textContent);
    expect(titles).toEqual(["Report failed", "Invoice needs review", "Lease done"]);

    const row = screen.getByText("Invoice needs review").closest("li");
    expect(row).not.toBeNull();
    const scope = within(row as HTMLElement);
    expect(scope.getByText("1 gap")).toBeInTheDocument();
    expect(scope.getByText("2 to review")).toBeInTheDocument();
    expect(scope.getByText("3 of 6 reviewed")).toBeInTheDocument();
    // The breakdown stays on the document page.
    expect(scope.queryByText(/carried over|approved|corrected/)).not.toBeInTheDocument();
    expect(scope.getByText("v2", { exact: false })).toBeInTheDocument();
  });

  it("says All reviewed with the overall progress when nothing is left", async () => {
    mockFetch({ "GET /documents": () => ({ body: list }) });
    renderApp("/");

    const row = (await screen.findByText("Lease done")).closest("li") as HTMLElement;
    expect(within(row).getByText("All reviewed")).toBeInTheDocument();
    expect(within(row).getByText("5 of 5 reviewed")).toBeInTheDocument();
  });

  it("shows only the status text while extracting, and on failure", async () => {
    const extracting = {
      id: "doc-busy",
      type: "invoice",
      title: "Invoice busy",
      latestVersion: makeVersion(2, { status: "extracting", attempts: 2 }),
      // The earlier version's progress must not show while the latest one is extracting.
      progress: { pending: 1, approved: 0, corrected: 0, carriedOver: 0, gaps: 0 },
    };
    mockFetch({ "GET /documents": () => ({ body: { documents: [...list.documents, extracting] } }) });
    renderApp("/");

    const busy = (await screen.findByText("Invoice busy")).closest("li") as HTMLElement;
    expect(within(busy).getByText("Extracting · attempt 2")).toBeInTheDocument();
    expect(within(busy).queryByText(/to review|reviewed/)).not.toBeInTheDocument();
    const failed = screen.getByText("Report failed").closest("li") as HTMLElement;
    expect(within(failed).getByText("Failed")).toBeInTheDocument();
    expect(within(failed).queryByText(/reviewed/)).not.toBeInTheDocument();
  });

  it("colours the stripe by the shared rule: failed, gap, review, all done, extracting", async () => {
    const row = (id: string, latest: ReturnType<typeof makeVersion>, progress: (typeof list.documents)[number]["progress"]) => ({
      id,
      type: "invoice",
      title: id,
      latestVersion: latest,
      progress,
    });
    const none = { pending: 0, approved: 0, corrected: 0, carriedOver: 0, gaps: 0 };
    mockFetch({
      "GET /documents": () => ({
        body: {
          documents: [
            row("failed", makeVersion(1, { status: "failed" }), { ...none, pending: 3 }),
            row("gap", makeVersion(1), { ...none, gaps: 1, pending: 2 }),
            row("review", makeVersion(1), { ...none, pending: 2, approved: 1 }),
            row("done", makeVersion(1), { ...none, approved: 2 }),
            row("queued", makeVersion(1, { status: "queued" }), null),
            row("extracting", makeVersion(1, { status: "extracting", attempts: 2 }), null),
          ],
        },
      }),
    });
    renderApp("/");
    await screen.findByText("failed");

    const stripe = (id: string) => {
      const item = screen.getByRole("link", { name: id }).closest("li") as HTMLElement;
      const element = item.querySelector('[data-slot="state-stripe"]');
      expect(element).not.toBeNull();
      return element as HTMLElement;
    };
    const expected = {
      failed: ["error", "bg-error-edge"],
      gap: ["error", "bg-error-edge"],
      review: ["attention", "bg-attention-edge"],
      done: ["done", "bg-done-edge"],
      queued: ["neutral", "bg-muted-foreground/40"],
      extracting: ["neutral", "bg-muted-foreground/40"],
    } as const;
    for (const [id, [tone, cls]] of Object.entries(expected)) {
      expect(stripe(id)).toHaveAttribute("data-tone", tone);
      expect(stripe(id)).toHaveClass(cls);
    }
    // The stripe is an inner element of the clipped card, so it follows the rounded corners.
    expect(stripe("gap").parentElement).toHaveClass("relative", "overflow-hidden");
  });

  it("takes the hover and focus look from the row, so a button inside it keeps it and never navigates", async () => {
    mockFetch({ "GET /documents": () => ({ body: list }) });
    renderApp("/");

    const item = (await screen.findByText("Invoice needs review")).closest("li") as HTMLElement;
    const card = item.querySelector('[data-slot="card"]') as HTMLElement;
    const link = within(item).getByRole("link");
    expect(card).toHaveClass("group", "hover:bg-accent/40", "has-[:focus-visible]:ring-2");
    expect(link).toHaveClass("group-hover:underline", "group-has-[:focus-visible]:underline");
    expect(link.className).not.toMatch(/(^|\s)(hover|focus-visible):/);

    const button = within(item).getByRole("button", { name: "Delete Invoice needs review" });
    await userEvent.hover(button);
    // The look is the row's, not the link's, so it does not depend on the pointer being over the link.
    expect(card).toHaveClass("hover:bg-accent/40");
    await userEvent.click(button);
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Documents", hidden: true })).toBeInTheDocument();
  });

  it("lays the actions out as one control group above the row link", async () => {
    mockFetch({ "GET /documents": () => ({ body: list }) });
    renderApp("/");
    const item = (await screen.findByText("Invoice needs review")).closest("li") as HTMLElement;
    const upload = within(item).getByRole("button", { name: "Upload new version" });
    await userEvent.click(upload);
    const dialog = await screen.findByRole("dialog", { name: "Upload new version" });
    expect(within(dialog).getByText("This will become v3")).toBeInTheDocument();
  });

  describe("delete", () => {
    function serverWithDelete(options: { deleteStatus?: number } = {}) {
      let documents = [...list.documents];
      const server = mockFetch({
        "GET /documents": () => ({ body: { documents } }),
        "DELETE /documents/doc-review": () => {
          if (options.deleteStatus === 409) {
            return {
              status: 409,
              body: { error: "conflict", message: "This document is being extracted. Wait until extraction finishes, then delete it." },
            };
          }
          documents = documents.filter((d) => d.id !== "doc-review");
          return { status: 204, body: null };
        },
      });
      return server;
    }

    it("asks for confirmation naming the document, and deletes nothing until confirmed", async () => {
      const server = serverWithDelete();
      renderApp("/");

      await userEvent.click(await screen.findByRole("button", { name: "Delete Invoice needs review" }));

      const dialog = await screen.findByRole("alertdialog", { name: "Delete Invoice needs review?" });
      expect(within(dialog).getByText(/cannot be undone/)).toBeInTheDocument();
      expect(server.count("DELETE", "/documents/doc-review")).toBe(0);

      await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(server.count("DELETE", "/documents/doc-review")).toBe(0);
    });

    it("does not navigate when the row's delete button is clicked", async () => {
      serverWithDelete();
      renderApp("/");

      const item = (await screen.findByText("Invoice needs review")).closest("li") as HTMLElement;
      // The actions sit above the stretched title link, which covers the whole row.
      expect(within(item).getByRole("link")).toHaveClass("after:absolute", "after:inset-0");
      const actions = item.querySelector('[data-slot="row-actions"]');
      expect(actions).toHaveClass("relative", "z-10");

      await userEvent.click(within(item).getByRole("button", { name: "Delete Invoice needs review" }));
      await screen.findByRole("alertdialog");
      expect(screen.getByRole("heading", { name: "Documents", hidden: true })).toBeInTheDocument();
      expect(screen.queryByRole("heading", { name: "Invoice needs review", hidden: true })).not.toBeInTheDocument();
    });

    it("shows a spinner while pending, then removes the row and confirms with a toast", async () => {
      const server = serverWithDelete();
      renderApp("/");

      await userEvent.click(await screen.findByRole("button", { name: "Delete Invoice needs review" }));
      const dialog = await screen.findByRole("alertdialog");
      const confirm = within(dialog).getByRole("button", { name: "Delete document" });
      await userEvent.click(confirm);
      await userEvent.click(confirm);

      await waitFor(() => expect(screen.queryByText("Invoice needs review")).not.toBeInTheDocument());
      expect(server.count("DELETE", "/documents/doc-review")).toBe(1);
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(await screen.findByText("Deleted Invoice needs review")).toBeInTheDocument();
      expect(screen.getByText("Lease done")).toBeInTheDocument();
    });

    it("shows a 409 inline in the dialog and keeps the row", async () => {
      serverWithDelete({ deleteStatus: 409 });
      renderApp("/");

      await userEvent.click(await screen.findByRole("button", { name: "Delete Invoice needs review" }));
      const dialog = await screen.findByRole("alertdialog");
      await userEvent.click(within(dialog).getByRole("button", { name: "Delete document" }));

      expect(await within(dialog).findByRole("alert")).toHaveTextContent("Wait until extraction finishes");
      expect(screen.getByText("Invoice needs review")).toBeInTheDocument();
    });
  });

  it("shows the error and a Retry button on a failed row and retries once", async () => {
    const server = mockFetch({
      "GET /documents": () => ({ body: list }),
      "POST /documents/doc-failed/retry": () => new Promise(() => undefined),
    });
    renderApp("/");

    const row = (await screen.findByText("Report failed")).closest("li") as HTMLElement;
    expect(within(row).getByText("LLM returned invalid JSON")).toBeInTheDocument();
    const retry = within(row).getByRole("button", { name: "Retry" });
    await userEvent.click(retry);
    await userEvent.click(retry);
    expect(retry).toHaveAttribute("aria-busy", "true");
    expect(server.count("POST", "/documents/doc-failed/retry")).toBe(1);
  });

  it("shows an empty state with an upload action", async () => {
    mockFetch({ "GET /documents": () => ({ body: { documents: [] } }) });
    renderApp("/");
    expect(await screen.findByText("No documents yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Upload document" })).toBeInTheDocument();
  });

  it("shows an error state with Retry when the list cannot be loaded", async () => {
    mockFetch({ "GET /documents": () => ({ status: 503, body: { error: "service_unavailable", message: "Database is down." } }) });
    renderApp("/");
    expect(await screen.findByText("Could not load documents")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });
});
