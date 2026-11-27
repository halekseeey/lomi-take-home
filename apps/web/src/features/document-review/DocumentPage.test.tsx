import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { makeDetail, makeReview, makeValue, makeVersion } from "#src/test/fixtures.ts";
import { mockFetch, renderApp } from "#src/test/render.tsx";

const TEXT_V2 = "Invoice INV-1\nDue Date:\n   2025-11-13\nTotal Due: $6,126.45";

const values = [
  makeValue({
    id: "val-due",
    field: "due_date",
    fieldType: "date",
    value: "2025-11-13",
    evidence: "Due Date: 2025-11-13",
    carry: "changed",
    previous: {
      id: "prev-due",
      value: "2025-10-14",
      effectiveValue: "2025-10-14",
      review: makeReview({ action: "approve", note: "Matches the purchase order" }),
    },
  }),
  makeValue({ id: "val-gap", field: "median_household_income", value: null, gapReason: "Not stated in the report" }),
  makeValue({
    id: "val-number",
    field: "invoice_number",
    value: "INV-1",
    carry: "unchanged",
    reviewState: "carried_over",
    review: makeReview({ id: "review-carried", carriedFromReviewId: "review-old" }),
  }),
  makeValue({
    id: "val-vendor",
    field: "vendor_name",
    value: "Meridian",
    reviewState: "approved",
    review: makeReview({ id: "review-vendor" }),
  }),
  makeValue({
    id: "val-total",
    field: "total_amount",
    fieldType: "money",
    value: "6126.45",
    effectiveValue: "6126.54",
    evidence: "Total Due: $6,126.45",
    reviewState: "corrected",
    review: makeReview({ id: "review-total", action: "correct", correctedValue: "6126.54", note: "Digits swapped" }),
  }),
];

interface ServerState {
  versions: ReturnType<typeof makeVersion>[];
  detailFor: (version: number) => ReturnType<typeof makeDetail>;
}

function serveDocument(state: ServerState, extra: Parameters<typeof mockFetch>[0] = {}) {
  return mockFetch({
    "GET /documents/doc-1/versions": () => ({ body: { versions: state.versions } }),
    "GET /documents/doc-1": ({ url }) => ({ body: state.detailFor(Number(url.searchParams.get("version"))) }),
    "GET /documents/doc-1/versions/1/text": () => ({ body: { version: 1, text: "Old text" } }),
    "GET /documents/doc-1/versions/2/text": () => ({ body: { version: 2, text: TEXT_V2 } }),
    ...extra,
  });
}

const twoVersions: ServerState = {
  versions: [makeVersion(1), makeVersion(2)],
  detailFor: (version) => makeDetail(makeVersion(version), values, version === 2 ? 1 : null),
};

