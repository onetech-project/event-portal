# Contract: the documents' brand mark

**Requirements**: FR-013 to FR-017 · **Model**: [data-model.md](../data-model.md#document-mark-ladder-notification)

This covers the ticket email body and the e-ticket PDF. The receipt PDF carries no
mark, and stays without one.

## Email: inline part and header markup

When an event has no usable logo and no override is configured:

```text
Content-Type: image/png
Content-Disposition: inline; filename="manjo.png"
Content-ID: <manjo.png>
<bytes: SHA-256 b324df49b15769869b47ada1fb9946590afdda0e91415826e12f86f6e164b4a6>
```

```html
<img src="cid:manjo.png" width="108" alt="Manjo" style="…;height:auto">
```

When the event's own logo is used, only the `alt` changes. The part and the
`cid:` are unchanged from spec 031.

```html
<img src="cid:event-logo.png" width="108" alt="{event name, HTML-escaped}" …>
```

When an operator override is used, the part is named `manjo.png` and the `alt` is
`Branding.SiteName`.

**Invariants.** These are unchanged from specs 016 and 031:

- Exactly one inline logo part per message.
- The body's `cid:` equals that part's filename.
- No remote image reference.
- No fixed `height` attribute.

## E-ticket: the band mark

- The mark is drawn in the top band, right edge at `pageWidth − marginRight`
  (193 mm), and is 14.0 mm tall. Manjo's resulting width is 43.3 mm, which is at
  most `contentWide` (176 mm).
- Candidates are tried in order: event, override, platform. The first one gofpdf
  both registers and places is drawn.
- `SiteName` is written as text **only** after every image candidate has failed.
- A failed candidate never fails the document. Its latched error is cleared only
  when this function latched it (spec 031 FR-016a, applied per candidate).

## Logging

The renderers are pure: `RenderTicketsPDF` takes no logger, and that is
deliberate (spec 016). A candidate that gofpdf refuses is therefore **not logged**
by the renderer. It is recorded only by its outcome, which is the next rung being
drawn.

Undecodable or oversized event logos are still logged at `WARN` at derive time, by
spec 031's `deriveLogo`. That path is unchanged. A delivery is never withheld
(FR-016).
