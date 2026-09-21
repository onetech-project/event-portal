"use client";

import { useEffect, useState } from "react";

import { ProofDialog } from "@/components/shared/proof-dialog";
import { splitFormErrors } from "@/lib/form-errors";
import type { StoryProofLink, StoryProofRole } from "@/types/points/visitor";

/**
 * The three proofs behind one story submission (spec 029 FR-066).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE LINKS ARE FETCHED WHEN IT OPENS, AND NEVER BEFORE.
 *
 * Each is a presigned read that expires in five minutes, so minting them with
 * the list would hand out thirty dead addresses to look at one — and a list of
 * live credentials for private objects is precisely what FR-094 keeps short.
 * They are not stored either: the dialog closes, the links go.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * A CAROUSEL SINCE 2026-09-16, not a row of three thumbnails. Three images
 * side by side in a dialog are three images too small to check anything in;
 * staff are looking for a face, a handle or a tag. `ProofDialog` is the till's
 * own viewer, now shared — one at a time, full width, with a counter saying how
 * many there are.
 */
export function ProofViewerDialog({
  submissionId,
  open,
  onClose,
}: Readonly<{
  /** Null while nothing is being viewed. */
  submissionId: string | null;
  open: boolean;
  onClose: () => void;
}>) {
  // Which console's proof route to read, from the address (spec 030 FR-029).
  const workspace = useStaffWorkspace();
  /*
    ONE piece of state, carrying WHICH submission it describes.

    Resetting two separate pieces on the way in would be a synchronous setState
    inside an effect — a cascading render this project refuses — so nothing is
    cleared here at all: an answer for another submission simply does not match
    the id being shown, and the shell renders instead.
  */
  const [loaded, setLoaded] = useState<{
    id: string;
    proofs?: StoryProofLink[];
    failure?: string;
  } | null>(null);

  useEffect(() => {
    if (!open || submissionId === null) return;
    let live = true;

    void (async () => {
      try {
        const response = await fetch(
          `/api/${workspace}/story-submissions/${encodeURIComponent(submissionId)}/proofs`,
        );
        if (!response.ok) {
          const failure = await refusalOf(response);
          if (live) setLoaded({ id: submissionId, failure });
          return;
        }
        const body = (await response.json()) as { proofs: StoryProofLink[] };
        if (live) setLoaded({ id: submissionId, proofs: body.proofs });
      } catch {
        if (live) setLoaded({ id: submissionId, failure: UNOPENED });
      }
    })();

    return () => {
      live = false;
    };
  }, [open, submissionId, workspace]);

  const current = loaded?.id === submissionId ? loaded : null;
  const proofs = current?.proofs ?? null;
  const failure = current?.failure ?? null;

  return (
    <ProofDialog
      open={open}
      // CAPTIONED, unlike the till's: these three images are three DIFFERENT
      // things, and a reader checking a follow against a story has to know
      // which one they are looking at.
      slides={(proofs ?? []).map((proof) => ({
        key: proof.role,
        url: proof.url,
        caption: PROOF_LABELS[proof.role],
      }))}
      title="Submission proofs"
      description="The images this visitor submitted for the mission."
      loading={proofs === null && failure === null}
      failure={failure}
      onClose={onClose}
    />
  );
}

/** The line for a failure that says nothing of its own — no answer, or no words. */
const UNOPENED = "The proofs could not be opened. Please try again.";
import { useStaffWorkspace } from "@/hooks/useStaffWorkspace";

/**
 * What a refused read says, by the rule every refusal follows (FR-016b).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE API'S WORDS WHEN IT HAS SOME, AND THE FIXED LINE ONLY WHEN IT HAS NONE.
 *
 * Every failure used to read "The proofs could not be opened", which hid the
 * one refusal here worth reading: with the object store off the API answers
 * 503003, "Stored documents cannot be read right now. Please try again
 * shortly." — which tells staff settling a dispute that the proof is not
 * missing, the store is down, and those call for different actions.
 *
 * The route handler forwards the envelope's `{ code, message }` (`proxyRead`),
 * so the message is read from there. A body that is not that envelope — a
 * proxy's error page — yields nothing, and gets the fixed line.
 * ─────────────────────────────────────────────────────────────────────────────
 */
async function refusalOf(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as {
    code?: unknown;
    message?: unknown;
  } | null;
  const said = splitFormErrors(
    {
      status: "error",
      code: typeof body?.code === "number" ? body.code : undefined,
      message: typeof body?.message === "string" ? body.message : undefined,
    },
    [],
  ).unplaced.join(" ");
  return said || UNOPENED;
}

/** What each proof is, in the words the design's column headers use. */
const PROOF_LABELS: Record<StoryProofRole, string> = {
  follow_event: "Event account",
  follow_platform: "Platform account",
  story: "Story",
};
