"use client";

import { useState } from "react";

import { ContentIcon } from "@/components/event/content-icon";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { EmptyState, Loading, StatusAlert } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ApiError } from "@/lib/api-client";
import {
  useAdminContentBlocks,
  useCreateContentBlock,
  useDeleteContentBlock,
  useSocialPlatforms,
  useUpdateContentBlock,
} from "@/lib/queries";
import type { EventSocialLink } from "@/lib/types";

/**
 * The API's numeric sub-codes (spec 024). Branching on these rather than on
 * message text is what lets the copy change without breaking the form.
 */
const PLATFORM_PLACEHOLDER = "Choose a platform…";

const CODE_INVALID_URL = 400005;
const CODE_UNKNOWN_PLATFORM = 400006;
const CODE_ALREADY_LINKED = 409008;

function messageFor(error: unknown): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case CODE_ALREADY_LINKED:
        return "This event already has a link for that platform. Edit the existing one instead.";
      case CODE_INVALID_URL:
        return "That does not look like a full web address. Use something like https://instagram.com/your-event.";
      case CODE_UNKNOWN_PLATFORM:
        return "That platform is no longer offered.";
      default:
        return error.message;
    }
  }
  return "Something went wrong. Please try again.";
}

/**
 * Hosts a platform is normally reached on. Used ONLY to warn at authoring time.
 *
 * The API deliberately accepts a mismatch — the platform selects the mark, it
 * does not police the destination — so this is a paste-error catcher, never a
 * validation rule, and it never blocks a save.
 */
const EXPECTED_HOSTS: Record<string, string[]> = {
  WhatsApp: ["wa.me", "whatsapp.com", "api.whatsapp.com"],
  Instagram: ["instagram.com"],
  "Twitter/X": ["twitter.com", "x.com"],
  YouTube: ["youtube.com", "youtu.be"],
  TikTok: ["tiktok.com"],
  Facebook: ["facebook.com", "fb.com", "fb.me"],
  LinkedIn: ["linkedin.com"],
  GitHub: ["github.com"],
};

function hostWarning(platformName: string, url: string): string | null {
  const expected = EXPECTED_HOSTS[platformName];
  if (!expected || url.trim() === "") return null;
  try {
    const host = new URL(url).host.replace(/^www\./, "");
    if (expected.some((e) => host === e || host.endsWith(`.${e}`))) return null;
    return `That address is on ${host}, which is not a usual ${platformName} host. Save it anyway if it is correct.`;
  } catch {
    // Malformed URLs are the API's business (400005), not this warning's.
    return null;
  }
}

export function SocialLinksCard({ eventId }: { eventId: string }) {
  const allPlatforms = useSocialPlatforms();
  // The endpoint returns EVERY platform so the management screen can restore a
  // retired one. Authoring offers only the active ones (FR-005) — a retired
  // platform must not be selectable for a new link, while links already saved
  // against it keep rendering.
  const platforms = {
    ...allPlatforms,
    data: allPlatforms.data?.filter((p) => p.is_active),
  };
  const links = useAdminContentBlocks<EventSocialLink>(eventId, "social-media");
  const create = useCreateContentBlock(eventId, "social-media");
  const update = useUpdateContentBlock(eventId, "social-media");
  const remove = useDeleteContentBlock(eventId, "social-media");

  const [platformId, setPlatformId] = useState("");
  const [url, setUrl] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const selectedName = platforms.data?.find((p) => String(p.id) === platformId)?.name ?? "";
  const warning = hostWarning(selectedName, url);

  function reset() {
    setPlatformId("");
    setUrl("");
    setEditing(null);
    setError(null);
  }

  async function submit() {
    setError(null);
    const body = { platform_id: Number(platformId), url: url.trim() };
    try {
      if (editing) {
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
    <Card>
      <CardHeader>
        <CardTitle>Social media</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          These appear in the footer of this event&apos;s pages. A WhatsApp link also becomes the
          header&apos;s Help destination for this event.
        </p>

        {links.isPending ? <Loading /> : null}
        {links.isError ? <StatusAlert>Could not load this event&apos;s social links.</StatusAlert> : null}

        {links.data && links.data.length === 0 ? (
          <EmptyState>No social links yet.</EmptyState>
        ) : null}

        {links.data && links.data.length > 0 ? (
          <ul className="divide-y rounded-md border">
            {links.data.map((link) => (
              <li key={link.id} className="flex items-center gap-3 p-3">
                <ContentIcon name={link.icon} className="size-5 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{link.platform_name}</p>
                  {/* break-all: a long profile URL must not force the admin
                      table to scroll horizontally. */}
                  <p className="break-all text-xs text-muted-foreground">{link.url}</p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={`Edit ${link.platform_name}`}
                  onClick={() => {
                    setEditing(link.id);
                    setPlatformId(String(link.platform_id));
                    setUrl(link.url);
                    setError(null);
                  }}
                >
                  Edit
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={`Remove ${link.platform_name}`}
                  onClick={() => remove.mutate(link.id)}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-[minmax(0,14rem)_1fr]">
          <Field label="Platform">
            <Select
              value={platformId === "" ? null : platformId}
              onValueChange={(v) => setPlatformId(v ?? "")}
            >
              <SelectTrigger aria-label="Platform" className="w-full">
                {/*
                  The trigger shows the platform NAME, never the stored id.

                  This render function is not decoration: Base UI's Select.Value
                  renders the raw value by default, so leaving it empty would put
                  "2" on screen where the admin expects "Instagram". The bound
                  value has to be the id — it is what the API takes and what the
                  uniqueness rule keys on — so the label has to be resolved here.
                  The gender select in holder-fields.tsx carries the identical
                  shape for the identical reason (FR-016a).
                */}
                <SelectValue>
                  {(current: string | null) => {
                    if (current === null) return PLATFORM_PLACEHOLDER;
                    const match = platforms.data?.find((p) => String(p.id) === current);
                    // An id with no matching platform cannot be labelled. It can
                    // only happen if the master list changed under an open form,
                    // and falling back to the placeholder is honest — better than
                    // showing a bare number the admin cannot act on.
                    if (!match) return PLATFORM_PLACEHOLDER;
                    return (
                      <span className="flex items-center gap-2">
                        {/* aria-hidden inside ContentIcon, so the trigger's
                            accessible name stays the platform name alone. */}
                        <ContentIcon name={match.icon} className="size-4 shrink-0" />
                        {match.name}
                      </span>
                    );
                  }}
                </SelectValue>
              </SelectTrigger>
              <SelectContent align="start" alignItemWithTrigger={false}>
                {platforms.data?.map((p) => (
                  <SelectItem key={p.id} value={String(p.id)}>
                    <span className="flex items-center gap-2">
                      <ContentIcon name={p.icon} className="size-4 shrink-0" />
                      {p.name}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>

          <Field label="URL">
            <Input
              aria-label="URL"
              placeholder="https://instagram.com/your-event"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          </Field>
        </div>

        {warning ? <p className="text-sm text-amber-600">{warning}</p> : null}
        {error ? <StatusAlert>{error}</StatusAlert> : null}

        <div className="flex gap-2">
          <Button
            type="button"
            onClick={submit}
            disabled={platformId === "" || url.trim() === "" || create.isPending || update.isPending}
          >
            {editing ? "Save link" : "Add link"}
          </Button>
          {editing ? (
            <Button type="button" variant="outline" onClick={reset}>
              Cancel
            </Button>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
