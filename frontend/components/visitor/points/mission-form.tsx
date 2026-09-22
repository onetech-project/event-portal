"use client";

import { Image as ImageIcon, Link as LinkIcon, Target } from "lucide-react";
import { useRouter } from "next/navigation";
import {
  type ComponentType,
  type ReactNode,
  useState,
  useTransition,
} from "react";

import { FormErrorAlert } from "@/components/shared/form-error-alert";
import { SuccessModal } from "@/components/shared/success-modal";
import { Button } from "@/components/ui/button";
import { StatusAlert } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import { useFormErrors } from "@/hooks/useFormErrors";
import { hasFieldErrors } from "@/lib/form-errors";
import { formatPoints } from "@/lib/points/format-points";
import { uploadStoryProofs } from "@/lib/points/upload-story-proofs";
import { isLink } from "@/lib/url";
import { INVALID_STORY_LINK, MISSING_STORY_LINK } from "@/schema/points/story";
import { submitStory } from "@/services/points/visitor/submit-story";
import type {
  MissionAccounts,
  MissionState,
  StoryProofRole,
} from "@/types/points/visitor";

import { ProofSlot } from "./proof-slot";

/*
  The one name this form has an error SLOT for (FR-016b): the link box. The
  three proofs have none — a refusal naming one of them, or naming nothing, is
  the form's alert.
*/
const RENDERED = ["story_link"] as const;

/**
 * Claiming the Instagram Story mission (spec 029 FR-043–FR-055, design nodes
 * 548-1793, 551-2139).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE UPLOAD HAPPENS ON SUBMIT, NOT ON PICK.
 *
 * Choosing a photograph mints nothing and stores nothing. Uploading at pick
 * time would leave three objects and three unclaimed `uploads` rows behind
 * every visitor who opened this page and wandered off — and a venue produces a
 * great many of those. The cost is that the wait lands on the button, which is
 * where the visitor is already waiting.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * A visitor who cannot claim is told WHY and cannot press (research R25): the
 * state comes from `/me`, computed by the API, so the page and the refusal it
 * would receive cannot disagree.
 */
