import { SocialRow } from "@/components/layout/social-row";

/**
 * The guest-facing JIVE footer on the dark brand bar. Admin screens do not use
 * it — they have their own chrome.
 *
 * Spec 024 removed the hardcoded operator social row that used to live here. It
 * rendered on EVERY guest page, so the homepage and the event list advertised
 * the operator's own Instagram and YouTube alongside events belonging to other
 * organisers. The row is now per-event data (SocialRow), and it renders nothing
 * at all on a page that is not scoped to a single event.
 *
 * This file stays a SERVER component on purpose: `new Date().getFullYear()`
 * below is evaluated once on the server, and converting the file wholesale to a
 * client component would start evaluating it in the browser as well.
 */
export function SiteFooter() {
  return (
    <footer className="mt-auto border-t bg-ink">
      <div className="mx-auto flex min-h-24.25 max-w-7xl flex-wrap items-center justify-between gap-4 px-8 py-8">
        <p className="text-sm font-medium text-white">
          © {new Date().getFullYear()} Jive. All rights reserved.
        </p>

        <SocialRow />
      </div>
    </footer>
  );
}
