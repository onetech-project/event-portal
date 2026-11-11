"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { ImageDropzone } from "@/components/ui/image-dropzone";
import { uploadBrandImage } from "@/lib/event/upload-brand-asset";
import { useStaffWorkspace } from "@/hooks/useStaffWorkspace";

/**
 * The event's logo (spec 027 FR-253).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT SAVES ON ITS OWN, and that is the rule for every section of the Others
 * tab: the colour, the prefix and this each write when THEY are submitted.
 * Combining three tabs into one did not combine three writes, and an operator
 * who changes the colour and leaves must not find the logo half-applied.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The upload runs on SUBMIT rather than on pick, so choosing an image and then
 * navigating away leaves nothing behind — no object in the store and no
 * unclaimed `uploads` row for the sweeper.
 *
 * Both outcomes are TOASTS (spec 026 FR-016b, amended 2026-09-24): an alert
 * above the dropzone pushed it, and the Save button under it, down the page the
 * moment the upload answered.
 */
export function LogoUpload({
  eventId,
  currentUrl,
}: Readonly<{
  eventId: string;
  /** The logo already set, or null. */
  currentUrl: string | null;
}>) {
  // Which workspace's upload endpoint this calls, from the address it is
  // rendered at (spec 030 FR-029).
  const workspace = useStaffWorkspace();
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [pending, setPending] = useState(false);

  const submit = async () => {
    if (!file) return;
    setPending(true);

    const result = await uploadBrandImage(file, eventId, workspace, "logo");
    setPending(false);

    if (!result.ok) {
      toast.error("Logo not saved", { description: result.error });
      return;
    }
    setFile(null);
    toast.success("Logo updated.");
    // The logo is a server-rendered prop with no query behind it, so only a
    // re-render shows the new one.
    router.refresh();
  };

  return (
    <div className="flex flex-col gap-3">
      <ImageDropzone
        label="Logo"
        file={file}
        onFile={setFile}
        currentUrl={currentUrl}
        disabled={pending}
      />

      {/*
        WHERE THE LOGO ACTUALLY APPEARS, and the two things an organiser can only
        get right BEFORE uploading (spec 031 FR-008c).

        Size, because the stored image is what a visitor downloads — nothing
        resizes it on the way to the browser (research R8), so a needlessly large
        file is paid for on the event page every first visit.

        Background, because the ticket email's header band is dark (#151a26) and
        transparency is preserved rather than composited. A mark drawn in dark
        ink on transparency looks right everywhere except the one place nobody
        checks until a buyer mentions it. Flattening it onto white was considered
        and rejected — it would erase a white-on-transparent logo instead.

        And what shows WITHOUT one (spec 033 FR-018): the platform's Manjo mark,
        on every one of those places. Leaving the logo empty is a real choice,
        and the organiser makes it knowing the answer.
      */}
      <p className="text-sm text-muted-foreground">
        Shown on this event&rsquo;s pages, its leaderboard, and the ticket
        email. Use a small file — a few hundred kilobytes is plenty — and a logo
        that stays legible on a dark background. Without a logo, these places
        show the Manjo mark.
      </p>

      <Button
        type="button"
        className="self-start"
        onClick={submit}
        // Nothing chosen is nothing to upload. Disabled rather than hidden: the
        // control is what tells an operator the image is not saved yet.
        disabled={!file || pending}
      >
        {pending ? "Uploading…" : "Save logo"}
      </Button>
    </div>
  );
}
