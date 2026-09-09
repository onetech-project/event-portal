import { BrandForm } from "@/components/admin/settings/brand-form";
import { PageHeading } from "@/components/ui/feedback";
import { readBrandColor } from "@/lib/server/session";

/**
 * The event's brand colour (FR-057).
 *
 * Read from the session cookie rather than the API, because that is what the
 * workspace around it is actually wearing — showing the stored value while the
 * chrome renders a different one would be the more confusing of the two
 * staleness bounds. The write path goes to the API and invalidates the cached
 * event lists after commit (FR-058).
 */
export default async function BrandPage() {
  const color = await readBrandColor();

  return (
    <div className="mx-auto w-full max-w-xl p-4">
      <PageHeading
        title="Branding"
        subtitle="The colour this event's workspaces and guest pages are drawn in."
      />
      <BrandForm color={color} />
    </div>
  );
}
