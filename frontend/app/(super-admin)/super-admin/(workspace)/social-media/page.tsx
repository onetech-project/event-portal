import { HydrationBoundary, dehydrate } from "@tanstack/react-query";

import { SocialPlatformManager } from "@/components/super-admin/event/social-platform-manager";
import { PageHeading, StatusAlert } from "@/components/ui/feedback";
import { STALE_LIVE, getQueryClient } from "@/lib/query-client";
import { queryKeys } from "@/lib/query-key";
import { ApiError, adminFetch } from "@/lib/server/api";
import type { SocialPlatform } from "@/types/event/event";

/**
 * The shared social platform master (spec 024).
 *
 * Every event draws its channels from this list, so a change here reaches every
 * event page at once — which is exactly why the surface is cached and why every
 * write invalidates it on commit.
 *
 * A server component (frontend-architecture-refactor FR-023): the read happens here, dehydrated into
 * the page's query cache (FR-005r), and the editing below is the client island. The endpoint answers with EVERY row, retired ones
 * included, because this is the only screen that can restore one.
 */
export default async function SocialMediaPage() {
  const queryClient = getQueryClient();

  try {
    // `fetchQuery`, because this page branches on the outcome (research R14).
    await queryClient.fetchQuery({
      queryKey: queryKeys.socialPlatforms,
      queryFn: () => adminFetch<SocialPlatform[]>("/super-admin/social-media"),
      staleTime: STALE_LIVE,
    });
  } catch (error) {
    return (
      <main className="mx-auto w-full max-w-4xl flex-1 px-6 py-8">
        <StatusAlert>
          {error instanceof ApiError
            ? error.message
            : "Could not load the platform list."}
        </StatusAlert>
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-4xl flex-1 space-y-8 px-6 py-8">
      <PageHeading
        title="Social media"
        subtitle="Platforms every event can link to"
      />
      <HydrationBoundary state={dehydrate(queryClient)}>
        <SocialPlatformManager />
      </HydrationBoundary>
    </main>
  );
}
