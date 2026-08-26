"use client";

import { useState } from "react";

import { IconField } from "@/components/admin/icon-field";
import { ContentIcon } from "@/components/event/content-icon";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Loading, PageHeading, StatusAlert } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import { ApiError } from "@/lib/api-client";
import {
  useCreateSocialPlatform,
  useSetSocialPlatformActive,
  useSocialPlatforms,
  useUpdateSocialPlatform,
} from "@/lib/queries";
import type { SocialPlatform } from "@/lib/types";

const CODE_NAME_TAKEN = 409009;
const CODE_UNKNOWN_ICON = 400004;

function messageFor(error: unknown): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case CODE_NAME_TAKEN:
        return "A platform with that name already exists.";
      case CODE_UNKNOWN_ICON:
        return "That icon is not in either catalog. Pick one from the picker.";
      default:
        return error.message;
    }
  }
  return "Something went wrong. Please try again.";
}

/**
 * The shared social platform master (spec 024).
 *
 * Every event draws its channels from this list, so a change here reaches every
 * event page at once — which is exactly why the surface is cached and why every
 * write below invalidates it on commit.
 *
 * There is NO delete, and that is the requirement rather than an omission: a
 * platform that any event has linked must keep resolving, so it is retired
 * through its active flag. The database enforces the same thing independently —
 * the foreign key is ON DELETE RESTRICT.
 */
export default function SocialMediaPage() {
  const platforms = useSocialPlatforms();
  const create = useCreateSocialPlatform();
  const update = useUpdateSocialPlatform();
  const setActive = useSetSocialPlatformActive();

  const [editing, setEditing] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [icon, setIcon] = useState("");
  const [error, setError] = useState<string | null>(null);

  function reset() {
    setEditing(null);
    setName("");
    setIcon("");
    setError(null);
  }

  function startEdit(platform: SocialPlatform) {
    setEditing(platform.id);
    setName(platform.name);
    setIcon(platform.icon);
    setError(null);
  }

  async function submit() {
    setError(null);
    const body = { name: name.trim(), icon: icon.trim() };
    try {
      if (editing !== null) {
        await update.mutateAsync({ id: editing, body });
      } else {
        await create.mutateAsync(body);
      }
      reset();
    } catch (e) {
      setError(messageFor(e));
    }
  }

  return (
    <main className="mx-auto w-full max-w-4xl flex-1 space-y-8 px-6 py-8">
      <PageHeading
        title="Social media"
        subtitle="Platforms every event can link to"
      />

      <Card>
        <CardHeader>
          <CardTitle>Platforms</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {platforms.isPending ? <Loading /> : null}
          {platforms.isError ? <StatusAlert>Could not load the platform list.</StatusAlert> : null}

          {platforms.data ? (
            <ul className="divide-y rounded-md border">
              {platforms.data.map((platform) => (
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
                    <p className="break-all text-xs text-muted-foreground">{platform.icon}</p>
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
                      setActive.mutate({ id: platform.id, isActive: !platform.is_active })
                    }
                  >
                    {platform.is_active ? "Retire" : "Restore"}
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}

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
            <IconField label="Icon" value={icon} onChange={setIcon} includeBrands />
          </div>

          {error ? <StatusAlert>{error}</StatusAlert> : null}

          <div className="flex gap-2">
            <Button
              type="button"
              onClick={submit}
              disabled={
                name.trim() === "" || icon.trim() === "" || create.isPending || update.isPending
              }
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
            Platforms are retired, never deleted — an event that already links to one keeps
            showing it.
          </p>
        </CardContent>
      </Card>
    </main>
  );
}
