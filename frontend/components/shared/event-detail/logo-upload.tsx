"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { StatusAlert } from "@/components/ui/feedback";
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
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);

  const submit = async () => {
    if (!file) return;
    setError(null);
    setSaved(false);
    setPending(true);

    const result = await uploadBrandImage(file, eventId, workspace, "logo");
    setPending(false);

    if (!result.ok) {
      setError(result.error);
      return;
    }
    setFile(null);
    setSaved(true);
    // The logo is a server-rendered prop with no query behind it, so only a
    // re-render shows the new one.
    router.refresh();
  };

  return (
    <div className="flex flex-col gap-3">
      {error ? <StatusAlert>{error}</StatusAlert> : null}
      {saved && !error ? (
        <StatusAlert tone="success">Logo updated.</StatusAlert>
      ) : null}

      <ImageDropzone
        label="Logo"
        file={file}
        onFile={(next) => {
          setFile(next);
          setSaved(false);
        }}
        currentUrl={currentUrl}
        disabled={pending}
      />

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
