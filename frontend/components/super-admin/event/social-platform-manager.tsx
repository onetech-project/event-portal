"use client";

import { useState } from "react";

import { IconField } from "@/components/super-admin/event/icon-field";
import { ContentIcon } from "@/components/icons/content-icon";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { StatusAlert } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import { useBlockAction } from "@/hooks/useBlockAction";
import {
  createSocialPlatform,
  setSocialPlatformActive,
  updateSocialPlatform,
} from "@/services/event/save-social-platform";
import { useSocialPlatforms } from "@/hooks/admin/useSocialPlatforms";
import type { SocialPlatform } from "@/types/event/event";

/**
 * The API's numeric sub-codes (spec 024), read off `ActionResult.code` rather
 * than off a thrown error — the write is a server action, so what reaches the
 * browser is the envelope, not the exception (frontend-architecture-refactor FR-003).
 */
const CODE_NAME_TAKEN = 409009;
const CODE_UNKNOWN_ICON = 400004;

function messageFor(code: number | undefined, fallback: string): string {
  switch (code) {
    case CODE_NAME_TAKEN:
      return "A platform with that name already exists.";
    case CODE_UNKNOWN_ICON:
      return "That icon is not in either catalog. Pick one from the picker.";
    default:
      return fallback;
  }
}

/**
 * Editing for the shared platform master (spec 024).
 *
 * The list arrives as a prop from the server component above (frontend-architecture-refactor FR-005a)
 * and every write is a typed server action; the browser fetches nothing.
 *
 * There is NO delete, and that is the requirement rather than an omission: a
 * platform that any event has linked must keep resolving, so it is retired
 * through its active flag. The database enforces the same thing independently —
 * the foreign key is ON DELETE RESTRICT.
 */
export function SocialPlatformManager() {
  // Read from the cache the server dehydrated into the page (frontend-architecture-refactor FR-005r),
  // not handed down: one source for the list, and one that renews itself.
  const { data: platforms } = useSocialPlatforms();

  const [editing, setEditing] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [icon, setIcon] = useState("");
  const { run, pending, message } = useBlockAction();

  // Absent only if the hydrated entry was evicted and the refetch is still in
  // flight; on a normal load the cache is primed before the first render.
  if (!platforms) return null;

  function reset() {
    setEditing(null);
    setName("");
    setIcon("");
  }

  function startEdit(platform: SocialPlatform) {
    setEditing(platform.id);
    setName(platform.name);
    setIcon(platform.icon);
  }

  function submit() {
    const input = { name: name.trim(), icon: icon.trim() };

    run(async () => {
      const result =
        editing !== null
          ? await updateSocialPlatform(editing, input)
          : await createSocialPlatform(input);

      if (result.status === "success") {
        reset();
        return result;
      }

      return {
        ...result,
        message: messageFor(
          result.code,
          result.message ?? "Something went wrong. Please try again.",
        ),
      };
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Platforms</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {message ? <StatusAlert>{message}</StatusAlert> : null}

        <ul className="divide-y rounded-md border">
          {platforms.map((platform) => (
            <li key={platform.id} className="flex items-center gap-3 p-3">
              <ContentIcon name={platform.icon} className="size-5 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">
                  {platform.name}
                  {!platform.is_active ? (
                    <span className="ml-2 text-xs font-normal text-muted-foreground">
                      Retired
                    </span>
                  ) : null}
                </p>
                <p className="break-all text-xs text-muted-foreground">
                  {platform.icon}
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label={`Edit ${platform.name}`}
                onClick={() => startEdit(platform)}
              >
                Edit
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label={
                  platform.is_active
                    ? `Retire ${platform.name}`
                    : `Restore ${platform.name}`
                }
                onClick={() =>
                  run(() =>
                    setSocialPlatformActive(platform.id, !platform.is_active),
                  )
                }
              >
                {platform.is_active ? "Retire" : "Restore"}
              </Button>
            </li>
          ))}
        </ul>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name">
            <Input
              aria-label="Platform name"
              placeholder="Discord"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          {/*
            includeBrands: this is the ONE field where the brand catalog is
            offered. Content blocks stay lucide-only, because the server still
            refuses brand values there — a picker that offered them everywhere
            would let an admin choose a value the server then rejects.
          */}
          <IconField
            label="Icon"
            value={icon}
            onChange={setIcon}
            includeBrands
          />
        </div>

        <div className="flex gap-2">
          <Button
            type="button"
            onClick={submit}
            disabled={name.trim() === "" || icon.trim() === "" || pending}
          >
            {editing !== null ? "Save platform" : "Add platform"}
          </Button>
          {editing !== null ? (
            <Button type="button" variant="outline" onClick={reset}>
              Cancel
            </Button>
          ) : null}
        </div>

        <p className="text-xs text-muted-foreground">
          Platforms are retired, never deleted — an event that already links to
          one keeps showing it.
        </p>
      </CardContent>
    </Card>
  );
}
