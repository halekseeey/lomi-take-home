import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it } from "vitest";

import { makeDetail, makeValue, makeVersion } from "#src/test/fixtures.ts";
import { mockFetch, renderApp } from "#src/test/render.tsx";

const LONG_TITLE = "Master lease agreement between Meridian Properties and Harbor Street Holdings, amended and restated";

type Versions = ReturnType<typeof makeVersion>[];

function serve(options: { title?: string; versions?: () => Versions; extra?: Parameters<typeof mockFetch>[0] } = {}) {
  const title = options.title ?? "Invoice 001";
  const versions = options.versions ?? (() => [makeVersion(1), makeVersion(2)]);
  return mockFetch({
    "GET /documents": () => ({
      body: {
        documents: [
          {
            id: "doc-1",
            type: "invoice",
            title,
            latestVersion: makeVersion(2),
            progress: { pending: 2, approved: 1, corrected: 0, carriedOver: 0, gaps: 1 },
          },
        ],
      },
    }),
    "GET /documents/doc-1/versions": () => ({ body: { versions: versions() } }),
    "GET /documents/doc-1": ({ url }) => ({
      body: {
        ...makeDetail(makeVersion(Number(url.searchParams.get("version"))), [
          makeValue({ id: "a", field: "first_item", value: "1" }),
          makeValue({ id: "b", field: "second_item", value: "2" }),
          makeValue({ id: "g", field: "missing_item", value: null }),
          makeValue({ id: "d", field: "done_item", value: "4", reviewState: "approved" }),
        ]),
        title,
      },
    }),
    ...options.extra,
  });
}

beforeAll(() => {
  // Radix Select and the menus expect pointer APIs that jsdom lacks.
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.releasePointerCapture = () => undefined;
  Element.prototype.scrollIntoView = () => undefined;
});

describe("page headers", () => {
  it("render the same two rows with fixed heights on both pages", async () => {
    serve();
    const rows = async (path: string, heading: string) => {
      const view = renderApp(path);
      const header = (await screen.findByRole("heading", { level: 1, name: heading })).closest("header") as HTMLElement;
      await within(header).findByRole("button", { name: /^Upload/ });
      const top = header.querySelector('[data-slot="page-header-top"]') as HTMLElement;
      const summary = header.querySelector('[data-slot="page-header-summary"]') as HTMLElement;
      const main = header.querySelector('[data-slot="page-header-main"]') as HTMLElement;
      const actions = header.querySelector('[data-slot="page-header-actions"]') as HTMLElement;
      // Two columns: the actions are not inside the left column's rows, and they are centred across both.
      expect(main).toContainElement(top);
      expect(main).toContainElement(summary);
      expect(main).not.toContainElement(actions);
      expect(actions).toHaveClass("items-center");
      expect(header.querySelector('[data-slot="page-container"]')).toHaveClass("items-center");
      const classes = { top: top.className, summary: summary.className, main: main.className, actions: actions.className };
      expect(top).toHaveClass("h-9");
      expect(summary).toHaveClass("h-7");
      expect(within(top).getByRole("navigation", { name: "Breadcrumb" })).toBeInTheDocument();
      await waitFor(() => expect(summary.textContent?.trim()).not.toBe(""));
      view.unmount();
      return classes;
    };

    const list = await rows("/", "Documents");
    const detail = await rows("/documents/doc-1", "Invoice 001");
    expect(detail).toEqual(list);
  });

  it("shows the list summary and the document status with counts in row 2", async () => {
    serve();
    renderApp("/");
    expect(await screen.findByText("1 of 1 document needs attention")).toBeInTheDocument();
    const upload = screen.getByRole("button", { name: "Upload document" });
    expect(upload.closest('[data-slot="page-header-actions"]')).not.toBeNull();
    expect(upload.closest('[data-slot="page-header-main"]')).toBeNull();
  });

  it("puts the status, the version switcher and the counts in row 2, in that order", async () => {
    serve();
    renderApp("/documents/doc-1");
    const header = (await screen.findByRole("heading", { level: 1, name: "Invoice 001" })).closest("header") as HTMLElement;
    const top = header.querySelector('[data-slot="page-header-top"]') as HTMLElement;
    const summary = header.querySelector('[data-slot="page-header-summary"]') as HTMLElement;

    expect(within(top).queryByRole("combobox")).not.toBeInTheDocument();
    const status = within(summary).getByText("Extracted");
    const switcher = within(summary).getByRole("combobox", { name: "Version" });
    const gaps = within(summary).getByRole("button", { name: "1 gap, go to next" });
    const follows = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(status, switcher)).toBe(true);
    expect(follows(switcher, gaps)).toBe(true);
    expect(within(summary).getByRole("button", { name: "2 values to review, go to next" })).toHaveTextContent("2 to review");
    expect(summary).toHaveTextContent("1 gap · 2 to review · 1 of 4 reviewed");
  });

  it("has Delete left of Upload new version in the right column, styled like the list page's Upload, and no … menu", async () => {
    serve();
    const view = renderApp("/");
    const listUpload = await screen.findByRole("button", { name: "Upload document" });
    const listUploadClass = listUpload.className;
    view.unmount();

    renderApp("/documents/doc-1");
    const header = (await screen.findByRole("heading", { level: 1, name: "Invoice 001" })).closest("header") as HTMLElement;
    const actions = header.querySelector('[data-slot="page-header-actions"]') as HTMLElement;
    const del = within(actions).getByRole("button", { name: "Delete Invoice 001" });
    const upload = within(actions).getByRole("button", { name: "Upload new version" });
    expect(del.compareDocumentPosition(upload) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(upload.className).toBe(listUploadClass);
    expect(del).toHaveClass("border");
    expect(del.querySelector("svg")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "More actions" })).not.toBeInTheDocument();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    await userEvent.click(del);
    const dialog = await screen.findByRole("alertdialog", { name: "Delete Invoice 001?" });
    expect(within(dialog).getByRole("button", { name: "Delete document" })).toHaveClass("bg-destructive");
  });

  it("keeps the header height class-for-class the same while the document loads", async () => {
    serve();
    renderApp("/documents/doc-1");
    // The placeholder header is already there, with the same rows.
    const header = document.querySelector("header") as HTMLElement;
    expect(header.querySelector('[data-slot="page-header-top"]')).toHaveClass("h-9");
    expect(header.querySelector('[data-slot="page-header-summary"]')).toHaveClass("h-7");
    await screen.findByRole("heading", { level: 1, name: "Invoice 001" });
  });
});

