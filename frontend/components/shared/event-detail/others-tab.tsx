import { BrandForm } from "@/components/admin/settings/brand-form";
import { LogoUpload } from "@/components/shared/event-detail/logo-upload";
import { PrefixForm } from "@/components/shared/event-detail/prefix-form";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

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
  color,
  logoUrl,
  prefix,
}: Readonly<{
  eventId: string;
  color: string | null;
  logoUrl: string | null;
  prefix: string;
}>) {
  /*
    It forwards no workspace any more (spec 030 FR-029). Each form below reads
    it from the address, which is the same fact this component used to restate:
    an Admin's surface carries no event id — theirs comes from the session,
    which is what keeps another event's identity unaddressable from that
    workspace — and a Super Admin's carries the event in the URL.
  */
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Brand colour</CardTitle>
        </CardHeader>
        <CardContent>
          <BrandForm color={color} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Logo</CardTitle>
        </CardHeader>
        <CardContent>
          <LogoUpload eventId={eventId} currentUrl={logoUrl} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Visitor prefix</CardTitle>
        </CardHeader>
        <CardContent>
          <PrefixForm prefix={prefix} />
        </CardContent>
      </Card>
    </div>
  );
}
