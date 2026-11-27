import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FilePicker } from "./FilePicker.tsx";

function Harness() {
  const [file, setFile] = useState<File | null>(null);
  return (
    <>
      <FilePicker file={file} onChange={setFile} />
      <button type="button" disabled={!file}>
        Upload
      </button>
    </>
  );
}

const pdf = (name = "lease.pdf", bytes = 2048) => new File([new Uint8Array(bytes)], name, { type: "application/pdf" });
const box = () => document.querySelector('[data-slot="file-picker-box"]') as HTMLElement;
const drop = (file: File) => fireEvent.drop(box(), { dataTransfer: { files: [file] } });

afterEach(() => vi.restoreAllMocks());

describe("FilePicker", () => {
  it("starts as a drop zone with the instructions and a hidden input", () => {
    render(<Harness />);
    expect(box().tagName).toBe("LABEL");
    expect(box()).toHaveClass("border-dashed");
    expect(screen.getByText("Choose a PDF or drop it here")).toBeInTheDocument();
    expect(screen.getByText("PDF up to 10 MB")).toBeInTheDocument();
    const input = screen.getByLabelText("PDF file");
    expect(input).toHaveAttribute("accept", "application/pdf");
    expect(input).toHaveClass("sr-only");
    expect(screen.getByRole("button", { name: "Upload" })).toBeDisabled();
  });

  it("shows the name and size after a pick, with a Change button, and enables the upload", async () => {
    render(<Harness />);
    await userEvent.upload(screen.getByLabelText("PDF file"), pdf("lease.pdf", 2048));

    expect(screen.getByText("lease.pdf")).toBeInTheDocument();
    expect(screen.getByText("2 KB")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Change" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Upload" })).toBeEnabled();

    const click = vi.spyOn(HTMLInputElement.prototype, "click");
    await userEvent.click(screen.getByRole("button", { name: "Change" }));
    expect(click).toHaveBeenCalledTimes(1);
  });

  it("accepts a dropped PDF and highlights the border while dragging over", () => {
    render(<Harness />);
    expect(box()).not.toHaveClass("border-ring");
    fireEvent.dragEnter(box());
    expect(box()).toHaveClass("border-ring");
    fireEvent.dragLeave(box());
    expect(box()).not.toHaveClass("border-ring");

    fireEvent.dragOver(box());
    drop(pdf("report.pdf", 3 * 1024 * 1024));
    expect(screen.getByText("report.pdf")).toBeInTheDocument();
    expect(screen.getByText("3.0 MB")).toBeInTheDocument();
  });

  it("shows an error under the box for a file that is not a PDF", () => {
    render(<Harness />);
    drop(new File(["hello"], "notes.txt", { type: "text/plain" }));

    expect(screen.getByRole("alert")).toHaveTextContent("not a PDF");
    expect(screen.queryByText("notes.txt")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Upload" })).toBeDisabled();
    // The zone is still there to try again.
    expect(box().tagName).toBe("LABEL");
  });

  it("shows an error for a file over 10 MB", () => {
    render(<Harness />);
    drop(pdf("huge.pdf", 11 * 1024 * 1024));
    expect(screen.getByRole("alert")).toHaveTextContent("The limit is 10 MB");
  });

  it("opens the file picker from the keyboard with Enter or Space", async () => {
    render(<Harness />);
    const click = vi.spyOn(HTMLInputElement.prototype, "click");

    await userEvent.tab();
    expect(box()).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(click).toHaveBeenCalledTimes(1);
    await userEvent.keyboard(" ");
    expect(click).toHaveBeenCalledTimes(2);
  });
});
