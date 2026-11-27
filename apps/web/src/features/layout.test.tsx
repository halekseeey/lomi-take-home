import { act, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { makeDetail, makeValue, makeVersion } from "#src/test/fixtures.ts";
import { mockFetch, renderApp } from "#src/test/render.tsx";

type ObserverCallback = (entries: { isIntersecting: boolean }[]) => void;

/** Replaces IntersectionObserver so a test decides when the sentinel leaves the viewport. */
function stubIntersectionObserver() {
  const observers: { callback: ObserverCallback; target: Element | null }[] = [];
  class FakeObserver {
    private readonly entry: { callback: ObserverCallback; target: Element | null };
    constructor(callback: ObserverCallback) {
      this.entry = { callback, target: null };
      observers.push(this.entry);
    }
    observe(target: Element) {
      this.entry.target = target;
    }
    disconnect() {
      this.entry.target = null;
    }
    unobserve() {}
    takeRecords() {
      return [];
    }
  }
  vi.stubGlobal("IntersectionObserver", FakeObserver);
  return {
    setSentinelVisible(visible: boolean) {
      act(() => {
        for (const observer of observers) {
          if (observer.target?.getAttribute("data-slot") === "page-header-sentinel") {
            observer.callback([{ isIntersecting: visible }]);
          }
        }
      });
    },
  };
}

const version = makeVersion(1);

function serveBoth() {
  mockFetch({
    "GET /documents": () => ({
      body: {
        documents: [
          {
            id: "doc-1",
            type: "invoice",
            title: "Invoice 001",
            latestVersion: version,
            progress: { pending: 1, approved: 0, corrected: 0, carriedOver: 0, gaps: 0 },
          },
        ],
      },
    }),
    "GET /documents/doc-1/versions": () => ({ body: { versions: [version] } }),
    "GET /documents/doc-1": () => ({ body: makeDetail(version, [makeValue({ id: "val", field: "total", value: "1" })]) }),
  });
}

afterEach(() => vi.restoreAllMocks());

const SHARED_CONTAINER_CLASSES = ["w-full", "px-4", "lg:mx-auto", "lg:max-w-5xl"];
// Anything that would offset the header from the viewport edges or round it.
const OFFSET_OR_ROUNDING = /(^|\s)(-?m[trblxy]?-|top-[1-9]|left-|right-|inset-|rounded)/;

function expectFullWidthHeader(header: HTMLElement) {
  expect(header).toHaveClass("sticky", "top-0", "w-full", "border-b", "bg-background/80", "backdrop-blur-md");
  expect(header.getAttribute("class")).not.toMatch(OFFSET_OR_ROUNDING);
  // The bar is a direct child of the layout, so it spans the viewport; only its content is constrained.
  expect(header.parentElement?.tagName).toBe("MAIN");
  const content = header.querySelector('[data-slot="page-container"]');
  expect(content).toHaveClass(...SHARED_CONTAINER_CLASSES);
}

describe("shared page layout", () => {
  it("renders the list page in the shared container, with a full-width header and no app bar", async () => {
    serveBoth();
    renderApp("/");

    const heading = await screen.findByRole("heading", { level: 1, name: "Documents" });
    const header = heading.closest("header") as HTMLElement;
    expectFullWidthHeader(header);
    const row = await screen.findByText("Invoice 001");
    const body = row.closest('[data-slot="page-container"]');
    expect(body).toHaveClass(...SHARED_CONTAINER_CLASSES);
    expect(header).not.toContainElement(row);
    expect(document.querySelectorAll('[data-slot="page-container"]')).toHaveLength(2);
    expect(screen.queryByText("Lomi review")).not.toBeInTheDocument();
    expect(document.querySelectorAll("header")).toHaveLength(1);
    expect(within(header).getByRole("button", { name: "Upload document" })).toBeInTheDocument();
    expect(within(header).getByText("1 of 1 document needs attention")).toBeInTheDocument();
  });

  it("renders the document page in the same container, with its own full-width header only", async () => {
    serveBoth();
    renderApp("/documents/doc-1");

    const heading = await screen.findByRole("heading", { level: 1, name: "Invoice 001" });
    const header = heading.closest("header") as HTMLElement;
    expectFullWidthHeader(header);
    const card = await screen.findByRole("article", { name: "Total" });
    expect(card.closest('[data-slot="page-container"]')).toHaveClass(...SHARED_CONTAINER_CLASSES);
    expect(document.querySelectorAll('[data-slot="page-container"]')).toHaveLength(2);
    expect(screen.queryByText("Lomi review")).not.toBeInTheDocument();
    expect(document.querySelectorAll("header")).toHaveLength(1);
    expect(within(header).getByRole("navigation", { name: "Breadcrumb" })).toBeInTheDocument();
    expect(within(header).getByRole("combobox", { name: "Version" })).toBeInTheDocument();
    expect(within(header).getByRole("button", { name: "1 value to review, go to next" })).toBeInTheDocument();
  });

  it("gives no page its own width", async () => {
    serveBoth();
    const { container } = renderApp("/");
    await screen.findByText("Invoice 001");
    const widths = Array.from(container.querySelectorAll("[class]")).filter(
      (el) => /\bmax-w-(?!none)/.test(el.getAttribute("class") ?? "") && el.getAttribute("data-slot") !== "page-container",
    );
    expect(widths).toEqual([]);
  });
});

describe("sticky page header", () => {
  it.each([
    ["list page", "/", "Documents"],
    ["document page", "/documents/doc-1", "Invoice 001"],
  ])("gets its scrolled state when the sentinel leaves the viewport on the %s", async (_name, path, title) => {
    const observer = stubIntersectionObserver();
    serveBoth();
    renderApp(path);

    const header = (await screen.findByRole("heading", { level: 1, name: title })).closest("header") as HTMLElement;
    expect(header).toHaveAttribute("data-scrolled", "false");
    expect(header).toHaveClass("shadow-none");

    observer.setSentinelVisible(false);
    expect(header).toHaveAttribute("data-scrolled", "true");
    expect(header).toHaveClass("shadow-lg");

    observer.setSentinelVisible(true);
    expect(header).toHaveAttribute("data-scrolled", "false");
  });
});
