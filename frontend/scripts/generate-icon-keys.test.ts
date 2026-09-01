import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { dynamicIconImports } from "lucide-react/dynamic";
import { describe, expect, it } from "bun:test";

import { BRAND_ICONS } from "../lib/icons/brand-icons";
import { brandIconsData } from "../lib/icons/brand-icons-data";

const catalogDir = resolve(__dirname, "../../backend/internal/event/iconkeys");

function checkedIn(file: string): string[] {
  return readFileSync(resolve(catalogDir, file), "utf8").trim().split("\n");
}

// Catalog-sync drift protection (spec 009, contract §3): the checked-in file
// the backend embeds must exactly match the installed lucide-react's dynamic
// catalog. If this fails, run `bun scripts/generate-icon-keys.mjs` and commit
// the regenerated icon_keys.txt together with the lucide-react bump.
describe("icon_keys.txt catalog sync", () => {
  it("matches Object.keys(dynamicIconImports), sorted", () => {
    const installed = Object.keys(dynamicIconImports).sort();

    expect(checkedIn("icon_keys.txt")).toEqual(installed);
  });
});

// Spec 024 adds a SECOND catalog. This block is deliberately separate from the
// one above, and the lucide assertion above is deliberately untouched: its value
// is that it is an EXACT equality against an installed package, and merging the
// two catalogs into one file would have destroyed that property.
describe("brand_icon_keys.txt catalog sync", () => {
  it("matches the curated brand catalog, sorted", () => {
    const expected = brandIconsData.map((i) => i.name).sort();

    expect(checkedIn("brand_icon_keys.txt")).toEqual(expected);
  });

  // FR-009's invariant, in the direction that actually breaks a page: a key the
  // picker offers but cannot draw. Without this, adding a metadata entry and
  // forgetting the component would ship an icon that validates server-side,
  // saves fine, and renders as the fallback mark forever.
  it("offers no key it cannot render", () => {
    const offered = brandIconsData.map((i) => i.name).sort();
    const renderable = Object.keys(BRAND_ICONS).sort();

    expect(renderable).toEqual(offered);
  });

  // And the other direction: a component with no metadata entry is unreachable
  // through the picker's search, so it is dead weight in the bundle.
  it("renders no key it does not offer", () => {
    const offeredSet = new Set(brandIconsData.map((i) => i.name));
    const orphans = Object.keys(BRAND_ICONS).filter((k) => !offeredSet.has(k));

    expect(orphans).toEqual([]);
  });

  // The two catalogs must not collide. A key present in both would be ambiguous
  // the moment anything accepted a BARE key and had to guess which catalog drew
  // it — which is exactly what the legacy (unqualified) form does.
  it("shares no key with the lucide catalog", () => {
    const lucide = new Set(checkedIn("icon_keys.txt"));
    const collisions = brandIconsData
      .map((i) => i.name)
      .filter((k) => lucide.has(k));

    expect(collisions).toEqual([]);
  });
});
