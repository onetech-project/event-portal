-- The admission record: who admitted a ticket holder, and when.
-- Spec 027 FR-263 and FR-268, data-model increment 2026-09-14.
--
-- ═════════════════════════════════════════════════════════════════════════════
-- WHY `updated_at` WAS NOT ENOUGH, AND WHY NEITHER COLUMN IS BACKFILLED.
--
-- `UsedAt` has been derived from `tickets.updated_at` since spec 003, and the
-- two were interchangeable for exactly as long as admission was the only write
-- that touched an attendee's ticket. It is not any more: the attendee list now
-- sorts on the admission moment (FR-263), and any later write -- a revocation
-- above all -- moves `updated_at` without admitting anybody.
--
-- So a backfill is not merely unavailable, it would be WRONG. Copying
-- `updated_at` into `validated_at` would date a revoked ticket's admission to
-- the moment it was withdrawn: a confident, plausible, false answer on exactly
-- the rows an auditor would look at hardest. For `validated_by` there is no
-- candidate value at all -- nobody recorded who scanned anything before today.
--
-- NULL is the truthful value for every existing row, and every surface renders
-- a hyphen for it (FR-267).
-- ═════════════════════════════════════════════════════════════════════════════

ALTER TABLE tickets
    ADD COLUMN validated_at TIMESTAMPTZ NULL,
    ADD COLUMN validated_by UUID NULL REFERENCES users(id) ON DELETE RESTRICT;

-- The attendee list's sort (FR-263): validated first, most recent first.
CREATE INDEX idx_tickets_validated_at ON tickets (validated_at DESC NULLS LAST);

-- The scanner filter's predicate (FR-268). PARTIAL, because an unadmitted
-- ticket has no scanner and the filter never asks for one -- so the index is
-- the size of the admitted population rather than of every ticket ever issued.
CREATE INDEX idx_tickets_validated_by ON tickets (validated_by)
    WHERE validated_by IS NOT NULL;
