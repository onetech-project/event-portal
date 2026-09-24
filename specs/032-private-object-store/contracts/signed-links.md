# Contract: Signed Links and the Bucket

The guarantees every image link and the bucket itself make. Acceptance scenarios and Go
tests assert against this document.

## A signed brand link

A **brand link** is a SigV4 query-signed `GET` for one object under `event/`, or under the
legacy `brand/` until the move is done ([object-layout.md](object-layout.md)).

| Property | Guarantee | Requirement |
|---|---|---|
| Method | `GET` of exactly one object key | Principle X, as amended |
| Host | the browser-facing store address (`OBJECTSTORE_PUBLIC_BASE_URL`, else the dial endpoint) | FR-009 |
| Shape | path-style: `{base}/{bucket}/{objectKey}?X-Amz-Algorithm=…&X-Amz-Credential=…&X-Amz-Date=…&X-Amz-Expires=…&X-Amz-SignedHeaders=host&X-Amz-Signature=…` | R1 |
| `X-Amz-Expires` | `OBJECTSTORE_BRAND_LINK_TTL` in seconds; `604800` by default | FR-010 |
| Remaining life when served | `≥ TTL − REUSE`; `≥ 86400 s` by default | FR-010, SC-006 |
| Reuse | while the remaining life holds, every read of the same object returns the **byte-identical** URL, across all API instances | FR-012, R3 |
| Replacement | a replaced asset is a new object key, so it gets a new URL on the very next read | FR-013, SC-007 |
| Bytes | exactly the stored object; nothing resized or re-encoded | spec 031 FR-008c/d |
| Response `Cache-Control` | `public, max-age=31536000, immutable`, set on the object when an admin saves it, and by the move for existing files | spec 031 FR-008b, research R9, R21 |
| Cache off or unreachable | still a valid signed link, possibly different on each read | FR-014, FR-019 |

## A signed evidence link (proof, story) — unchanged except its host

| Property | Guarantee |
|---|---|
| `X-Amz-Expires` | `300` |
| Minted | per read, for the requesting staff member of the owning event |
| Reused or cached | **never** (FR-016) |
| Host | the browser-facing store address (FR-009); identical to today's when `OBJECTSTORE_PUBLIC_BASE_URL` is empty |

## The bucket

| Request | Answer | Requirement |
|---|---|---|
| unsigned `GET {base}/{bucket}/event/…`, or legacy `brand/…` | **refused** (`403`) | FR-001, SC-001 |
| unsigned `GET` of any other prefix | refused (`403`), as today | FR-001 |
| unsigned `GET {base}/{bucket}?list-type=2` (listing) | refused, as today | FR-001 |
| a correctly signed link, before expiry | `200` with the object | FR-005 |
| a correctly signed link, after expiry | refused | — |
| a link with a tampered signature, **grant still present** | refused (`SignatureDoesNotMatch`) | the rollout check, research R11 |

The last row is what makes the rollout safe to verify. A store validates a signature
whenever one is presented, even on a publicly readable object. So a mis-signed link fails
while the grant still exists and nothing yet depends on it being gone.

## The cache entry (`brand_links`)

See [data-model.md](../data-model.md#signed-brand-link-cache-surface-brand_links). Its
contract to the rest of the system:

- A flush costs one signature per object and one browser download per viewer, and nothing
  else.
- It is never invalidated, and nothing needs it to be. A file the move relocates has a new
  key, so the old key's entry is simply never asked for again. The key also names the
  signer's identity, so after a credential rotation or a corrected
  `OBJECTSTORE_PUBLIC_BASE_URL` no link the old configuration signed is served. Those
  entries age out on their TTL.
- It is never read or written inside a database transaction.
- It never holds an evidence link.
