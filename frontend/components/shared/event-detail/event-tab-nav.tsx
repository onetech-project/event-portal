"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  type EventTab,
  type EventTabId,
  visibleEventTabs,
} from "@/lib/event-detail/tabs";
import { cn } from "@/lib/utils";

/**
 * The event detail's tab navigation (spec 027 FR-230, FR-237, FR-239).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE DESIGN SYSTEM'S `Tabs`, AND STILL LINKS. BOTH HALVES MATTER.
 *
 * `components/ui/tabs.tsx` already carries a `line` variant and a vertical
 * orientation with an animated indicator, so a hand-rolled rail is duplication
 * the design system exists to prevent (FR-237).
 *
 * But the TAB MUST STAY IN THE URL (FR-230). `/admin` redirects to this page
 * (FR-222), so a tab held only in React state would put an Admin's entire
 * workspace behind one unaddressable screen — and it would look correct in
 * every screenshot. `Tabs` is Base UI, whose parts take a `render` prop, so
 * each trigger renders as a `Link`. Navigation stays an anchor; only the
 * presentation comes from the component.
 *
 * TWO RAILS, ONE SHOWN AT A TIME BY CSS, and that is deliberate (FR-239).
 *
 * Orientation is a JavaScript prop — it decides the indicator's edge and the
 * arrow-key direction — so it cannot be switched by a media query. Choosing it
 * from a hook instead makes the FIRST PAINT wrong on one of the two: the shared
 * `useIsMobile` reports "not mobile" until its effect runs, so a phone painted a
 * vertical rail and flipped to horizontal a frame later.
 *
 * Rendering both and hiding one with `display: none` is correct in the first
 * paint, needs no JavaScript to stay correct, and keeps the hidden rail out of
 * the accessibility tree — `hidden` removes it, so nothing is announced twice.
 * The cost is seven extra anchors in the DOM, which is the cheaper side of this
 * trade.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function EventTabNav({
  basePath,
  active,
  isAdmin,
}: {
  /** `/super-admin/events/<id>` or `/admin/event`. */
  basePath: string;
  active: EventTabId;
  isAdmin: boolean;
}) {
  const tabs = visibleEventTabs({ isAdmin });

  return (
    <>
      {/*
        THE SWITCH IS AT `lg`, matching the shell's grid exactly. It was at the
        shared hook's 768px, which left every width from 768 to 1023 rendering a
        vertical rail inside a layout that had not yet become two columns.
      */}
      <div className="lg:hidden">
        <HorizontalRail basePath={basePath} active={active} tabs={tabs} />
      </div>

      {/*
        STICKY, so the rail stays put while a long tab body scrolls past it.
        `self-start` is what stops the grid stretching this cell to the row's
        full height, which would make `sticky` a no-op — the element would have
        nowhere to travel within its own box.
      */}
      <div className="hidden lg:sticky lg:top-6 lg:block lg:self-start">
        <Tabs value={active} orientation="vertical" aria-label="Event sections">
          <TabsList variant="line" className="w-full items-start">
            {tabs.map((tab) => (
              <RailTrigger key={tab.id} tab={tab} basePath={basePath} />
            ))}
          </TabsList>
        </Tabs>
      </div>
    </>
  );
}

/**
 * The narrow-screen rail: a horizontal strip with no scrollbar, a fade and a
 * chevron at each end, shown only while it can scroll that way (FR-239).
 */
