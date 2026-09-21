"use client";

import { useState } from "react";

import { ContentIcon } from "@/components/icons/content-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { EmptyState, StatusAlert } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { linkHost } from "@/lib/url";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ConfirmDestructiveDialog } from "@/components/shared/confirm-destructive-dialog";
import { useBlockAction } from "@/hooks/useBlockAction";
import {
  createContentBlock,
  deleteContentBlock,
  updateContentBlock,
} from "@/services/event/save-content-block";
import { useStaffWorkspace } from "@/hooks/useStaffWorkspace";
import type { EventSocialLink, SocialPlatform } from "@/types/event/event";

const PLATFORM_PLACEHOLDER = "Choose a platform…";

/**
 * The API's numeric sub-codes (spec 024). Branching on these rather than on
 * message text is what lets the copy change without breaking the form.
 *
 * They are read off `ActionResult.code` rather than off a thrown `ApiError`,
 * because the write is a server action now — the error never reaches the
 * browser as an object, only its envelope does (frontend-architecture-refactor FR-003).
 */
const CODE_INVALID_URL = 400005;
const CODE_UNKNOWN_PLATFORM = 400006;
const CODE_ALREADY_LINKED = 409008;
// 409023, the leaderboard place (spec 026 FR-019b), is deliberately NOT mapped
// here: the API's own sentence names the other row, which this card cannot see,
// and it reaches the default branch verbatim because the code is speakable.

function messageFor(code: number | undefined, fallback: string): string {
  switch (code) {
    case CODE_ALREADY_LINKED:
      return "This event already has a link for that platform. Edit the existing one instead.";
    case CODE_INVALID_URL:
      return "That does not look like a full web address. Use something like https://instagram.com/your-event.";
    case CODE_UNKNOWN_PLATFORM:
      return "That platform is no longer offered.";
    default:
      return fallback;
  }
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
  // Through `linkHost`, which lowercases and drops a leading `www.` — this used
  // to parse its own URL, and two places deciding whether `WWW.TikTok.com`
  // matches is how they come to disagree (consolidated 2026-09-16).
  const host = linkHost(url);
  // Malformed URLs are the API's business (400005), not this warning's.
  if (host === null) return null;
  if (expected.some((e) => host === e || host.endsWith(`.${e}`))) return null;
  return `That address is on ${host}, which is not a usual ${platformName} host. Save it anyway if it is correct.`;
}

/**
 * One event's social channels (spec 024 US4).
 *
 * The links and the platform master both arrive as props, read by the server
 * component that renders this (frontend-architecture-refactor FR-005a); the browser fetches nothing.
 * Each write is the shared content-block action under the `social-media` kind,
 * which is the same route shape the other three collections use.
 */
