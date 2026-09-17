"use client";

import { useBlockAction } from "@/hooks/useBlockAction";
import { useState } from "react";
import { RichTextEditor } from "@/components/super-admin/event/rich-text-editor";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusAlert } from "@/components/ui/feedback";
import type { EventWorkspace } from "@/services/event/save-event";
import { saveEventTerms } from "@/services/event/save-terms";

export function TermsEditorCard({
  eventId,
  workspace,
  terms,
}: {
  eventId: string;
  workspace: EventWorkspace;
  terms: string | null;
}) {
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
