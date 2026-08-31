import { afterEach, describe, expect, it, vi } from "vitest";
import { downloadFilename, saveBlob } from "./download";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function stubObjectURL() {
  const createObjectURL = vi.fn().mockReturnValue("blob:fake-url");
  const revokeObjectURL = vi.fn();
  vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL });
  return { createObjectURL, revokeObjectURL };
}

describe("saveBlob", () => {
  it("hands the blob to the browser under the given filename", () => {
    const { createObjectURL } = stubObjectURL();
    const clicked: HTMLAnchorElement[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push(this);
    });

    const blob = new Blob(["%PDF-1.4"], { type: "application/pdf" });
    saveBlob(blob, "tickets-ORD-1.pdf");

    expect(createObjectURL).toHaveBeenCalledWith(blob);
    expect(clicked).toHaveLength(1);
    expect(clicked[0].download).toBe("tickets-ORD-1.pdf");
    expect(clicked[0].href).toBe("blob:fake-url");
  });

  // An un-revoked object URL keeps the document in memory and fetchable for the
  // life of the page — the "link outlives the download" case FR-016 rules out.
  it("revokes the object URL after the click", () => {
    const { revokeObjectURL } = stubObjectURL();
    const order: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {
      order.push("click");
    });
    revokeObjectURL.mockImplementation(() => order.push("revoke"));

    saveBlob(new Blob(["x"]), "f.pdf");

    expect(revokeObjectURL).toHaveBeenCalledWith("blob:fake-url");
    expect(order).toEqual(["click", "revoke"]);
  });

  it("revokes the object URL even when the click throws", () => {
    const { revokeObjectURL } = stubObjectURL();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {
      throw new Error("popup blocked");
    });

    expect(() => saveBlob(new Blob(["x"]), "f.pdf")).toThrow("popup blocked");

    expect(revokeObjectURL).toHaveBeenCalledWith("blob:fake-url");
  });

  it("leaves no anchor behind in the document", () => {
    stubObjectURL();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    saveBlob(new Blob(["x"]), "f.pdf");

    expect(document.querySelectorAll("a")).toHaveLength(0);
  });
});

describe("downloadFilename", () => {
  it("prefers the name the server assigned", () => {
    expect(downloadFilename("tickets-ORD-1.pdf", "fallback.pdf")).toBe("tickets-ORD-1.pdf");
  });

  // A proxy stripping Content-Disposition should still produce a file an operator
  // can identify, not "download.pdf" among five others.
  it("falls back to the caller's name when the server sent none", () => {
    expect(downloadFilename("", "tickets-ORD-1.pdf")).toBe("tickets-ORD-1.pdf");
    expect(downloadFilename("   ", "tickets-ORD-1.pdf")).toBe("tickets-ORD-1.pdf");
  });
});
