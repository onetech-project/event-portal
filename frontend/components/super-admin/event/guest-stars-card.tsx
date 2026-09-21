"use client";

import { ConfirmDestructiveDialog } from "@/components/shared/confirm-destructive-dialog";
import { useBlockAction } from "@/hooks/useBlockAction";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { StatusAlert } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import type { GuestStarBlock } from "@/types/event/content-block";
import {
  createContentBlock,
  deleteContentBlock,
} from "@/services/event/save-content-block";
import { useStaffWorkspace } from "@/hooks/useStaffWorkspace";

export function GuestStarsCard({
  eventId,
  blocks,
}: {
  eventId: string;
  blocks: GuestStarBlock[];
}) {
  // Which workspace's content endpoint this calls, from the address it is
  // rendered at (spec 030 FR-029). The parent stopped forwarding it: a
  // literal threaded down the tree restates what the URL already says, and a
  // restatement can disagree.
  const workspace = useStaffWorkspace();
  const [name, setName] = useState("");
  const { run, pending, message } = useBlockAction();
  // FR-185: a content block is deleted by a `"use server"` action that persists
  // immediately — it is NOT an unsaved form edit undone by navigating away.
  const [confirming, setConfirming] = useState<{
    id: string;
    name: string;
  } | null>(null);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Guest stars</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {message ? <StatusAlert>{message}</StatusAlert> : null}

        <ul className="space-y-2">
          {blocks.map((block) => (
            <li
              key={block.id}
              className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm"
            >
              <span className="font-medium">{block.name}</span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setConfirming(block)}
              >
                Delete
              </Button>
            </li>
          ))}
        </ul>

        <form
          onSubmit={(event) => {
            event.preventDefault();
            run(async () => {
              const result = await createContentBlock(eventId, workspace, {
                kind: "guest-stars",
                name,
                position: blocks.length + 1,
              });
              if (result.status === "success") setName("");
              return result;
            });
          }}
          aria-label="Add guest star"
          className="flex items-end gap-3"
        >
          <div className="flex-1">
            <Field label="Name">
              <Input
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </Field>
          </div>
          <Button type="submit" disabled={pending || name === ""}>
            Add guest star
          </Button>
        </form>
      </CardContent>
      <ConfirmDestructiveDialog
        open={confirming !== null}
        title="Delete this guest star?"
        description={
          <>
            <span className="font-medium text-foreground">
              {confirming?.name}
            </span>{" "}
            is removed from this event&apos;s page straight away — this is not
            undone by leaving the form without saving.
          </>
        }
        confirmLabel="Yes, delete it"
        pendingLabel="Deleting…"
        pending={pending}
        onConfirm={() => {
          const target = confirming;
          setConfirming(null);
          if (target)
            run(() =>
              deleteContentBlock(eventId, workspace, "guest-stars", target.id),
            );
        }}
        onCancel={() => setConfirming(null)}
      />
    </Card>
  );
}
