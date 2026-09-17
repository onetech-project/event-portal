import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";

import { ProofViewerDialog } from "./proof-viewer-dialog";

const fetchMock = mock();

const PROOFS = {
  proofs: [
    {
      role: "follow_event",
      url: "https://store.example/a",
      expires_at: "2026-09-18T10:05:00Z",
    },
    {
      role: "follow_platform",
      url: "https://store.example/b",
      expires_at: "2026-09-18T10:05:00Z",
    },
    {
      role: "story",
      url: "https://store.example/c",
      expires_at: "2026-09-18T10:05:00Z",
    },
  ],
};

beforeEach(() => {
  fetchMock
    .mockReset()
    .mockResolvedValue(new Response(JSON.stringify(PROOFS), { status: 200 }));
  globalThis.fetch = fetchMock as unknown as typeof fetch;
});

afterEach(cleanup);

describe("ProofViewerDialog", () => {
  it("carries the three proofs into the carousel, each labelled", async () => {
    render(
      <ProofViewerDialog
        submissionId="sub-1"
        workspace="admin"
        open
        onClose={mock()}
      />,
    );

    /*
      CAPTIONED BY WHAT THEY ARE, not by an account's name (FR-080): the
      accounts are per-event configuration now, so "@JIVE" in a label would be
      the literal this feature spent a migration removing.
    */
    expect(await screen.findByAltText("Event account")).toHaveAttribute(
      "src",
      "https://store.example/a",
    );
    expect(screen.getByAltText("Platform account")).toBeInTheDocument();
    expect(screen.getByAltText("Story")).toBeInTheDocument();
    // A carousel, so the reader is told how many there are before deciding
    // they have seen enough.
    expect(screen.getByText("Proof 1 of 3")).toBeInTheDocument();
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      "/api/admin/story-submissions/sub-1/proofs",
    );
  });

  it("reads them from the console it was opened in", async () => {
    render(
      <ProofViewerDialog
        submissionId="sub-1"
        workspace="super-admin"
        open
        onClose={mock()}
      />,
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      "/api/super-admin/story-submissions/sub-1/proofs",
    );
  });

  /*
    Each link is a presigned read that expires in five minutes, so minting them
    with the LIST would hand out thirty dead addresses to look at one.
  */
  it("asks for nothing until it is opened", () => {
    render(
      <ProofViewerDialog
        submissionId="sub-1"
        workspace="admin"
        open={false}
        onClose={mock()}
      />,
    );

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("says so when the proofs cannot be opened", async () => {
    fetchMock.mockResolvedValue(new Response("nope", { status: 500 }));

    render(
      <ProofViewerDialog
        submissionId="sub-1"
        workspace="admin"
        open
        onClose={mock()}
      />,
    );

    expect(
      await screen.findByText(
        "The proofs could not be opened. Please try again.",
      ),
    ).toBeInTheDocument();
  });

  /*
    THE API'S OWN WORDS, where the refusal has some (FR-016b). A fixed line for
    every failure hid 503003: staff were told the proofs "could not be opened"
    when the API had said the store was down, which is a different next step.
  */
  it("repeats the API's reason when the read is refused with one", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          code: 503003,
          message:
            "Stored documents cannot be read right now. Please try again shortly.",
        }),
        { status: 503 },
      ),
    );

    render(
      <ProofViewerDialog
        submissionId="sub-1"
        workspace="admin"
        open
        onClose={mock()}
      />,
    );

    expect(
      await screen.findByText(
        "Stored documents cannot be read right now. Please try again shortly.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("The proofs could not be opened. Please try again."),
    ).toBeNull();
  });

  it("keeps the fixed line for a refusal that says nothing", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ code: 500000 }), { status: 500 }),
    );

    render(
      <ProofViewerDialog
        submissionId="sub-1"
        workspace="admin"
        open
        onClose={mock()}
      />,
    );

    expect(
      await screen.findByText(
        "The proofs could not be opened. Please try again.",
      ),
    ).toBeInTheDocument();
  });

  it("keeps the fixed line when no answer arrives at all", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    render(
      <ProofViewerDialog
        submissionId="sub-1"
        workspace="admin"
        open
        onClose={mock()}
      />,
    );

    expect(
      await screen.findByText(
        "The proofs could not be opened. Please try again.",
      ),
    ).toBeInTheDocument();
  });
});
