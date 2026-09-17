/**
 * The title card the leaderboard opens on (spec 029 FR-002, design node 928-1919).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NO MOTION LIBRARY. THE FADE IS A CSS CLASS (research R19).
 *
 * The request named framer-motion. A fade-in and a hold are exactly what
 * `tw-animate-css` — already installed, already used by the staff podium —
 * does, and a 40 kB dependency for one opacity transition is a cost every
 * visitor's phone pays at the venue. The HOLD lives in `LeaderboardExperience`,
 * which owns the timer; this renders the words.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * `motion-safe:` on every class, so a reader who has asked their system for
 * reduced motion gets the words without the movement — and the experience skips
 * this card for them altogether.
 */
export function LeaderboardIntro() {
  return (
    <section
      aria-labelledby="leaderboard-intro-title"
      className="flex min-h-dvh flex-1 items-center justify-center px-6"
    >
      <h1
        id="leaderboard-intro-title"
        // `font-display` is Overlock (FR-078, design node 928-1919) — the one
        // place on the visitor surface that is not Outfit. `font-black`, not
        // `font-extrabold`: Overlock has no 800, and asking for one leaves the
        // browser to synthesise a weight that does not exist.
        className="bg-linear-to-r from-[#cb1c4f] via-[#98153b] to-[#861032] bg-clip-text text-center font-display text-5xl leading-tight font-black text-transparent motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-95 motion-safe:duration-1000 sm:text-7xl lg:text-[96px]"
      >
        {/* Two lines as drawn, and one heading to a screen reader. The space
            between the spans is what keeps the text "Welcome to Millions Vault"
            rather than "Welcome toMillions Vault". */}
        <span className="block">Welcome to</span>{" "}
        <span className="block">Millions Vault</span>
      </h1>
    </section>
  );
}
