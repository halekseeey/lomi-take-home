import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { makeDetail, makeReview, makeValue, makeVersion } from "#src/test/fixtures.ts";
import { mockFetch, renderApp } from "#src/test/render.tsx";

const CARD_HEIGHT = 150;
const CARD_GAP = 200;
const FIRST_CARD_TOP = 100;

let scrollY = 0;

function cardIndex(element: Element): number {
  return Array.from(document.querySelectorAll('[id^="value-"]')).indexOf(element);
}

// jsdom has no layout, so cards get a fake position: one every CARD_GAP pixels, moved by the fake scroll.
beforeEach(() => {
  scrollY = 0;
  Element.prototype.scrollIntoView = function scrollIntoView(this: Element) {
    scrollY = FIRST_CARD_TOP + cardIndex(this) * CARD_GAP;
  };
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const index = this.id.startsWith("value-") ? cardIndex(this) : -1;
    const top = index < 0 ? 0 : FIRST_CARD_TOP + index * CARD_GAP - scrollY;
    const height = index < 0 ? 0 : CARD_HEIGHT;
    return { top, bottom: top + height, height, left: 0, right: 0, width: 0, x: 0, y: top, toJSON: () => ({}) };
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
});

function serve(values: ReturnType<typeof makeValue>[]) {
  const version = makeVersion(1);
  mockFetch({
    "GET /documents/doc-1/versions": () => ({ body: { versions: [version] } }),
    "GET /documents/doc-1": () => ({ body: makeDetail(version, values) }),
  });
}

const pending = (id: string) => makeValue({ id, field: `${id}_item`, value: id });

describe("document header counts", () => {
  it("keeps the header with title, version switcher and counts in a sticky container", async () => {
    serve([pending("first"), makeValue({ id: "gap", field: "missing_item", value: null, gapReason: "Absent" })]);
    renderApp("/documents/doc-1");

    const toReview = await screen.findByRole("button", { name: "1 value to review, go to next" });
    const header = toReview.closest("header");
    expect(header).toHaveClass("sticky", "top-0");
    expect(header).toContainElement(screen.getByRole("heading", { level: 1, name: "Invoice 001" }));
    expect(header).toContainElement(screen.getByRole("combobox", { name: "Version" }));
    expect(header).toContainElement(screen.getByRole("button", { name: "1 gap, go to next" }));
    expect(screen.getByRole("link", { name: "Documents" }).closest("header")).toBe(header);
  });

  it("jumps through the values to review, focusing each card, and wraps after the last", async () => {
    serve([pending("first"), pending("second"), pending("third"), makeValue({ id: "gap", field: "missing_item", value: null })]);
    renderApp("/documents/doc-1");

    const button = await screen.findByRole("button", { name: "3 values to review, go to next" });
    const first = screen.getByRole("article", { name: "First item" });
    const second = screen.getByRole("article", { name: "Second item" });
    const third = screen.getByRole("article", { name: "Third item" });

    await userEvent.click(button);
    expect(first).toHaveFocus();
    expect(first).toHaveClass("ring-attention-edge");
    await userEvent.click(button);
    expect(second).toHaveFocus();
    expect(first).not.toHaveClass("ring-attention-edge");
    await userEvent.click(button);
    expect(third).toHaveFocus();
    await userEvent.click(button);
    expect(first).toHaveFocus();

    // The ring fades out on its own.
    await waitFor(() => expect(first).not.toHaveClass("ring-attention-edge"), { timeout: 3000 });
  });

  it("jumps to the gap card from the gaps count", async () => {
    serve([pending("first"), makeValue({ id: "gap", field: "missing_item", value: null, gapReason: "Absent" })]);
    renderApp("/documents/doc-1");

    await userEvent.click(await screen.findByRole("button", { name: "1 gap, go to next" }));
    const gap = screen.getByRole("article", { name: "Missing item" });
    expect(gap).toHaveFocus();
    expect(gap).toHaveClass("ring-error-edge");
  });

  it("shows counts at zero as plain text, not buttons", async () => {
    serve([
      pending("first"),
      makeValue({
        id: "done",
        field: "done_item",
        value: "x",
        reviewState: "approved",
        review: makeReview(),
      }),
    ]);
    renderApp("/documents/doc-1");

    await screen.findByRole("button", { name: "1 value to review, go to next" });
    expect(screen.queryByRole("button", { name: /gap/ })).not.toBeInTheDocument();
  });

  it("shows no count buttons when everything is reviewed", async () => {
    serve([makeValue({ id: "done", field: "done_item", value: "x", reviewState: "approved", review: makeReview() })]);
    renderApp("/documents/doc-1");

    expect(await screen.findByText("All reviewed")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /go to next/ })).not.toBeInTheDocument();
  });
});
