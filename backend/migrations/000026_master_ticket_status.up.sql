-- Schema source of truth: SCHEMA.md, updated in the same commit.
--
-- Spec 027: a ticket's status becomes a LOOKUP, and being admitted becomes the
-- precondition for earning points.
--
-- The flow the event actually runs is: a gate keeper admits the holder, and
-- only then may a tenant sell to them or a booth award them. Until now nothing
-- expressed that — `tickets.status` was a VARCHAR with a CHECK, and the till
-- and the booth never consulted it, so points could be earned by anyone
-- holding a code they had never presented at the gate.

-- 30. MASTER_TICKET_STATUS
--
-- Shaped after `master_upload_type` and `order_statuses`: seeded ids that are a
-- schema contract, `is_active` to retire a status rather than deleting the row.
CREATE TABLE master_ticket_status (
    id SMALLINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name VARCHAR(50) UNIQUE NOT NULL,
    description TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE, -- retire a status here, never by deleting the row
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- OVERRIDING SYSTEM VALUE is required: GENERATED ALWAYS rejects an explicit id
-- in a plain INSERT. The setval after it stops the next non-seed insert
-- colliding with these.
INSERT INTO master_ticket_status (id, name, description) OVERRIDING SYSTEM VALUE VALUES
    (1, 'ACTIVE',  'Issued and not yet admitted. Cannot earn points.'),
    (2, 'USED',    'Admitted at the gate. The only status that may earn points.'),
    (3, 'REVOKED', 'Withdrawn. Cannot be admitted and cannot earn points.');
SELECT setval(pg_get_serial_sequence('master_ticket_status', 'id'),
              (SELECT max(id) FROM master_ticket_status));

-- The column, backfilled from the string it replaces.
ALTER TABLE tickets ADD COLUMN status_id SMALLINT REFERENCES master_ticket_status(id) ON DELETE RESTRICT;

UPDATE tickets t
   SET status_id = s.id
  FROM master_ticket_status s
 WHERE s.name = t.status;

-- NOT NULL only after the backfill: every existing row carried one of the three
-- names the CHECK allowed, so none can be left unmatched.
ALTER TABLE tickets ALTER COLUMN status_id SET NOT NULL;

-- The VARCHAR goes. Two columns meaning the same thing is how they start to
-- disagree, and the CHECK it carried is now the foreign key.
ALTER TABLE tickets DROP COLUMN status;

-- The gate's own query, and the admission check every sale and award now makes.
CREATE INDEX idx_tickets_status_id ON tickets (status_id);
