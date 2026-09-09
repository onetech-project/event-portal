"use client";

import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { useSyncExternalStore } from "react";

import { Button } from "@/components/ui/button";

/**
 * Switches a staff surface between the dark design and light.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT RENDERS NOTHING UNTIL MOUNTED, AND THAT IS NOT A LOADING STATE.
 *
 * The chosen theme lives in `localStorage`, which the server cannot read — so
 * the server renders one icon and the client would render the other, and React
 * reports a hydration mismatch. Waiting for mount is the documented way round
 * it. A placeholder of the same size holds the space so the header does not
 * jump.
 * ─────────────────────────────────────────────────────────────────────────────
 */
/**
 * `true` once the component is running in the browser.
 *
 * `useSyncExternalStore` rather than `useState` + `useEffect`: the effect
 * version sets state synchronously on mount, which `react-hooks` refuses as a
 * cascading render — rightly, since it renders the whole header twice. This
 * hook is React's own answer to "the server and the client disagree": the
 * server snapshot is `false`, the client's is `true`, and nothing re-renders
 * beyond the one hydration pass that was going to happen anyway.
 */
const subscribe = () => () => {};
function useMounted(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}

export function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const mounted = useMounted();

  const dark = resolvedTheme === "dark";

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="size-9 rounded-full bg-foreground/5"
      // Disabled rather than absent before mount: the button keeps its place in
      // the header, and pressing it would toggle from a theme we cannot yet see.
      disabled={!mounted}
      onClick={() => setTheme(dark ? "light" : "dark")}
    >
      {mounted && !dark ? (
        <Moon aria-hidden className="size-4" />
      ) : (
        <Sun aria-hidden className="size-4" />
      )}
      <span className="sr-only">
        {mounted && !dark ? "Switch to dark theme" : "Switch to light theme"}
      </span>
    </Button>
  );
}