export function SocialLinksCard({
  eventId,
  links,
  platforms,
}: {
  eventId: string;
  links: EventSocialLink[];
  /**
   * ACTIVE platforms only. A retired one must not be selectable for a new link
   * (FR-005), while links already saved against it keep rendering — which they
   * do, because a saved link carries its own platform name and icon.
   */
  platforms: SocialPlatform[];
}) {
  // Which workspace's content endpoint this calls, from the address it is
  // rendered at (spec 030 FR-029), rather than a literal threaded down from
  // the page — a restatement of the URL can disagree with it.
  const workspace = useStaffWorkspace();
  const [platformId, setPlatformId] = useState("");
  const [url, setUrl] = useState("");
  /*
    THE HANDLE AND THE CHOICE (spec 029 FR-080). A link is a mark in the footer;
    these two are what let the visitor leaderboard's mission ask people to
    follow this account by name. The handle is optional — most links will never
    carry one — and the choice cannot be made without it, which the API refuses
    and this disables.
  */
  const [username, setUsername] = useState("");
  const [leaderboard, setLeaderboard] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const { run, pending, message } = useBlockAction();
  // FR-185: a content block is deleted by a `"use server"` action that persists
  // immediately — it is NOT an unsaved form edit undone by navigating away.
  const [confirming, setConfirming] = useState<{
    id: string;
    platform_name: string;
  } | null>(null);

  const selectedName =
    platforms.find((p) => String(p.id) === platformId)?.name ?? "";
  const warning = hostWarning(selectedName, url);

  function reset() {
    setPlatformId("");
    setUrl("");
    setUsername("");
    setLeaderboard(false);
    setEditing(null);
  }

  function submit() {
    const input = {
      kind: "social-media" as const,
      platform_id: Number(platformId),
      url: url.trim(),
      username: username.trim(),
      leaderboard,
    };

    run(async () => {
      const result = editing
        ? await updateContentBlock(eventId, workspace, editing, input)
        : await createContentBlock(eventId, workspace, input);

      if (result.status === "success") {
        reset();
        return result;
      }

      // The card's own words for the three refusals an admin can act on; the
      // action's message stands for everything else.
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
        <CardTitle>Social media</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          These appear in the footer of this event&apos;s pages. A WhatsApp link
          also becomes the header&apos;s Help destination for this event.
        </p>

        {message ? <StatusAlert>{message}</StatusAlert> : null}

        {links.length === 0 ? (
          <EmptyState>No social links yet.</EmptyState>
        ) : null}

        {links.length > 0 ? (
          <ul className="divide-y rounded-md border">
            {links.map((link) => (
              <li key={link.id} className="flex items-center gap-3 p-3">
                <ContentIcon name={link.icon} className="size-5 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{link.platform_name}</p>
                  {/* break-all: a long profile URL must not force the admin
                      table to scroll horizontally. */}
                  <p className="break-all text-xs text-muted-foreground">
                    {link.username === "" ? link.url : `@${link.username}`}
                  </p>
                </div>
                {/* The one account the visitor mission names. A badge rather
                    than a column: at most one link per event carries it, so a
                    column would be empty on every other row. */}
                {link.leaderboard ? (
                  <Badge variant="success" className="shrink-0 rounded">
                    Leaderboard
                  </Badge>
                ) : null}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={`Edit ${link.platform_name}`}
                  onClick={() => {
                    setEditing(link.id);
                    setPlatformId(String(link.platform_id));
                    setUrl(link.url);
                    setUsername(link.username);
                    setLeaderboard(link.leaderboard);
                  }}
                >
                  Edit
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={`Remove ${link.platform_name}`}
                  onClick={() => setConfirming(link)}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-[minmax(0,12rem)_1fr_minmax(0,12rem)]">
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
                    const match = platforms.find(
                      (p) => String(p.id) === current,
                    );
                    // An id with no matching platform cannot be labelled. It can
                    // only happen if the master list changed under an open form,
                    // and falling back to the placeholder is honest — better than
                    // showing a bare number the admin cannot act on.
                    if (!match) return PLATFORM_PLACEHOLDER;
                    return (
                      <span className="flex items-center gap-2">
                        {/* aria-hidden inside ContentIcon, so the trigger's
                            accessible name stays the platform name alone. */}
                        <ContentIcon
                          name={match.icon}
                          className="size-4 shrink-0"
                        />
                        {match.name}
                      </span>
                    );
                  }}
                </SelectValue>
              </SelectTrigger>
              <SelectContent align="start" alignItemWithTrigger={false}>
                {platforms.map((p) => (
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

          <Field label="Username">
            <Input
              aria-label="Username"
              placeholder="your-event"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </Field>
        </div>

        {/*
          THE CHOICE, AND WHY IT IS A CHECKBOX RATHER THAN A COLUMN OF RADIOS.

          At most one link per event may carry it — the database enforces that
          with a partial unique index — so the control that moves it is on the
          link being edited, and turning the other one off is what frees the
          place. Ticking a second answers 409 with the sentence below, which
          names the row the admin cannot see from here.
        */}
        <div className="flex items-center justify-between gap-4 rounded-md border p-3">
          <div className="min-w-0">
            <p className="text-sm font-medium">Use for the leaderboard</p>
            <p className="text-xs text-muted-foreground">
              {username.trim() === ""
                ? "Give the account a username first."
                : "The visitor mission asks people to follow this account. Only one account per event."}
            </p>
          </div>
          <Switch
            aria-label="Use for the leaderboard"
            checked={leaderboard}
            disabled={username.trim() === ""}
            onCheckedChange={setLeaderboard}
          />
        </div>

        {warning ? <p className="text-sm text-amber-600">{warning}</p> : null}

        <div className="flex gap-2">
          <Button
            type="button"
            onClick={submit}
            disabled={platformId === "" || url.trim() === "" || pending}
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
      <ConfirmDestructiveDialog
        open={confirming !== null}
        title="Delete this social link?"
        description={
          <>
            <span className="font-medium text-foreground">
              {confirming?.platform_name}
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
              deleteContentBlock(eventId, workspace, "social-media", target.id),
            );
        }}
        onCancel={() => setConfirming(null)}
      />
    </Card>
  );
}