describe("shared header details", () => {
  it("gives both upload buttons the same fixed width", async () => {
    serve();
    const view = renderApp("/");
    const list = await screen.findByRole("button", { name: "Upload document" });
    expect(list).toHaveClass("w-50", "justify-center");
    const listClass = list.className;
    view.unmount();

    renderApp("/documents/doc-1");
    const upload = await screen.findByRole("button", { name: "Upload new version" });
    expect(upload).toHaveClass("w-50", "justify-center");
    expect(upload.className).toBe(listClass);
  });

  it("uses one title style for Documents on both pages and for the document title", async () => {
    serve();
    const view = renderApp("/");
    const listTitle = await screen.findByRole("heading", { level: 1, name: "Documents" });
    const titleTokens = ["text-lg", "leading-7", "font-semibold"];
    expect(listTitle).toHaveClass(...titleTokens);
    const listBox = listTitle.closest("li") as HTMLElement;
    view.unmount();

    renderApp("/documents/doc-1");
    const heading = await screen.findByRole("heading", { level: 1, name: "Invoice 001" });
    const link = screen.getByRole("link", { name: "Documents" });
    expect(link).toHaveClass(...titleTokens);
    expect(heading).toHaveClass(...titleTokens);
    // Same row structure, so "Documents" is the first item at the same place on both pages.
    expect(link.closest("li")?.className).toContain("shrink-0");
    expect(link.closest("ol")?.className).toBe(listBox.closest("ol")?.className);
    expect(link.closest("nav")?.parentElement?.className).toBe(listBox.closest("nav")?.parentElement?.className);
  });
});

