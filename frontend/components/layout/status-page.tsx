import type { ReactNode } from "react";

/**
 * The screen behind every dead end: a 404, a segment that threw, a link that
 * points at nothing.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * One shape for all of them, and that is the point.
 *
 * These states were each written where they were needed, so they drifted: a
 * destructive alert on one, a bare framework 404 on another, three different
 * page widths between them. A guest who hits two in one session should not feel
 * they have left the site — the header and footer above and below this are the
 * same ones every other page has, and what sits between them should look
 * deliberate rather than like the place the design ran out.
 *
 * Vertically centred in whatever space the chrome leaves, because a dead end
 * has no content to sit above: pinned to the top it reads as a page still
 * loading the rest of itself.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function StatusPage({
  icon,
  eyebrow,
  title,
  description,
  reference,
  children,
}: Readonly<{
  /** A lucide icon element. Sized by the disc, so pass it bare. */
  icon: ReactNode;
  /** A short code above the title — "404", "500". Decorative, never required. */
  eyebrow?: string;
  title: string;
  description: ReactNode;
  /** The server's error digest, when there is one. */
  reference?: string;
  /** Actions. Nothing here means the guest is stuck, so pass at least one. */
  children?: ReactNode;
}>) {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center px-6 py-20 text-center">
      <div
        aria-hidden
        className="flex size-16 items-center justify-center rounded-full bg-brand-surface text-brand [&_svg]:size-7"
      >
        {icon}
      </div>

      <div className="mt-6 space-y-2">
        {eyebrow ? (
          <p className="font-mono text-4xl font-semibold tracking-[0.2em] text-brand uppercase">
            {eyebrow}
          </p>
        ) : null}

        <h1 className="text-3xl font-semibold tracking-tight text-balance">
          {title}
        </h1>
      </div>

      <p className="mt-3 text-base text-pretty text-muted-foreground">
        {description}
      </p>

      {children ? (
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          {children}
        </div>
      ) : null}

      {/*
        The digest is the only handle anyone has on a production failure: the
        server logs it beside the real message, which is redacted here on
        purpose. Shown so a guest can quote it and support can find it.
      */}
      {reference ? (
        <p className="mt-10 text-xs text-muted-foreground">
          Reference{" "}
          <span className="ml-1 rounded-md bg-muted px-2 py-1 font-mono text-foreground/70">
            {reference}
          </span>
        </p>
      ) : null}
    </main>
  );
}
