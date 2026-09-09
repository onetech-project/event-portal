/**
 * What stands in for the sign-in form while it waits for the URL.
 *
 * Every login route is a static page, and the form reads `next` and `reason`
 * through `useSearchParams`, which suspends during prerender. This is the
 * boundary's fallback.
 *
 * It is shaped to the form rather than being a spinner, and it repeats the
 * form's own measurements — the same card, the same 51px fields, the same
 * button height. A fallback that does not match what replaces it makes the page
 * jump on every load, which is the thing FR-024b exists to prevent and the
 * reason this file is worth the duplication.
 *
 * A server component with no state: there is nothing here to interact with.
 */
export function LoginFormFallback() {
  return (
    <div
      className="w-full max-w-[400px] rounded-[24px] border border-white/8 bg-[#151a26] px-6 py-8 shadow-[0_20px_20px_rgba(0,0,0,0.5)]"
      aria-busy
    >
      <div className="flex flex-col items-center gap-2" aria-hidden>
        <Bar className="h-6 w-48" />
        <Bar className="h-4 w-64" />
      </div>

      <div className="flex flex-col gap-4 pt-8" aria-hidden>
        <FieldSkeleton />
        <FieldSkeleton />
        <div className="pt-2">
          <Bar className="h-[51px] w-full rounded-[12px]" />
        </div>
        <Bar className="mt-4 h-8 w-full" />
      </div>

      <span className="sr-only">Loading the sign-in form…</span>
    </div>
  );
}

function FieldSkeleton() {
  return (
    <div className="flex flex-col gap-2">
      <Bar className="h-3 w-20" />
      <Bar className="h-[51px] w-full rounded-[12px]" />
    </div>
  );
}

/** One shimmering placeholder, in the screen's own palette. */
function Bar({ className }: Readonly<{ className: string }>) {
  return (
    <div
      data-slot="skeleton"
      className={`animate-pulse rounded-md bg-white/8 ${className}`}
    />
  );
}
