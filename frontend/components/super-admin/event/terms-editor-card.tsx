"use client";

import { useBlockAction } from "@/hooks/useBlockAction";
import { useState } from "react";
import { RichTextEditor } from "@/components/super-admin/event/rich-text-editor";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusAlert } from "@/components/ui/feedback";
import { useStaffWorkspace } from "@/hooks/useStaffWorkspace";
import { saveEventTerms } from "@/services/event/save-terms";

export function TermsEditorCard({
  eventId,
  terms,
}: {
  eventId: string;
  terms: string | null;
}) {
  // Which workspace's content endpoint this calls, from the address it is
  // rendered at (spec 030 FR-029), rather than a literal threaded down from
  // the page — a restatement of the URL can disagree with it.
  const workspace = useStaffWorkspace();
  const [draft, setDraft] = useState<string | null>(null);
  const { run, pending } = useBlockAction();

  const value = draft ?? terms ?? "";

  return (
    <Card>
      <CardHeader>
        <CardTitle>Terms &amp; Conditions</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {terms === null && draft === null ? (
          <StatusAlert tone="info">
            No Terms &amp; Conditions yet. Guests cannot book this event until
            they are published here.
          </StatusAlert>
        ) : null}

        <RichTextEditor
          value={value}
          onChange={setDraft}
          ariaLabel="Terms and conditions editor"
        />

        <Button
          onClick={() =>
            // Confirmed only once it has LANDED. It used to be set on the
            // press, so "Terms saved." showed while the save was still in
            // flight.
            run(() => saveEventTerms(eventId, workspace, value), {
              success: "Terms saved.",
            })
          }
          disabled={pending || value === ""}
        >
          {pending ? "Saving…" : "Save terms"}
        </Button>
      </CardContent>
    </Card>
  );
}