export function MissionForm({
  eventId,
  slug,
  state,
  pointsPerUpload,
  eventName,
  accounts,
}: Readonly<{
  eventId: string;
  slug: string;
  state: MissionState;
  pointsPerUpload: string;
  /** The event's own name — the "Jive" half of "Must tag Jive and Manjo". */
  eventName: string;
  /** Who to follow and tag, from the mission's payload (FR-080). */
  accounts: MissionAccounts;
}>) {
  const router = useRouter();
  const [files, setFiles] = useState<Partial<Record<StoryProofRole, File>>>({});
  const [link, setLink] = useState("");
  // What sits under the link box: the client's own check, or the API's
  // objection to the link, placed there by the refusal below.
  const [linkError, setLinkError] = useState<string | null>(null);
  const refusal = useFormErrors({
    rendered: RENDERED,
    place: (_name, sentence) => setLinkError(sentence),
  });
  const [awarded, setAwarded] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const open = state === "open";

  /*
    WHO THIS MISSION IS ABOUT (FR-080), composed once here rather than written
    into the labels. Both accounts were literals in this file until 2026-09-16 —
    "@jive.expo" and "@manjoindonesia", on a product sold to more than one event.

    An event that has marked no account leaves `follow_event` empty, and the
    proof asks for "our Instagram": the mission still wants its three proofs, so
    an unfilled field costs a sentence rather than a requirement.
  */
  const followEvent =
    accounts.follow_event === ""
      ? { label: "our Instagram", hint: "our Instagram" }
      : {
          label: `@${accounts.follow_event}`,
          hint: `Instagram @${accounts.follow_event}`,
        };
  const tagging = `Must tag ${eventName} and ${accounts.platform_name}`;
  const complete =
    files.follow_event !== undefined &&
    files.follow_platform !== undefined &&
    files.story !== undefined;
  /*
    THE LINK IS REQUIRED (FR-045, tightened 2026-09-22).

    It was optional, and the duplicate rule is what could not survive that: one
    story may be claimed once (FR-062), and the rule compares a key derived from
    the link — so a claim carrying none collided with nothing, and a visitor
    could spend a whole day's allowance on one post by leaving the box empty.

    Two separate states, because they are two different mistakes and only one of
    them names something the visitor has done: an EMPTY box has nothing to
    correct, and a filled one that is not an address does.
  */
  const linkGiven = link.trim() !== "";
  const linkValid = linkGiven && isLink(link);

  function attach(role: StoryProofRole, file: File | null) {
    setFiles((current) => ({ ...current, [role]: file ?? undefined }));
  }

  function submit() {
    if (!complete) return;
    if (!linkValid) {
      setLinkError(linkGiven ? INVALID_STORY_LINK : MISSING_STORY_LINK);
      return;
    }
    refusal.clear();
    setLinkError(null);

    startTransition(async () => {
      const uploaded = await uploadStoryProofs(eventId, {
        follow_event: files.follow_event!,
        follow_platform: files.follow_platform!,
        story: files.story!,
      });
      if ("error" in uploaded) {
        // A token that no longer verifies sends the visitor back to the board
        // with the dialog open, rather than leaving them on a page they cannot
        // use (FR-042).
        if (uploaded.identify) {
          router.replace(
            `/events/${encodeURIComponent(slug)}/leaderboard?view=board&identify=1`,
          );
          return;
        }
        refusal.apply({ status: "error", message: uploaded.error });
        return;
      }

      const result = await submitStory(eventId, {
        story_link: link.trim(),
        follow_event: uploaded.proofs.uploads.follow_event,
        follow_platform: uploaded.proofs.uploads.follow_platform,
        story: uploaded.proofs.uploads.story,
      });
      if (result.status === "success" && result.submission) {
        setAwarded(result.submission.points_awarded);
        return;
      }
      if (result.identify) {
        router.replace(
          `/events/${encodeURIComponent(slug)}/leaderboard?view=board&identify=1`,
        );
        return;
      }
      // The link's refusal goes under the box it was typed into; anything else
      // — a proof the API would not take, a closed mission — is the alert.
      refusal.apply(
        result.message || hasFieldErrors(result)
          ? result
          : { ...result, message: "Something went wrong. Please try again." },
      );
    });
  }

  return (
    <div className="flex flex-col gap-6">
      {/*
        ONE CARD HOLDS THE WHOLE MISSION (design nodes 548-2014, 694-2524).

        `bg-card` rather than the design's literal `#151a26`: in this route group
        that token IS that colour (`leaderboard-theme` in globals.css), and a
        hex here would be a second place to change it when the board is
        re-themed — which is exactly how two surfaces in one theme drift apart.
      */}
      <section className="flex flex-col gap-6 rounded-[20px] border bg-card p-6 shadow-[0_20px_20px_rgba(0,0,0,0.4)]">
        {/* The instruction, against the crimson rule the design draws (FR-043). */}
        <p className="border-l-[3px] border-primary pl-3 text-[13px] leading-[19.5px] text-muted-foreground">
          Complete this mission to earn +{formatPoints(pointsPerUpload)} Points!
          Make sure you submit the correct proof for the points to be validated
          by the system.
        </p>

        {open ? null : <StatusAlert>{NOTICES[state]}</StatusAlert>}
        <FormErrorAlert errors={refusal.unplaced} />

        <Objective label="OBJECTIVE 01: FOLLOW ACCOUNTS" icon={Target}>
          <ProofSlot
            label={`1. Proof of Following ${followEvent.label}`}
            /*
              THE HINT IS DERIVED FROM THE LABEL, clarified 2026-09-16. The two
              design frames disagree about which account belongs to which line —
              548-1793 pairs "@jive.expo" with a hint naming @jive_live, and
              551-2139 pairs it with @manjo — and a hint naming the wrong
              account sends a visitor to follow somebody else. One value feeding
              both is what makes them unable to contradict.
            */
            hint={`Screenshot showing you have followed ${followEvent.hint}.`}
            file={files.follow_event ?? null}
            onPick={(file) => attach("follow_event", file)}
            disabled={!open || pending}
          />
          <ProofSlot
            label={`2. Proof of Following @${accounts.follow_platform}`}
            hint={`Screenshot showing you have followed Instagram @${accounts.follow_platform}.`}
            file={files.follow_platform ?? null}
            onPick={(file) => attach("follow_platform", file)}
            disabled={!open || pending}
          />
        </Objective>

        <Objective label="OBJECTIVE 02: UPLOAD STORY" icon={ImageIcon}>
          <ProofSlot
            label="3. Proof of Uploading Story"
            requirement={tagging}
            hint="Screenshot of your fun story at the venue (make sure to tag our account)."
            file={files.story ?? null}
            onPick={(file) => attach("story", file)}
            disabled={!open || pending}
          />

          {/* REQUIRED (FR-045, tightened 2026-09-22). What it buys is the
              duplicate check — the rule that stops one story being claimed
              twice has nothing to compare on a claim that names no story. */}
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-baseline gap-2">
              <label
                htmlFor="story_link"
                className="text-sm font-bold text-foreground"
              >
                4. Your Story Link
                {/* The marker the rest of the product uses for a mandatory
                    field, with the screen-reader half beside it — a visitor who
                    cannot see the asterisk still has to be told this is not
                    something they may skip. */}
                <span aria-hidden className="ml-0.5 text-primary">
                  *
                </span>
                <span className="sr-only"> (required)</span>
              </label>
              <span className="text-xs font-medium text-primary">
                ({tagging})
              </span>
            </div>
            {/* The link icon sits INSIDE the field (node 548-2103), so the input
                carries the padding rather than a wrapper with a border of its
                own — two borders around one control is how a field ends up
                looking disabled. */}
            <div className="relative">
              <LinkIcon
                aria-hidden
                className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                id="story_link"
                type="url"
                name="story_link"
                inputMode="url"
                placeholder="https://instagram.com/stories/..."
                value={link}
                required
                disabled={!open || pending}
                aria-invalid={linkError !== null}
                className="h-13 rounded-xl bg-black/30 pl-11"
                onChange={(event) => {
                  const next = event.target.value;
                  setLink(next);
                  /*
                    TYPED AND THEN CLEARED is a state the visitor produced and
                    can act on, so it is named rather than left as a dead
                    button — a visitor with three proofs attached and nothing
                    to press has no way to learn that the box below is the
                    reason.

                    An UNTOUCHED box still says nothing. Scolding a field
                    nobody has reached yet is how a form teaches somebody to
                    ignore what it says.
                  */
                  setLinkError(next.trim() === "" ? MISSING_STORY_LINK : null);
                }}
              />
            </div>
            {linkError !== null ? (
              <p role="alert" className="text-xs text-destructive">
                {linkError}
              </p>
            ) : null}
          </div>
        </Objective>

        {/*
          THE DESIGN'S BUTTON IS A LIT OUTLINE, NOT A SOLID FILL (node 548-2130):
          a translucent crimson wash, a crimson border and crimson text, with a
          glow outside and another inset. `Button`'s own variants have no such
          shape, and adding one for a single screen would put a visitor style in
          a component every staff surface shares — so the classes live here.
        */}
        <Button
          type="button"
          onClick={submit}
          // Three proofs AND a link that parses, or nothing to press: a visitor
          // must not spend a venue's signal on a submission that cannot succeed.
          // `linkValid` is false for an empty box now, so the button stays
          // unavailable until the story is named.
          disabled={!open || !complete || !linkValid || pending}
          className="h-auto w-full rounded-xl border border-[#ea3268] bg-primary/20 py-[18px] text-base font-extrabold text-primary shadow-[0_4px_25px_rgba(203,28,79,0.4),inset_0_4px_12px_rgba(203,28,79,0.4)] hover:bg-primary/30 disabled:opacity-50"
        >
          SUBMIT YOUR DATA
        </Button>
      </section>

      <SuccessModal
        open={awarded !== null}
        title="Mission Completed!"
        description={`+${formatPoints(awarded ?? pointsPerUpload)} Points`}
        // Back to the BOARD, and with `view=board` so the arrival does not
        // replay the intro at somebody who has just claimed (FR-048, R20).
        onDone={() =>
          router.replace(
            `/events/${encodeURIComponent(slug)}/leaderboard?view=board`,
          )
        }
      />
    </div>
  );
}

