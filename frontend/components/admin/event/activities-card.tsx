"use client";

import { useBlockAction } from "@/hooks/useBlockAction";
import { useState } from "react";
import { IconField } from "@/components/admin/event/icon-field";
import { ContentIcon } from "@/components/icons/content-icon";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { StatusAlert } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import type { ActivityBlock } from "@/types/event/content-block";
import {
  createContentBlock,
  deleteContentBlock,
  updateContentBlock,
  type ContentBlockInput,
} from "@/services/event/save-content-block";

export function ActivitiesCard({
  eventId,
  blocks,
}: {
  eventId: string;
  blocks: ActivityBlock[];
}) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [icon, setIcon] = useState("");
  const { run, pending, message } = useBlockAction();

  function reorder(block: ActivityBlock) {
    const input: ContentBlockInput = {
      kind: "activities",
      title: block.title,
      description: block.description,
      icon: block.icon ?? "",
      position: block.position - 1,
    };
    run(() => updateContentBlock(eventId, block.id, input));
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Activities</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {message ? <StatusAlert>{message}</StatusAlert> : null}

        <ul className="space-y-2">
          {blocks.map((block) => (
            <li
              key={block.id}
              className="flex items-start justify-between gap-3 rounded-lg border p-3 text-sm"
            >
              <div>
                <p className="flex items-center gap-2 font-medium">
                  <ContentIcon
                    name={block.icon}
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                  {block.title}
                </p>
                <p className="text-muted-foreground">{block.description}</p>
              </div>
              <div className="flex shrink-0 gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => reorder(block)}
                >
                  Move up
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    run(() =>
                      deleteContentBlock(eventId, "activities", block.id),
                    )
                  }
                >
                  Delete
                </Button>
              </div>
            </li>
          ))}
        </ul>

        <form
          onSubmit={(event) => {
            event.preventDefault();
            run(async () => {
              const result = await createContentBlock(eventId, {
                kind: "activities",
                title,
                description,
                icon,
                position: blocks.length + 1,
              });
              if (result.status === "success") {
                setTitle("");
                setDescription("");
                setIcon("");
              }
              return result;
            });
          }}
          aria-label="Add activity"
          className="grid gap-3 sm:grid-cols-3"
        >
          <Field label="Title">
            <Input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </Field>
          <Field label="Description">
            <Input
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </Field>
          <IconField value={icon} onChange={setIcon} label="Icon" />
          <div className="sm:col-span-3">
            <Button
              type="submit"
              disabled={pending || title === "" || description === ""}
            >
              Add activity
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
