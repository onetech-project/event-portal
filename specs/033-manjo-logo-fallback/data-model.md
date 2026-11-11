# Data Model: The Manjo Mark as Every Logo's Fallback

**Feature**: [spec.md](./spec.md) · **Research**: [research.md](./research.md)

**No stored data changes.** There is no migration and no column change, and
`SCHEMA.md` is untouched. What this feature models is a shipped asset and two
fallback ladders, one per medium.

---

## Platform mark (shipped asset)

| Attribute | Value |
|---|---|
| Artwork | Manjo wordmark, green `#259743` on transparent |
| Format | PNG, 8-bit RGBA, non-interlaced |
| Size | 408×132 px (ratio 3.09:1) |
| SHA-256 | `b324df49b15769869b47ada1fb9946590afdda0e91415826e12f86f6e164b4a6` |
| Accessible name | `Manjo` |

**Locations.** Each is byte-identical to the others (R3):

| Path | Role | Pinned by |
|---|---|---|
| `assets/brand-source/manjo.png` | master, ships nowhere | — |
| `frontend/public/brand/manjo.png` | served at `/brand/manjo.png` | Vitest hash test |
| `backend/internal/notification/assets/brand/manjo.png` | `go:embed` into the API binary | Go hash test |

**Retired.** These are removed from the tree:

- `jive-logo-white.png`, from the backend embed;
- `jive-logo-white.png`, `jive-logo-black.png` and both `LOGO JIVE MINUS TWO_*`
  files, from `frontend/public/brand/` (already deleted on this branch);
- the `LOGO JIVE MINUS TWO_*` files from `assets/brand-source/` (already deleted on
  this branch);
- `manjo_white.png`, from both places it was added.

**Validation rules.**

- The two shipped copies MUST hash to the pinned value.
- The asset MUST be at least twice its largest display size on every surface (R2).

---

## Web mark ladder (`EventMark`)

The component holds one piece of state, the **rung** it is on. The rung only ever
moves down, which is what makes FR-009's termination structural rather than a
matter of discipline.

```text
                logoUrl present           img error, or on mount
                                          complete && naturalWidth === 0
   ┌───────────┐ ─────────────────▶ ┌──────────┐ ─────────────────▶ ┌──────────┐ ───────▶ ┌────────┐
   │  (start)  │                    │  event   │                    │ platform │  same    │  text  │
   └───────────┘ ─────────────────▶ └──────────┘                    └──────────┘ ──────▶  └────────┘
                logoUrl null or ""                                   ▲
                ─────────────────────────────────────────────────────┘
```

| Rung | Renders | Accessible name |
|---|---|---|
| `event` | `<img src={logoUrl}>` | the `name` prop (the event name, or the workspace name in the sidebar) |
| `platform` | `<img src="/brand/manjo.png">`, intrinsic ratio declared | `Manjo` |
| `text` | the word "Manjo", inheriting colour | the text itself |

**Inputs (props).**

- `name: string`, the accessible name for the `event` rung only.
- `logoUrl: string | null`. Null and `""` both start on `platform`.
- `className?: string`, the surface's sizing, applied to both image rungs.

`showName` and `icon` are removed (R5).

**Reset.** A changed `logoUrl` starts the ladder again from its first rung. A new
upload is a new address and deserves a fresh attempt.

---

## Document mark ladder (`notification`)

**Resolution** happens once per send in `brandFor` (spec 031) and is unchanged:
`Branding.Logo` is the event's derived bytes, or empty.

**Candidates** are ordered, and each one is tagged with its **source**:

| Order | Source | Present when | Inline filename / Content-ID | Email `alt` | gofpdf image name |
|---|---|---|---|---|---|
| 1 | `event` | `len(Branding.Logo) > 0` | `event-logo.png` / `event-logo.jpg` (unchanged) | the event's name | `brand-logo-event` |
| 2 | `override` | `LogoPath` set and readable | `manjo.png` | `Branding.SiteName` | `brand-logo-override` |
| 3 | `platform` | always | `manjo.png` | `Manjo` | `brand-logo-platform` |
| 4 | text | after every image fails | — | — | `SiteName` uppercased, drawn as text |

**Email.** Takes the **first** candidate. Every candidate was already validated, by
decoding for `event` and by being readable for `override`, and the email has no
renderer that can refuse it afterwards.

**E-ticket.** Walks the candidates in order. A candidate that fails to register or
to place clears only the gofpdf error it latched itself, then the next candidate is
tried (R7). This is why the email and the e-ticket can legitimately disagree in one
edge case, a decodable logo that gofpdf refuses. The spec accepts that divergence.

**`Branding` struct.** No new field. The source tag is returned by `logoPart` and
the new candidate function, and is not stored.