describe("document review page", () => {
  it("renders one flat list: gaps, then pending values, then done, each with its state as text", async () => {
    serveDocument(twoVersions);
    renderApp("/documents/doc-1");

    await screen.findByRole("article", { name: "Due date" });
    const cards = screen.getAllByRole("article");
    expect(cards.map((card) => card.getAttribute("aria-labelledby")).length).toBe(5);
    expect(cards.map((card) => within(card).getByRole("heading", { level: 3 }).textContent)).toEqual([
      "Median household income",
      "Due date",
      "Invoice number",
      "Vendor name",
      "Total amount",
    ]);

    const states: Record<string, string> = {
      "Median household income": "Gap",
      "Due date": "Needs review",
      "Invoice number": "Carried over from v1",
      "Vendor name": "Approved",
      "Total amount": "Corrected",
    };
    for (const [name, text] of Object.entries(states)) {
      expect(within(screen.getByRole("article", { name })).getByText(text)).toBeInTheDocument();
    }

    // No section headings and no collapsible Done: the header counts are the only summary.
    expect(screen.queryByRole("heading", { name: /needs review|gaps|done/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /needs review|gaps|done/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Done/ })).not.toBeInTheDocument();

    // The reason for a gap and the corrected value are visible without opening anything.
    expect(screen.getByText("Reason: Not stated in the report")).toBeInTheDocument();
    const corrected = screen.getByRole("article", { name: "Total amount" });
    expect(within(corrected).getByText("6126.54")).toBeInTheDocument();
    expect(within(corrected).getByText("6126.45")).toHaveClass("line-through");
    expect(within(corrected).getByText("Note: Digits swapped")).toBeInTheDocument();
  });

  it("draws a coloured stripe per state as an inner element of the card", async () => {
    serveDocument(twoVersions);
    renderApp("/documents/doc-1");

    const stripe = async (name: string) =>
      (await screen.findByRole("article", { name })).querySelector('[data-slot="state-stripe"]');
    expect(await stripe("Median household income")).toHaveClass("bg-error-edge");
    expect(await stripe("Due date")).toHaveClass("bg-attention-edge");
    expect(await stripe("Vendor name")).toHaveClass("bg-done-edge");
    expect(await stripe("Invoice number")).toHaveClass("bg-done-edge");
  });

  it("shows the previous value and its review beside a changed value", async () => {
    serveDocument(twoVersions);
    renderApp("/documents/doc-1");

    const card = await screen.findByRole("article", { name: "Due date" });
    expect(within(card).getByText("changed since v1")).toBeInTheDocument();
    expect(within(card).getByText("2025-10-14")).toHaveClass("line-through");
    expect(within(card).getByText(/Approved · Note: Matches the purchase order/)).toBeInTheDocument();
    expect(within(card).getByText("2025-11-13")).not.toHaveClass("line-through");
    expect(within(card).getByText("Due Date: 2025-11-13")).toBeInTheDocument();
  });

  it("marks a carried-over value with the version it came from", async () => {
    serveDocument(twoVersions);
    renderApp("/documents/doc-1");

    const card = await screen.findByRole("article", { name: "Invoice number" });
    expect(within(card).getByText("Carried over from v1")).toBeInTheDocument();
  });

  it("makes the whole quote block one button with a visible label, and no tooltip or icon", async () => {
    serveDocument(twoVersions);
    renderApp("/documents/doc-1");

    const card = await screen.findByRole("article", { name: "Due date" });
    const button = within(card).getByRole("button", { name: /^Show in document/ });
    expect(button).toHaveAccessibleName("Show in document: Due Date: 2025-11-13");
    expect(button.tagName).toBe("BUTTON");
    expect(button).toHaveAttribute("type", "button");
    expect(within(card).getAllByRole("button", { name: /Show in document/ })).toHaveLength(1);
    expect(button).toHaveClass("hover:bg-accent", "focus-visible:ring-2");

    // The visible label sits on the right: small, muted, medium weight, primary on hover and focus.
    const label = within(button).getByText("Show in document");
    expect(label).toHaveClass("order-2", "text-xs", "font-medium", "text-muted-foreground", "group-hover:text-primary", "group-focus-visible:text-primary");
    expect(button).toHaveClass("items-center");
    expect(within(button).getByText("Due Date: 2025-11-13")).toHaveClass("order-1", "min-w-0", "flex-1");
    expect(button.querySelector("svg")).toBeNull();

    act(() => button.focus());
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("opens a dialog with the quote marked, even across a line break", async () => {
    serveDocument(twoVersions);
    renderApp("/documents/doc-1");

    const card = await screen.findByRole("article", { name: "Due date" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await userEvent.click(within(card).getByRole("button", { name: /^Show in document/ }));

    const dialog = await screen.findByRole("dialog", { name: "due_date · 2025-11-13 · v2" });
    expect(dialog).toHaveAccessibleDescription(/quoted evidence is highlighted/);
    const mark = await within(dialog).findByLabelText("quoted evidence");
    expect(mark.tagName).toBe("MARK");
    expect(mark.textContent).toBe("Due Date:\n   2025-11-13");
    expect(within(dialog).getByRole("button", { name: "Close" })).toBeInTheDocument();
  });

  it("says so in the dialog when the quote is not in the text", async () => {
    serveDocument(twoVersions, {
      "GET /documents/doc-1/versions/2/text": () => ({ body: { version: 2, text: "Something else entirely" } }),
    });
    renderApp("/documents/doc-1");

    const card = await screen.findByRole("article", { name: "Due date" });
    await userEvent.click(within(card).getByRole("button", { name: /^Show in document/ }));

    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(dialog).toHaveAccessibleDescription("The quote could not be found in the text of v2."));
    expect(within(dialog).queryByLabelText("quoted evidence")).not.toBeInTheDocument();
  });

  it("opens the dialog with the quote marked when the quote text itself is clicked, and focus returns on close", async () => {
    serveDocument(twoVersions);
    renderApp("/documents/doc-1");

    const card = await screen.findByRole("article", { name: "Due date" });
    const button = within(card).getByRole("button", { name: /^Show in document/ });
    await userEvent.click(within(card).getByText("Due Date: 2025-11-13", { selector: "span" }));

    const dialog = await screen.findByRole("dialog", { name: "due_date · 2025-11-13 · v2" });
    expect((await within(dialog).findByLabelText("quoted evidence")).tagName).toBe("MARK");

    await userEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(button).toHaveFocus();
  });

  it("closes on Esc and returns focus to the icon button", async () => {
    serveDocument(twoVersions);
    renderApp("/documents/doc-1");

    const card = await screen.findByRole("article", { name: "Due date" });
    const button = within(card).getByRole("button", { name: /^Show in document/ });
    await userEvent.click(button);
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(dialog).toContainElement(document.activeElement as HTMLElement));

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(button).toHaveFocus();
  });

  it("gives gap cards no Show in document button", async () => {
    serveDocument(twoVersions);
    renderApp("/documents/doc-1");

    const gap = await screen.findByRole("article", { name: "Median household income" });
    expect(within(gap).queryByRole("button", { name: /^Show in document/ })).not.toBeInTheDocument();
  });

  it("offers no review actions on an older version and says why", async () => {
    serveDocument(twoVersions);
    renderApp("/documents/doc-1?v=1");

    const note = await screen.findByText(/v1 is read-only: only v2, the latest extracted version, can be reviewed/);
    expect(note).toBeInTheDocument();
    await screen.findByRole("article", { name: "Due date" });
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Correct" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Enter value" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Confirm missing" })).not.toBeInTheDocument();
  });

  it("offers review actions on the latest extracted version", async () => {
    serveDocument(twoVersions);
    renderApp("/documents/doc-1");

    const card = await screen.findByRole("article", { name: "Due date" });
    expect(within(card).getByRole("button", { name: "Approve" })).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Correct" })).toBeInTheDocument();
    const gap = screen.getByRole("article", { name: "Median household income" });
    expect(within(gap).getByRole("button", { name: "Confirm missing" })).toBeInTheDocument();
    expect(within(gap).getByRole("button", { name: "Enter value" })).toBeInTheDocument();
  });

  it("keeps reviewing the extracted version and shows a banner while a newer one extracts", async () => {
    serveDocument({
      versions: [makeVersion(1), makeVersion(2, { status: "extracting", attempts: 2 })],
      detailFor: (version) => makeDetail(makeVersion(version), values),
    });
    renderApp("/documents/doc-1");

    expect(await screen.findByText("v2 is being extracted; you are reviewing v1.")).toBeInTheDocument();
    const card = await screen.findByRole("article", { name: "Due date" });
    expect(within(card).getByRole("button", { name: "Approve" })).toBeInTheDocument();
  });

  it("shows a spinner on a pending button and ignores a second click", async () => {
    const server = serveDocument(twoVersions, {
      // Never answers, so the button stays pending.
      "POST /values/val-due/review": () => new Promise(() => undefined),
    });
    renderApp("/documents/doc-1");

    const card = await screen.findByRole("article", { name: "Due date" });
    const approve = within(card).getByRole("button", { name: "Approve" });
    await userEvent.click(approve);

    expect(approve).toHaveAttribute("aria-busy", "true");
    expect(approve.querySelector('[data-slot="spinner"]')).not.toBeNull();
    await userEvent.click(approve);
    expect(server.count("POST", "/values/val-due/review")).toBe(1);
  });

  it("shows a 409 inline on the card", async () => {
    serveDocument(twoVersions, {
      "POST /values/val-due/review": () => ({
        status: 409,
        body: { error: "conflict", message: "A newer version has been extracted. Review that one instead." },
      }),
    });
    renderApp("/documents/doc-1");

    const card = await screen.findByRole("article", { name: "Due date" });
    await userEvent.click(within(card).getByRole("button", { name: "Approve" }));
    expect(await within(card).findByRole("alert")).toHaveTextContent(
      "A newer version has been extracted. Review that one instead.",
    );
  });

  it("sends a correction with its value and note", async () => {
    const server = serveDocument(twoVersions, {
      "POST /values/val-due/review": ({ body }) => ({
        body: {
          valueId: "val-due",
          reviewState: "corrected",
          review: makeReview({ action: "correct", correctedValue: "2025-11-14", note: (body as { note?: string }).note ?? null }),
        },
      }),
    });
    renderApp("/documents/doc-1");

    const card = await screen.findByRole("article", { name: "Due date" });
    await userEvent.click(within(card).getByRole("button", { name: "Correct" }));
    const input = within(card).getByLabelText("Value");
    await userEvent.clear(input);
    await userEvent.type(input, "2025-11-14");
    await userEvent.type(within(card).getByLabelText("Note (optional)"), "Per email");
    await userEvent.click(within(card).getByRole("button", { name: "Save correction" }));

    await screen.findByText("Due date corrected");
    const post = server.calls.find((call) => call.method === "POST");
    expect(post?.body).toEqual({ action: "correct", value: "2025-11-14", note: "Per email" });
  });

  describe("after a review", () => {
    const base = [
      makeValue({ id: "a", field: "first_item", value: "1" }),
      makeValue({ id: "b", field: "second_item", value: "2" }),
      makeValue({ id: "g", field: "missing_item", value: null, gapReason: "Absent" }),
      makeValue({ id: "d", field: "done_item", value: "4", reviewState: "approved", review: makeReview({ id: "r-d" }) }),
    ];

    function serveStateful() {
      const approved = new Set<string>();
      const version = makeVersion(1);
      return mockFetch({
        "GET /documents/doc-1/versions": () => ({ body: { versions: [version] } }),
        "GET /documents/doc-1": () => ({
          body: makeDetail(
            version,
            base.map((v) =>
              approved.has(v.id) ? { ...v, reviewState: "approved" as const, review: makeReview({ id: `r-${v.id}` }) } : v,
            ),
          ),
        }),
        "GET /documents/doc-1/versions/1/text": () => ({ body: { version: 1, text: "text" } }),
        ...Object.fromEntries(
          base.map((v) => [
            `POST /values/${v.id}/review`,
            () => {
              approved.add(v.id);
              return { body: { valueId: v.id, reviewState: "approved", review: makeReview({ id: `r-${v.id}` }) } };
            },
          ]),
        ),
      });
    }

    const names = () => screen.getAllByRole("article").map((card) => within(card).getByRole("heading", { level: 3 }).textContent);

    it("moves an approved card into the done group and focuses the next card that needs attention", async () => {
      serveStateful();
      renderApp("/documents/doc-1");

      // Gaps first, then pending, then done.
      await screen.findByRole("article", { name: "First item" });
      expect(names()).toEqual(["Missing item", "First item", "Second item", "Done item"]);

      const first = screen.getByRole("article", { name: "First item" });
      await userEvent.click(within(first).getByRole("button", { name: "Approve" }));

      await waitFor(() => expect(names()).toEqual(["Missing item", "Second item", "First item", "Done item"]));
      expect(within(screen.getByRole("article", { name: "First item" })).getByText("Approved")).toBeInTheDocument();
      expect(screen.getByRole("article", { name: "Second item" })).toHaveFocus();
    });

    it("focuses the next gap or pending card after confirming a gap missing", async () => {
      serveStateful();
      renderApp("/documents/doc-1");

      const gap = await screen.findByRole("article", { name: "Missing item" });
      await userEvent.click(within(gap).getByRole("button", { name: "Confirm missing" }));
      await waitFor(() => expect(names()[0]).toBe("First item"));
      expect(screen.getByRole("article", { name: "First item" })).toHaveFocus();
    });

    it("moves focus to the header counts when nothing is left to review", async () => {
      serveStateful();
      renderApp("/documents/doc-1");

      for (const name of ["Missing item", "First item", "Second item"]) {
        const card = await screen.findByRole("article", { name });
        await userEvent.click(within(card).getByRole("button", { name: name === "Missing item" ? "Confirm missing" : "Approve" }));
        await waitFor(() =>
          expect(screen.getByRole("article", { name }).querySelector('[data-slot="state-stripe"]')).toHaveClass("bg-done-edge"),
        );
      }
      expect(document.activeElement?.id).toBe("progress-counts");
    });
  });

  it("colours cards and header counts by the same rule as the list rows", async () => {
    serveDocument(twoVersions);
    renderApp("/documents/doc-1");

    await screen.findByRole("article", { name: "Due date" });
    const tone = (name: string) =>
      screen.getByRole("article", { name }).querySelector('[data-slot="state-stripe"]')?.getAttribute("data-tone");
    expect(tone("Median household income")).toBe("error");
    expect(tone("Due date")).toBe("attention");
    for (const name of ["Invoice number", "Vendor name", "Total amount"]) expect(tone(name)).toBe("done");

    // The header counts use the same hues: gaps red, values to review amber.
    expect(screen.getByRole("button", { name: /1 gap, go to next/ })).toHaveClass("text-error-text");
    expect(screen.getByRole("button", { name: /1 value to review/ })).toHaveClass("text-attention-text");
  });

  it("deletes the document from the header after confirmation and returns to the list", async () => {
    const server = serveDocument(twoVersions, {
      "DELETE /documents/doc-1": () => ({ status: 204, body: null }),
      "GET /documents": () => ({ body: { documents: [] } }),
    });
    renderApp("/documents/doc-1");

    await userEvent.click(await screen.findByRole("button", { name: "Delete Invoice 001" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Delete Invoice 001?" });
    expect(server.count("DELETE", "/documents/doc-1")).toBe(0);
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete document" }));

    expect(await screen.findByRole("heading", { name: "Documents" })).toBeInTheDocument();
    expect(await screen.findByText("Deleted Invoice 001")).toBeInTheDocument();
    expect(server.count("DELETE", "/documents/doc-1")).toBe(1);
    // The deleted document's own queries are not refetched (they would answer 404).
    expect(server.count("GET", "/documents/doc-1/versions")).toBe(1);
  });
});

describe("correction form", () => {
  async function openCard() {
    serveDocument(twoVersions);
    renderApp("/documents/doc-1");
    const card = await screen.findByRole("article", { name: "Due date" });
    const button = within(card).getByRole("button", { name: "Correct" });
    return { card, button };
  }

  it("opens with focus on the value field", async () => {
    const { card, button } = await openCard();
    expect(within(card).queryByLabelText("Value")).not.toBeInTheDocument();

    await userEvent.click(button);

    expect(within(card).getByLabelText("Value")).toHaveFocus();
    expect(button).toHaveAttribute("aria-expanded", "true");
  });

  it("closes with Cancel and returns focus to the Correct button", async () => {
    const { card, button } = await openCard();
    await userEvent.click(button);
    await userEvent.click(within(card).getByRole("button", { name: "Cancel" }));

    expect(button).toHaveFocus();
    expect(button).toHaveAttribute("aria-expanded", "false");
    await waitFor(() => expect(within(card).queryByLabelText("Value")).not.toBeInTheDocument());
  });

  it("closes with Esc and returns focus to the Correct button", async () => {
    const { card, button } = await openCard();
    await userEvent.click(button);
    expect(within(card).getByLabelText("Value")).toHaveFocus();

    await userEvent.keyboard("{Escape}");

    expect(button).toHaveFocus();
    await waitFor(() => expect(within(card).queryByLabelText("Value")).not.toBeInTheDocument());
  });

  it("shows an empty-value error inside the card through the same expanding part", async () => {
    const { card, button } = await openCard();
    await userEvent.click(button);
    await userEvent.clear(within(card).getByLabelText("Value"));
    await userEvent.click(within(card).getByRole("button", { name: "Save correction" }));

    expect(await within(card).findByRole("alert")).toHaveTextContent("Enter a value, or cancel.");
    expect(within(card).getByRole("alert").closest("[style]")).not.toBeNull();
  });

  describe("when the typed value equals the extracted one", () => {
    const HINT = "Same as the extracted value. It will be saved as approved.";

    it("shows a hint and an Approve label, and Approve with note once a note is typed", async () => {
      const { card, button } = await openCard();
      await userEvent.click(button);
      const field = within(card).getByLabelText("Value");

      // The form opens with the extracted value in it.
      expect(within(card).getByText(HINT)).toBeInTheDocument();
      expect(within(card).getAllByRole("button", { name: "Approve" })).toHaveLength(2);

      await userEvent.clear(field);
      await userEvent.type(field, "2025-11-14");
      await waitFor(() => expect(within(card).queryByText(HINT)).not.toBeInTheDocument());
      expect(within(card).getByRole("button", { name: "Save correction" })).toBeInTheDocument();

      // Equal again, even with spaces around it.
      await userEvent.clear(field);
      await userEvent.type(field, " 2025-11-13 ");
      expect(await within(card).findByText(HINT)).toBeInTheDocument();
      expect(within(card).getAllByRole("button", { name: "Approve" })).toHaveLength(2);

      await userEvent.type(within(card).getByLabelText("Note (optional)"), "checked");
      expect(within(card).getByRole("button", { name: "Approve with note" })).toBeInTheDocument();
      expect(within(card).getByRole("button", { name: "Approve with note" })).toHaveAttribute("type", "submit");
    });

    it("sends the form as a correction and reports the approval the API saved", async () => {
      const server = serveDocument(twoVersions, {
        "POST /values/val-due/review": () => ({
          body: {
            valueId: "val-due",
            reviewState: "approved",
            review: makeReview({ action: "approve", note: "checked" }),
          },
        }),
      });
      renderApp("/documents/doc-1");
      const card = await screen.findByRole("article", { name: "Due date" });
      await userEvent.click(within(card).getByRole("button", { name: "Correct" }));
      await userEvent.type(within(card).getByLabelText("Note (optional)"), "checked");
      await userEvent.click(within(card).getByRole("button", { name: "Approve with note" }));

      expect(await screen.findByText("Due date approved")).toBeInTheDocument();
      // The rule lives in the API: the UI still sends a correction.
      expect(server.calls.find((call) => call.method === "POST")?.body).toEqual({
        action: "correct",
        value: "2025-11-13",
        note: "checked",
      });
    });

    it("shows no hint for a gap, where any typed value is a correction", async () => {
      serveDocument(twoVersions);
      renderApp("/documents/doc-1");
      const gap = await screen.findByRole("article", { name: "Median household income" });
      await userEvent.click(within(gap).getByRole("button", { name: "Enter value" }));
      await userEvent.type(within(gap).getByLabelText("Value"), "50000");
      expect(within(gap).queryByText(HINT)).not.toBeInTheDocument();
      expect(within(gap).getByRole("button", { name: "Save correction" })).toBeInTheDocument();
    });
  });
});

describe("approved card with a note", () => {
  it("shows the note", async () => {
    const version = makeVersion(1);
    serveDocument({
      versions: [version],
      detailFor: () =>
        makeDetail(version, [
          makeValue({
            id: "val-vendor",
            field: "vendor_name",
            value: "Meridian",
            reviewState: "approved",
            review: makeReview({ action: "approve", note: "Checked against the contract" }),
          }),
        ]),
    });
    renderApp("/documents/doc-1");
    const card = await screen.findByRole("article", { name: "Vendor name" });
    expect(within(card).getByText("Note: Checked against the contract")).toBeInTheDocument();
  });
});

describe("correction format", () => {
  it("shows the format hint, flags an invalid value as the user types and blocks submit", async () => {
    const server = serveDocument(twoVersions);
    renderApp("/documents/doc-1");
    const card = await screen.findByRole("article", { name: "Due date" });
    await userEvent.click(within(card).getByRole("button", { name: "Correct" }));

    const field = within(card).getByLabelText("Value");
    expect(within(card).getByText("Format: YYYY-MM-DD")).toBeInTheDocument();
    // The static format line and the message slot both describe the field.
    expect(field).toHaveAccessibleDescription(/^Format: YYYY-MM-DD/);

    await userEvent.clear(field);
    await userEvent.type(field, "2025-11-1300");
    const slot = card.querySelector('[data-slot="form-message"]') as HTMLElement;
    await waitFor(() => expect(slot).toHaveTextContent("Use the format YYYY-MM-DD"));
    expect(field).toHaveAttribute("aria-invalid", "true");
    const save = within(card).getByRole("button", { name: "Save correction" });
    expect(save).toBeDisabled();

    // Enter in the field cannot submit it either.
    await userEvent.type(field, "{Enter}");
    expect(server.calls.filter((call) => call.method === "POST")).toHaveLength(0);

    // A valid value clears the error and enables the button.
    await userEvent.clear(field);
    await userEvent.type(field, "2025-11-14");
    await waitFor(() => expect(slot).not.toHaveTextContent("Use the format"));
    expect(field).not.toHaveAttribute("aria-invalid");
    expect(save).toBeEnabled();
  });

  it("hints the format of money and flags too many decimals", async () => {
    serveDocument(twoVersions);
    renderApp("/documents/doc-1");
    const card = await screen.findByRole("article", { name: "Total amount" });
    await userEvent.click(within(card).getByRole("button", { name: "Correct" }));
    expect(within(card).getByText(/Format: plain decimal like 5230.29/)).toBeInTheDocument();

    const field = within(card).getByLabelText("Value");
    await userEvent.clear(field);
    await userEvent.type(field, "6126.4599");
    const slot = card.querySelector('[data-slot="form-message"]') as HTMLElement;
    await waitFor(() => expect(slot).toHaveTextContent("Use a plain decimal like 5230.29"));
    expect(within(card).getByRole("button", { name: "Save correction" })).toBeDisabled();
  });

  it("shows no format hint for plain text fields", async () => {
    serveDocument(twoVersions);
    renderApp("/documents/doc-1");
    const card = await screen.findByRole("article", { name: "Vendor name" });
    await userEvent.click(within(card).getByRole("button", { name: "Correct" }));
    expect(within(card).queryByText(/^Format:/)).not.toBeInTheDocument();
    const field = within(card).getByLabelText("Value");
    await userEvent.clear(field);
    await userEvent.type(field, "Anything, even $5 and 50%");
    expect(card.querySelector('[data-slot="form-message"]')).toBeEmptyDOMElement();
    expect(within(card).getByRole("button", { name: "Save correction" })).toBeEnabled();
  });
});

describe("form message slot", () => {
  it("keeps one fixed-height, polite live slot while the message switches between the hint and an error", async () => {
    serveDocument(twoVersions);
    renderApp("/documents/doc-1");
    const card = await screen.findByRole("article", { name: "Due date" });
    await userEvent.click(within(card).getByRole("button", { name: "Correct" }));

    const slot = card.querySelector('[data-slot="form-message"]') as HTMLElement;
    const field = within(card).getByLabelText("Value");
    const form = field.closest("form") as HTMLElement;
    expect(slot).toHaveAttribute("aria-live", "polite");
    expect(slot.className).toMatch(/(^|\s)min-h-\d/);
    // The format hint is its own static line, outside the slot.
    expect(slot).not.toContainElement(within(card).getByText("Format: YYYY-MM-DD"));

    const snapshot = () => ({
      slot: slot.className,
      sameSlot: card.querySelector('[data-slot="form-message"]') === slot,
      children: Array.from(form.children).length,
    });

    // Same value: the hint. Opening the form with the extracted value puts it in the slot.
    expect(slot).toHaveTextContent("Same as the extracted value. It will be saved as approved.");
    expect(slot.firstElementChild).toHaveClass("line-clamp-2");
    const withHint = snapshot();

    // Invalid value: the error replaces it in the same slot.
    await userEvent.clear(field);
    await userEvent.type(field, "2025-11-1300");
    await waitFor(() => expect(slot).toHaveTextContent("Use the format YYYY-MM-DD"));
    expect(slot).not.toHaveTextContent("Same as the extracted value");
    expect(snapshot()).toEqual(withHint);

    // Different valid value: the slot is empty, and still there with the same height class.
    await userEvent.clear(field);
    await userEvent.type(field, "2025-11-14");
    await waitFor(() => expect(slot).toBeEmptyDOMElement());
    expect(snapshot()).toEqual(withHint);
  });
});

describe("collapsing blocks", () => {
  it("carry their own spacing inside and are not spaced by the parent's gap", async () => {
    serveDocument(twoVersions);
    renderApp("/documents/doc-1");
    const card = await screen.findByRole("article", { name: "Due date" });
    await userEvent.click(within(card).getByRole("button", { name: "Correct" }));

    const form = within(card).getByLabelText("Value").closest("form") as HTMLElement;
    const wrapper = form.parentElement?.parentElement as HTMLElement;
    expect(wrapper).toHaveClass("overflow-hidden");
    expect(wrapper.className).not.toMatch(/(^|\s)(m[tby]?|space-y|gap)-/);
    expect(wrapper.firstElementChild).toHaveClass("pt-2");
    // The column that holds it has no gap.
    expect(wrapper.parentElement?.className).not.toMatch(/(^|\s)gap-/);
  });
});
