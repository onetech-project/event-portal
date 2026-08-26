"use client";

import { Info } from "lucide-react";
import { DynamicIcon, dynamicIconImports } from "lucide-react/dynamic";
import type { IconName } from "lucide-react/dynamic";

import { BRAND_ICONS } from "@/components/ui/brand-icons";

/**
 * Renders an icon by its catalog value.
 *
 * Spec 009 shipped one catalog and bare keys; spec 024 added a second and the
 * qualified `"<catalog>:<key>"` form. Both are accepted here, and a BARE key
 * still means lucide — that is not a courtesy, it is what lets every icon value
 * stored before spec 024 keep rendering with no data migration (SC-011).
 *
 * The two catalogs resolve differently, and the asymmetry is deliberate:
 *
 *   lucide — DynamicIcon's per-icon lazy chunks, so the full 2,000+ set never
 *            enters the page bundle.
 *   brand  — a static map, because react-icons ships no dynamic import map. Every
 *            entry is real bundle weight, which is why that catalog is curated
 *            rather than generated wholesale. See components/ui/brand-icons.tsx.
 *
 * An unresolvable value falls back to Info rather than rendering nothing, so a
 * link built around the mark keeps a visible, clickable target (FR-010). The
 * server refuses unknown values at write time, so this is a read-side guard for
 * a catalog that shrank under stored data.
 */
export function ContentIcon({
  name,
  className,
}: {
  name: string | null;
  className?: string;
}) {
  if (name === null || name === "") return null;

  const separator = name.indexOf(":");
  const catalog = separator >= 0 ? name.slice(0, separator) : "lucide";
  const key = separator >= 0 ? name.slice(separator + 1) : name;

  if (catalog === "brand") {
    const Brand = BRAND_ICONS[key];
    if (!Brand) return <Info aria-hidden className={className} />;
    return <Brand aria-hidden className={className} />;
  }

  // Anything that is not the brand catalog is treated as lucide — including an
  // unrecognized prefix, which then fails the membership check below and falls
  // back, rather than being silently accepted.
  if (catalog !== "lucide" || !(key in dynamicIconImports)) {
    return <Info aria-hidden className={className} />;
  }

  // No `fallback` prop: it would also render during the icon's lazy load,
  // flashing Info before every glyph. Rendering nothing until loaded is calmer,
  // and load failures (network-level only, since membership is pre-checked)
  // then omit the icon rather than break the page.
  return <DynamicIcon name={key as IconName} aria-hidden className={className} />;
}
