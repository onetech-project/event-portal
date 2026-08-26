# Contract: Two-Catalog Icon Values

**Feature**: [spec.md](../spec.md) | **Extends**: spec 009's content-icon contract

This is a contract because it binds three independently-changeable parties: the frontend generator,
the checked-in catalog files, and the Go validator that embeds them. Spec 009 established the triad;
this extends it to a second catalog **without loosening the first**.

## 1. Value grammar

```
value    := qualified | legacy
qualified:= catalog ":" key
catalog  := "lucide" | "brand"
legacy   := key                  # no prefix — means lucide
key      := ^[a-z0-9]+(-[a-z0-9]+)*$
```

**`legacy` is not deprecated, it is load-bearing.** The 7 rows live in `event_activities` /
`event_guidelines` today carry bare lucide keys. Accepting them unchanged is what makes SC-011
("every icon value stored by earlier features renders exactly the mark it renders today, with no
data migration performed") true **by construction** rather than by a backfill.

## 2. The triad, once per catalog

| Party | lucide (existing) | brand (new) |
|---|---|---|
| Generator | `scripts/generate-icon-keys.mjs` from `dynamicIconImports` | same script, second output, from the brand package's export list |
| Catalog file | `backend/internal/event/iconkeys/icon_keys.txt` — **stays byte-identical** | `backend/internal/event/iconkeys/brand_icon_keys.txt` |
| Drift test | `generate-icon-keys.test.ts` — existing `toEqual`, unchanged | a **second** `toEqual` assertion |
| Validator | `iconkeys.Valid` | same function, catalog-aware |

**Why the lucide file stays byte-identical**: the existing test asserts the checked-in file *exactly
equals* the installed package's key list. Merging a second source into that file breaks the
assertion by construction and destroys the exact-equality property that makes the gate meaningful.
Two files, two assertions, both exact — FR-009's "MUST fail loudly when they drift apart".

## 3. Rendering (FR-010)

| Catalog | Mechanism | Constraint |
|---|---|---|
| `lucide` | `DynamicIcon` — per-icon lazy chunks | unchanged from spec 009; the 2,000+ set never enters the bundle |
| `brand` | **explicit key→component map** | `react-icons` has **no dynamic import map**. `optimizePackageImports` tree-shakes *static* named imports, but an admin-chosen key cannot be resolved that way. |

That asymmetry is the reason to keep the brand catalog bounded to marks actually offered: every
brand key in the map is a static import, so the map's size is bundle cost. This is a real constraint
discovered by reading the installed package, not a style preference.

**Unresolvable value → a neutral, still-clickable fallback mark.** Never a broken image, never an
empty target, never a page error — on *every* surface that draws icons, guest and admin alike.

## 4. Picker (FR-007, FR-008)

One search box searches both catalogs; a result makes clear which catalog it came from where that is
not obvious; selecting from either behaves identically.

**`components/ui/icons-data.ts` is hand-checked-in with no generator** (1,756 entries of
name/categories/tags), filtered at runtime against `dynamicIconImports` — so the *offered* set is a
strict subset of the *accepted* set. The brand catalog needs its own metadata source on the same
terms. Offered ⊆ accepted must hold for both catalogs, which is precisely what FR-009 requires.

## 5. Invariant

> Every value the picker can offer is accepted by the validator, and every value it cannot offer is
> refused — **across both catalogs**.

Enforced mechanically by the generators and the two drift assertions, not by review.
