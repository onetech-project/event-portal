import { PointSettingsForm } from "@/components/admin/settings/point-settings-form";
import { PageHeading } from "@/components/ui/feedback";
import { adminFetch } from "@/lib/server/api";
import type { PointSettings } from "@/types/points/admin";

/**
 * The event's point configuration (FR-065 to FR-074).
 *
 * Every event carries a complete configuration from the moment it exists
 * (FR-074), so this read never legitimately misses — a failure here is a bug,
 * not an empty state to render.
 */
export default async function PointSettingsPage() {
  const settings = await adminFetch<PointSettings>("/admin/point-settings");

  return (
    <div className="mx-auto w-full max-w-xl p-4">
      <PageHeading
        title="Points"
        subtitle="How sales and booth visits earn points at this event."
      />
      <PointSettingsForm settings={settings} />
    </div>
  );
}
