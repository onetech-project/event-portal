import { BrandForm } from "@/components/admin/settings/brand-form";
import { LogoUpload } from "@/components/shared/event-detail/logo-upload";
import { PrefixForm } from "@/components/shared/event-detail/prefix-form";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { BrandSurface } from "@/services/admin/brand";
import type { EventWorkspace } from "@/services/event/save-event";
import type { PrefixSurface } from "@/services/event/save-prefix";

/**
 * The Others TAB: the event's identity — its colour, its logo and the prefix
 * every visitor handle is stamped with (spec 027 FR-253).
 *
 * ═════════════════════════════════════════════════════════════════════════════
 * THREE SECTIONS, THREE SAVES. NOT ONE FORM.
 *
 * Each writes when IT is submitted, and none of them writes when another does.
 * Combining three tabs into one did not combine three writes, and the failure
 * this guards against is an operator changing the colour, pressing its Save,
 * and assuming the logo they also picked went with it.
 *
 * The reason they are one tab: each was a tab holding ONE control, and a tab
 * whose whole content is a single input costs more to find than to use. What
 * they have in common is that they describe what the event IS called and looks
 * like, rather than when it runs or what it sells.
 * ═════════════════════════════════════════════════════════════════════════════
 *
 * THE PREFIX WARNING IS NOT DUPLICATED HERE. `PrefixForm` says out loud that
 * handles already issued do not change — they cannot, being stamped at slot
 * creation — and that sentence belongs beside the field it is about.
 */
export function OthersTab({
  eventId,
  workspace,
  color,
  logoUrl,
  prefix,
}: Readonly<{
  eventId: string;
  workspace: EventWorkspace;
  color: string | null;
  logoUrl: string | null;
  prefix: string;
}>) {
  // The two forms below take the same surface in different shapes, because they
  // were written for different routes. An Admin's carries no event id — the
  // event comes from the session — which is what keeps another event's identity
  // unaddressable from that workspace.
  const surface =
    workspace === "admin"
      ? ({ workspace: "admin" } as const)
      : ({ workspace: "super-admin", eventId } as const);

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Brand colour</CardTitle>
        </CardHeader>
        <CardContent>
          <BrandForm color={color} surface={surface as BrandSurface} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Logo</CardTitle>
        </CardHeader>
        <CardContent>
          <LogoUpload
            eventId={eventId}
            workspace={workspace}
            currentUrl={logoUrl}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Visitor prefix</CardTitle>
        </CardHeader>
        <CardContent>
          <PrefixForm surface={surface as PrefixSurface} prefix={prefix} />
        </CardContent>
      </Card>
    </div>
  );
}
