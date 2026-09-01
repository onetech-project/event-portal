"use client";

import { useEffect, useState } from "react";
import { dynamicIconImports } from "lucide-react/dynamic";

import type { IconData } from "@/lib/icons/icon-data";

/**
 * The icon catalogue the picker searches, loaded on demand.
 *
 * Cross-cutting rather than domain-owned (frontend-architecture-refactor FR-033e-vi): the picker is
 * the only consumer today, but nothing about a catalogue of glyphs belongs to
 * events, orders or tickets.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * **The imports below must stay dynamic.** `icons-data.ts` is 285KB of
 * generated data; a static import pulls the whole catalogue into the admin
 * bundle for every screen that renders a form, with no error and no failing
 * test to say so. It is loaded when a picker actually opens, and not before.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function useIconsData(includeBrands = false) {
  const [icons, setIcons] = useState<IconData[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let isMounted = true;

    const loadIcons = async () => {
      setIsLoading(true);

      const { iconsData } = await import("@/lib/icons/icons-data");
      const brands = includeBrands
        ? (await import("@/lib/icons/brand-icons-data")).brandIconsData
        : [];
      if (isMounted) {
        const lucide = iconsData.filter((icon: IconData) => {
          return icon.name in dynamicIconImports;
        });
        // Brands first: they are the handful an admin is actually looking for on
        // a platform, and burying them behind 2,000 lucide glyphs would make the
        // catalog technically complete and practically unusable.
        setIcons([
          ...brands.map((b) => ({
            name: `brand:${b.name}`,
            categories: ["brands"],
            tags: b.tags,
          })),
          ...lucide,
        ]);
        setIsLoading(false);
      }
    };

    loadIcons();

    return () => {
      isMounted = false;
    };
  }, [includeBrands]);

  return { icons, isLoading };
}
