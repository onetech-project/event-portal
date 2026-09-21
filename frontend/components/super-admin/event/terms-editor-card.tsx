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
  const [saved, setSaved] = useState(false);
  const { run, pending, message } = useBlockAction();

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
        {message ? <StatusAlert>{message}</StatusAlert> : null}
        {saved && !message ? (
          <StatusAlert tone="success">Terms saved.</StatusAlert>
        ) : null}

        <RichTextEditor
          value={value}
          onChange={(html) => {
            setDraft(html);
            setSaved(false);
          }}
          ariaLabel="Terms and conditions editor"
        />

        <Button
          onClick={() => {
            setSaved(true);
            run(() => saveEventTerms(eventId, workspace, value));
          }}
          disabled={pending || value === ""}
        >
          {pending ? "Saving…" : "Save terms"}
        </Button>
      </CardContent>
    </Card>
  );
}
