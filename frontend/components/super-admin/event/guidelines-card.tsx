"use client";

import { ConfirmDestructiveDialog } from "@/components/shared/confirm-destructive-dialog";
import { useBlockAction } from "@/hooks/useBlockAction";
import { useState } from "react";
import { IconField } from "@/components/super-admin/event/icon-field";
import { ContentIcon } from "@/components/icons/content-icon";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { StatusAlert } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import type { GuidelineBlock } from "@/types/event/content-block";
import {
  createContentBlock,
  deleteContentBlock,
} from "@/services/event/save-content-block";
import { useStaffWorkspace } from "@/hooks/useStaffWorkspace";

export function GuidelinesCard({
  eventId,
  blocks,
}: {
  eventId: string;
  blocks: GuidelineBlock[];
}) {
  // Which workspace's content endpoint this calls, from the address it is
  // rendered at (spec 030 FR-029). The parent stopped forwarding it: a
  // literal threaded down the tree restates what the URL already says, and a
  // restatement can disagree.
  const workspace = useStaffWorkspace();
  const [description, setDescription] = useState("");
  const [icon, setIcon] = useState("");
  const { run, pending, message } = useBlockAction();
  // FR-185: a content block is deleted by a `"use server"` action that persists
  // immediately — it is NOT an unsaved form edit undone by navigating away.
  const [confirming, setConfirming] = useState<{
    id: string;
    description: string;
  } | null>(null);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Guidelines</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {message ? <StatusAlert>{message}</StatusAlert> : null}

        <ul className="space-y-2">
          {blocks.map((block) => (
            <li
              key={block.id}
              className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm"
            >
              <span className="flex items-center gap-2">
                <ContentIcon
                  name={block.icon}
                  className="size-4 shrink-0 text-muted-foreground"
                />
                {block.description}
              </span>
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
                kind: "guidelines",
                description,
                icon,
                position: blocks.length + 1,
              });
              if (result.status === "success") {
                setDescription("");
                setIcon("");
              }
              return result;
            });
          }}
          aria-label="Add guideline"
          className="grid gap-3 sm:grid-cols-2"
        >
          <Field label="Description">
            <Input
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </Field>
          <IconField value={icon} onChange={setIcon} label="Icon" />
          <div className="sm:col-span-2">
            <Button type="submit" disabled={pending || description === ""}>
              Add guideline
            </Button>
          </div>
        </form>
      </CardContent>
      <ConfirmDestructiveDialog
        open={confirming !== null}
        title="Delete this guideline?"
        description={
          <>
            <span className="font-medium text-foreground">
              {confirming?.description}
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
              deleteContentBlock(eventId, workspace, "guidelines", target.id),
            );
        }}
        onCancel={() => setConfirming(null)}
      />
    </Card>
  );
}