function HorizontalRail({
  basePath,
  active,
  tabs,
}: {
  basePath: string;
  active: EventTabId;
  tabs: EventTab[];
}) {
  const strip = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const measure = useCallback(() => {
    const el = strip.current;
    if (!el) return;
    // A pixel of slack: fractional layout means `scrollLeft` rarely reaches
    // `scrollWidth - clientWidth` exactly, and an arrow that never disappears
    // at the end is worse than one that disappears a pixel early.
    setCanScrollLeft(el.scrollLeft > 1);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
  }, []);

  useEffect(() => {
    const el = strip.current;
    if (!el) return;

    /*
      FR-239: the ACTIVE tab is scrolled into view on load.

      FR-230 makes a tab linkable, and a deep link that lands with its own
      selection off-screen looks like a link that went somewhere else. `nearest`
      rather than `center`: centring the last tab strands empty space beside it
      and hides the ones before, where nudging it inside the edge keeps the rail
      readable as a sequence.
    */
    el.querySelector('[aria-selected="true"]')?.scrollIntoView({
      inline: "nearest",
      block: "nearest",
    });

    measure();
    el.addEventListener("scroll", measure, { passive: true });

    // Labels do not change, but the viewport does — and a rail that fits at one
    // width overflows at another.
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => {
      el.removeEventListener("scroll", measure);
      observer.disconnect();
    };
  }, [measure, active]);

  /**
   * Scrolls to the next CLIPPED tab's edge, bringing it fully into view.
   *
   * Not a fixed distance and not a screen-width: both leave a tab bisected at
   * the new edge, which is the look the chevrons exist to remove — the same
   * defect, moved to the other side.
   */
  const step = useCallback((direction: -1 | 1) => {
    const el = strip.current;
    if (!el) return;

    const left = el.scrollLeft;
    const right = left + el.clientWidth;
    const items = Array.from(el.querySelectorAll<HTMLElement>("[role=tab]"));

    const target =
      direction === 1
        ? // The first tab whose right edge is past the visible area.
          items.find((item) => item.offsetLeft + item.offsetWidth > right + 1)
        : // The last tab whose left edge is before it.
          [...items].reverse().find((item) => item.offsetLeft < left - 1);

    if (!target) return;
    el.scrollTo({
      left:
        direction === 1
          ? target.offsetLeft + target.offsetWidth - el.clientWidth
          : target.offsetLeft,
      behavior: "smooth",
    });
  }, []);

  return (
    <div className="relative">
      <div
        ref={strip}
        // `no-scrollbar`: the strip scrolls, the bar is hidden. A scrollbar
        // under a seven-item rail is most of the rail's height.
        className="no-scrollbar overflow-x-auto"
      >
        <Tabs
          value={active}
          orientation="horizontal"
          aria-label="Event sections"
        >
          <TabsList variant="line" className="w-max">
            {tabs.map((tab) => (
              <RailTrigger key={tab.id} tab={tab} basePath={basePath} />
            ))}
          </TabsList>
        </Tabs>
      </div>

      <EdgeControl side="left" shown={canScrollLeft} onPress={() => step(-1)} />
      <EdgeControl
        side="right"
        shown={canScrollRight}
        onPress={() => step(1)}
      />
    </div>
  );
}

/**
 * A fade and a chevron at one end of the strip, shown only while it can scroll
 * that way (FR-239).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * `aria-hidden` AND OUTSIDE THE TAB ORDER, deliberately.
 *
 * A keyboard user scrolls this rail by moving focus through the tabs, which the
 * browser does natively — a focusable chevron would add two stops before every
 * tab list offering nothing the arrow keys do not already do.
 *
 * THAT IS ONLY SAFE WHILE NOTHING IS REACHABLE BY CHEVRON ALONE. Every tab is a
 * link in the document and every one is focusable; the scroll is a consequence
 * of focus rather than a prerequisite for it. A change that puts something
 * behind these which is not otherwise reachable invalidates this, and they must
 * become focusable then.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The fade is NOT painted when nothing is clipped: a permanent gradient over a
 * rail that fits reads as a rendering fault rather than as a hint.
 */
function EdgeControl({
  side,
  shown,
  onPress,
}: {
  side: "left" | "right";
  shown: boolean;
  onPress: () => void;
}) {
  if (!shown) return null;

  const Icon = side === "left" ? ChevronLeft : ChevronRight;

  return (
    <button
      type="button"
      aria-hidden
      tabIndex={-1}
      onClick={onPress}
      className={cn(
        "absolute inset-y-0 flex w-10 items-center",
        side === "left"
          ? "left-0 justify-start bg-gradient-to-r from-background via-background/80 to-transparent"
          : "right-0 justify-end bg-gradient-to-l from-background via-background/80 to-transparent",
      )}
    >
      <Icon className="size-4 text-muted-foreground" />
    </button>
  );
}

/** One tab, in either rail. */
function RailTrigger({ tab, basePath }: { tab: EventTab; basePath: string }) {
  return (
    <TabsTrigger
      value={tab.id}
      className="justify-start"
      // THE NAVIGATION. Without this the component would switch panels in the
      // browser and the address would never change (FR-230).
      render={<Link href={`${basePath}?tab=${tab.id}`} />}
      // Base UI assumes a native <button> and warns otherwise, because removing
      // button semantics can break forms and assistive tech. Here the trigger IS
      // an anchor on purpose — it navigates — so the assumption is told to stand
      // down rather than silenced. It also stops a stray `type="button"` being
      // stamped onto every <a>.
      nativeButton={false}
    >
      {tab.label}
    </TabsTrigger>
  );
}
