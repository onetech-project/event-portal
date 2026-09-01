"use client";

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

export function GuestStarsCard({
  eventId,
  blocks,
}: {
  eventId: string;
  blocks: GuestStarBlock[];
}) {
  const [name, setName] = useState("");
  const { run, pending, message } = useBlockAction();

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
                onClick={() =>
                  run(() =>
                    deleteContentBlock(eventId, "guest-stars", block.id),
                  )
                }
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
              const result = await createContentBlock(eventId, {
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
    </Card>
  );
}
