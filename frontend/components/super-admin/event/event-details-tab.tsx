import { ActivitiesCard } from "@/components/super-admin/event/activities-card";
import type { EventContent } from "@/components/super-admin/event/content-block-form";
import { EventForm } from "@/components/super-admin/event/event-form";
import { GuestStarsCard } from "@/components/super-admin/event/guest-stars-card";
import { GuidelinesCard } from "@/components/super-admin/event/guidelines-card";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { EventWorkspace } from "@/services/event/save-event";
import type { EventAdminView } from "@/types/event/event";

/**
 * The Event details TAB: the event's own fields, and the three content lists
 * that describe it (spec 027 FR-251).
 *
 * ═════════════════════════════════════════════════════════════════════════════
 * TWO SAVE MODELS ON ONE TAB, AND THE DIFFERENCE IS NOT COSMETIC.
 *
 *   - THE FORM writes when Save is pressed. Nothing typed into it exists
 *     anywhere until then.
 *   - THE THREE LISTS below write PER BLOCK, as each row is added, edited or
 *     removed. They have already saved by the time the operator looks away.
 *
 * The failure this guards against: an organiser fills in the form, adds an
 * activity, and leaves — with the activity saved and the form discarded. So the
 * sections say which they are, out loud, rather than relying on an operator
 * noticing that one group has a Save button and the others do not.
 * ═════════════════════════════════════════════════════════════════════════════
 *
 * Activities, guest stars and guidelines moved here from the Terms tab, which
 * now holds only the terms. They belong beside the event's own fields because
 * they describe the SAME thing — what the event is — while the terms are a
 * document a guest accepts.
 */
export function EventDetailsTab({
  event,
  workspace,
  content,
}: Readonly<{
  event: EventAdminView;
  workspace: EventWorkspace;
  content: EventContent;
}>) {
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Event details</CardTitle>
        </CardHeader>
        {/*
          The CARD belongs to the tab, not to the form: the same `EventForm` is
          rendered inside a dialog on the list page, and a form carrying its own
          card would nest one inside the other there (FR-252).
        */}
        <CardContent>
          <p className="mb-4 text-xs text-muted-foreground">
            These fields are saved together when you press Save changes.
          </p>
          <EventForm event={event} workspace={workspace} />
        </CardContent>
      </Card>

      <div>
        <h2 className="mb-2 text-sm font-semibold">Event page sections</h2>
        <p className="mb-4 text-xs text-muted-foreground">
          Each entry below is saved on its own, as soon as you add, change or
          remove it — there is no Save button for this group.
        </p>
        <div className="space-y-6">
          <ActivitiesCard
            eventId={event.id}
            workspace={workspace}
            blocks={content.activities}
          />
          <GuestStarsCard
            eventId={event.id}
            workspace={workspace}
            blocks={content.guestStars}
          />
          <GuidelinesCard
            eventId={event.id}
            workspace={workspace}
            blocks={content.guidelines}
          />
        </div>
      </div>
    </div>
  );
}
