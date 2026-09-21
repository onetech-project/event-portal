import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ImageDropzone } from "./image-dropzone";

/**
 * `useObjectUrl` calls `URL.createObjectURL`, which happy-dom does not always
 * provide. Stubbed to a recognisable value so the preview assertions can tell a
 * chosen file's preview from a saved URL.
 */
const realCreate = URL.createObjectURL;
const realRevoke = URL.revokeObjectURL;
beforeEach(() => {
  URL.createObjectURL = vi.fn(() => "blob:chosen-file") as never;
  URL.revokeObjectURL = vi.fn(() => {}) as never;
});
afterEach(() => {
  URL.createObjectURL = realCreate;
  URL.revokeObjectURL = realRevoke;
  cleanup();
});

/** A file of an exact size, without allocating that many bytes. */
function fileOf(name: string, type: string, size: number): File {
  const file = new File(["x"], name, { type });
  Object.defineProperty(file, "size", { value: size });
  return file;
}

function choose(file: File) {
  fireEvent.change(screen.getByLabelText("Banner"), {
    target: { files: [file] },
  });
}

const MB = 1024 * 1024;

describe("ImageDropzone", () => {
  /**
   * The refusal happens HERE rather than on submit, so the operator loses one
   * click instead of a filled-in form.
   */
  it("refuses a file over the size limit and names its size", () => {
    const onFile = vi.fn(() => {});
    render(
      <ImageDropzone
        label="Banner"
        file={null}
        onFile={onFile}
        maxBytes={5 * MB}
      />,
    );

    choose(fileOf("huge.png", "image/png", Math.round(8.4 * MB)));

    expect(screen.getByRole("alert").textContent).toContain("8.4 MB");
    expect(screen.getByRole("alert").textContent).toContain("limit is 5 MB");
    // NOT handed to the form: a refused file must not be submittable.
    expect(onFile).toHaveBeenCalledWith(null);
  });

  it("refuses a file that is not one of the accepted types", () => {
    const onFile = vi.fn(() => {});
    render(
      <ImageDropzone
        label="Banner"
        file={null}
        onFile={onFile}
        accept={["image/jpeg", "image/png"]}
      />,
    );

    choose(fileOf("notes.pdf", "application/pdf", 1024));

    expect(screen.getByRole("alert").textContent).toContain(
      "JPEG or PNG image",
    );
    expect(onFile).toHaveBeenCalledWith(null);
  });

  it("refuses an empty file, which would upload as a broken image", () => {
    const onFile = vi.fn(() => {});
    render(<ImageDropzone label="Banner" file={null} onFile={onFile} />);

    choose(fileOf("empty.png", "image/png", 0));

    expect(screen.getByRole("alert").textContent).toContain("empty");
    expect(onFile).toHaveBeenCalledWith(null);
  });

  it("hands an acceptable file to the form and shows no refusal", () => {
    const onFile = vi.fn(() => {});
    render(<ImageDropzone label="Banner" file={null} onFile={onFile} />);

    const good = fileOf("banner.png", "image/png", 2 * MB);
    choose(good);

    expect(onFile).toHaveBeenCalledWith(good);
    expect(screen.queryAllByRole("alert").length).toBe(0);
  });

  /**
   * With nothing chosen yet, the image the event ALREADY has is what the
   * operator needs to see — otherwise the form looks like it has no banner.
   */
  it("previews the saved image when no file has been chosen", () => {
    render(
      <ImageDropzone
        label="Banner"
        file={null}
        onFile={() => {}}
        currentUrl="https://cdn.example/saved.png"
      />,
    );

    const img = screen.getByRole("img") as HTMLImageElement;
    expect(img.getAttribute("src")).toBe("https://cdn.example/saved.png");
    expect(img.getAttribute("alt")).toContain("Current");
  });

  /**
   * Once a file is picked, THAT is what Save will write. Still showing the
   * saved image would be a lie about what is about to happen.
   */
  it("previews the chosen file in place of the saved image", () => {
    render(
      <ImageDropzone
        label="Banner"
        file={fileOf("new.png", "image/png", 1024)}
        onFile={() => {}}
        currentUrl="https://cdn.example/saved.png"
      />,
    );

    const img = screen.getByRole("img") as HTMLImageElement;
    expect(img.getAttribute("src")).toBe("blob:chosen-file");
    expect(img.getAttribute("alt")).toContain("to be uploaded");
  });

  it("clears the choice when Remove is pressed", () => {
    const onFile = vi.fn(() => {});
    render(
      <ImageDropzone
        label="Banner"
        file={fileOf("new.png", "image/png", 1024)}
        onFile={onFile}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Remove/ }));

    expect(onFile).toHaveBeenCalledWith(null);
  });
});