describe("breadcrumb", () => {
  it("links back to the list and marks the current page", async () => {
    serve();
    renderApp("/documents/doc-1");

    await screen.findByRole("heading", { level: 1, name: "Invoice 001" });
    const nav = screen.getByRole("navigation", { name: "Breadcrumb" });
    const items = within(nav).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).not.toHaveAttribute("aria-current");
    expect(items[1]).toHaveAttribute("aria-current", "page");
    expect(items[1]).toHaveTextContent("Invoice 001");
    expect(screen.queryByRole("link", { name: /All documents/ })).not.toBeInTheDocument();

    await userEvent.click(within(nav).getByRole("link", { name: "Documents" }));
    expect(await screen.findByText("1 of 1 document needs attention")).toBeInTheDocument();
    const listNav = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(listNav).getByRole("listitem")).toHaveAttribute("aria-current", "page");
  });

  it("truncates a long title and shows it in full in a tooltip", async () => {
    serve({ title: LONG_TITLE });
    renderApp("/documents/doc-1");

    const heading = await screen.findByRole("heading", { level: 1, name: LONG_TITLE });
    expect(heading).toHaveClass("truncate");
    await userEvent.hover(heading);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(LONG_TITLE);
  });
});

describe("upload dialog text", () => {
  it("shows the document name, the next version and a two-sentence description", async () => {
    serve({ title: LONG_TITLE });
    renderApp("/documents/doc-1");
    await userEvent.click(await screen.findByRole("button", { name: "Upload new version" }));

    const dialog = await screen.findByRole("dialog", { name: "Upload new version" });
    const name = within(dialog).getByText(LONG_TITLE);
    expect(name).toHaveClass("font-medium", "truncate");
    expect(within(dialog).getByText("This will become v3")).toHaveClass("text-muted-foreground");
    expect(dialog).toHaveAccessibleDescription(
      `${LONG_TITLE} This will become v3 Values that didn't change keep their review. Changed values come back for review.`,
    );
    await userEvent.hover(name);
    expect((await screen.findAllByText(LONG_TITLE)).length).toBeGreaterThan(1);
  });
});

describe("document header actions", () => {
  it("uploads a new version from the header; it shows as queued, then the page switches when it is extracted", async () => {
    let versions: Versions = [makeVersion(1), makeVersion(2)];
    const server = serve({
      versions: () => versions,
      extra: {
        "POST /documents/doc-1/versions": () => {
          versions = [...versions, makeVersion(3, { status: "queued", attempts: 0 })];
          return { status: 202, body: { documentId: "doc-1", versionId: "ver-3", version: 3, status: "queued" } };
        },
      },
    });
    renderApp("/documents/doc-1");

    await userEvent.click(await screen.findByRole("button", { name: "Upload new version" }));
    const dialog = await screen.findByRole("dialog", { name: "Upload new version" });
    // The same dialog as on the list page, bound to this document.
    expect(within(dialog).getByText("This will become v3")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Upload" })).toBeDisabled();
    await userEvent.upload(within(dialog).getByLabelText("PDF file"), new File(["%PDF"], "invoice.v3.pdf", { type: "application/pdf" }));
    expect(within(dialog).getByText("invoice.v3.pdf")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Upload" })).toBeEnabled();
    await userEvent.click(within(dialog).getByRole("button", { name: "Upload" }));

    expect(await screen.findByText("Uploaded v3. Extraction is queued.")).toBeInTheDocument();
    expect(server.count("POST", "/documents/doc-1/versions")).toBe(1);
    expect(await screen.findByText("v3 is queued for extraction; you are reviewing v2.")).toBeInTheDocument();
    // The banner is page content, not part of the sticky header.
    expect(screen.getByRole("status", { name: "" }).closest("header")).toBeNull();

    // The switcher lists the new version while the page keeps showing v2.
    const switcher = screen.getByRole("combobox", { name: "Version" });
    expect(switcher).toHaveTextContent("v2 · extracted");
    await userEvent.click(switcher);
    expect(await screen.findByRole("option", { name: "v3 · queued" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");

    // When v3 is extracted the page follows it.
    versions = [makeVersion(1), makeVersion(2), makeVersion(3)];
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Version" })).toHaveTextContent("v3 · extracted"), {
      timeout: 5000,
    });
    expect(screen.queryByText(/is queued for extraction/)).not.toBeInTheDocument();
  }, 15000);
});
