"use client";

import * as React from "react";
import { LucideIcon, LucideProps } from "lucide-react";
import {
  DynamicIcon,
  dynamicIconImports,
  IconName,
} from "lucide-react/dynamic";

import { BRAND_ICONS } from "@/lib/icons/brand-icons";

interface IconProps extends LucideProps {
  name: string;
}

/**
 * Resolves an icon value from either catalog.
 *
 * lucide goes through DynamicIcon's per-icon lazy chunks, so its 2,000+ glyphs
 * never enter the bundle. Brands come from a static map because react-icons
 * ships no dynamic import map — which is exactly why that catalog is curated
 * rather than generated wholesale.
 */
const Icon = React.forwardRef<React.ComponentRef<LucideIcon>, IconProps>(
  ({ name, ...props }, ref) => {
    const separator = name.indexOf(":");
    const catalog = separator >= 0 ? name.slice(0, separator) : "lucide";
    const key = separator >= 0 ? name.slice(separator + 1) : name;

    if (catalog === "brand") {
      const Brand = BRAND_ICONS[key];
      return Brand ? <Brand {...props} /> : null;
    }
    if (!(key in dynamicIconImports)) return null;
    return <DynamicIcon name={key as IconName} {...props} ref={ref} />;
  },
);
Icon.displayName = "Icon";

export { Icon, type IconName };
