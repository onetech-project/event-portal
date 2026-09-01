"use client";

import { useEffect, useState } from "react";

/**
 * Whether the returned ref's element is currently clipping its own content
 * horizontally — the only way to know, since `truncate` leaves no trace in the
 * DOM. Returns a callback ref so the measurement starts the moment the element
 * mounts. `content` is what the element renders: it re-measures when the text
 * changes, which a resize alone would not catch.
 */
export function useIsTruncated<T extends HTMLElement>(
  content: string,
): [(node: T | null) => void, boolean] {
  const [node, setNode] = useState<T | null>(null);
  const [truncated, setTruncated] = useState(false);

  useEffect(() => {
    if (node === null) return;

    // A pixel of slack: scrollWidth rounds up while clientWidth rounds down, so
    // a fractional layout reads as one pixel of overflow with nothing hidden.
    const measure = () => setTruncated(node.scrollWidth - node.clientWidth > 1);

    measure();

    // The card is fluid, so the same heading clips at one width and fits at the
    // next. Observing the element itself covers both the viewport resizing and
    // the sidebar column reflowing beside it.
    const observer = new ResizeObserver(measure);
    observer.observe(node);

    // The first paint measures the fallback face; the webfont it swaps in is a
    // different width, which can flip the answer either way.
    let live = true;
    void document.fonts?.ready.then(() => {
      if (live) measure();
    });

    return () => {
      live = false;
      observer.disconnect();
    };
  }, [node, content]);

  return [setNode, truncated];
}