/**
 * One objective's panel (design nodes 548-2018, 548-2067).
 *
 * The cyan is `--highlight`, the token this theme already gives the design's
 * `#00d2ff` — the same colour the standing card's progress pill wears, so the
 * board and the mission agree about what "a thing to do" looks like.
 *
 * The heading's glyph is a lucide icon rather than the design's Font Awesome
 * character: the file draws it as TEXT in a font this application does not
 * ship, and shipping one for two glyphs would cost every visitor a download to
 * render two decorations.
 */
function Objective({
  label,
  icon: Icon,
  children,
}: Readonly<{
  label: string;
  icon: ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  children: ReactNode;
}>) {
  return (
    <section
      aria-label={label}
      className="flex flex-col gap-4 rounded-xl border border-highlight/20 bg-black/20 p-4"
    >
      <h2 className="flex items-center gap-2 text-[11px] font-extrabold tracking-[1.1px] text-highlight uppercase">
        <Icon aria-hidden className="size-3" />
        {label}
      </h2>
      {children}
    </section>
  );
}

/**
 * What a visitor who cannot claim is told, by why (research R25).
 *
 * Every one of them names the visitor's next step, or says plainly that there
 * is none. A single "you cannot submit" would leave somebody who simply has not
 * been scanned in yet with no idea that walking to the gate fixes it.
 */
const NOTICES: Record<MissionState, string> = {
  open: "",
  off: "This event is not accepting story submissions.",
  not_started: "The challenge hasn't started yet.",
  ended: "The challenge has ended. Submissions are closed.",
  not_admitted:
    "This mission opens once your ticket has been scanned at the entrance.",
  limit_reached:
    "Daily submission limit reached. You can submit again tomorrow.",
};
